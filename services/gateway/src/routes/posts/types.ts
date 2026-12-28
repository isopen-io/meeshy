import { z } from 'zod';
import { OBJECT_ID_REGEX, OBJECT_ID_PATTERN } from '@meeshy/shared/utils/object-id';
import { MAX_POST_MEDIA } from '@meeshy/shared/types/attachment';
import { POST_VISIBILITIES } from '@meeshy/shared/types/post';
import { EMOJI_MAX_LENGTH } from '@meeshy/shared/types/reaction';
import { utf16Bounded } from '@meeshy/shared/utils/validation-primitives';
import { carriesStickerReference, parseMessageSticker } from '../../services/stickers/messageSticker';
import { enforceMediaIdsOnCreate, enforceMediaIdsOnUpdate, enforceStoryLimits, enforceStoryTextLengthOnCreate } from './storyLimits';
import { MobileTranscriptionSchema, type MobileTranscription } from '../../services/posts/mobile-transcription';
import { sceneLinkSlotIssues } from '@meeshy/shared/utils/scene-link';
import { StoryKeyframesBoundsSchema, StoryScenesBoundsSchema, StoryTimelineDurationSchema } from './storyEffectsBounds';

// ============================================
// CURSOR PAGINATION HELPERS
// ============================================

// L'implémentation vit dans `utils/keyset-cursor` — hors du domaine posts, qui
// n'est plus son seul lecteur. Ré-exportée ici pour les routes.
export { decodeCursor, encodeCursor, keysetBeforeClause } from '../../utils/keyset-cursor';
export type { CursorData } from '../../utils/keyset-cursor';
export { MobileTranscriptionSchema, type MobileTranscription };

// ============================================
// ZOD SCHEMAS
// ============================================

// ============================================
// StoryEffects — bounded structural schema
// ============================================
//
// `storyEffects` est le blob JSON qui décrit la composition d'une story
// (textes, médias overlay, stickers, transitions, etc.). Avant 2026-05 il
// était validé `z.record(z.unknown())` — un client pouvait y insérer des
// champs arbitraires de N MB qui passaient Zod, le bodyLimit 50MB du serveur,
// et finissaient dans la doc Mongo (cap 16MB → blow up ou DoS).
//
// Ce schéma applique :
// - longueur max sur tous les champs string (thumbHash, text, postMediaId)
// - cap sur les arrays (medias, texts, stickers, audios)
// - bornes numériques (positions normalisées, scales)
// - refus des fields inconnus (passthrough mais avec garde-fou taille)
// Politique fail-soft : on garde `passthrough()` pour les fields nouveaux que
// le SDK iOS peut introduire sans casser le backend ; les bornes sur les
// champs connus + une vérification finale de taille JSON sérialisée
// constituent la défense réelle.

const STORY_THUMBHASH_MAX = 100;        // ~28-36 chars légitimes, marge x3
const STORY_TEXT_MAX = 2000;            // ample pour overlay long
const STORY_ID_MAX = 64;                // UUID / ObjectId
const STORY_LANG_MAX = 16;              // BCP-47
const STORY_HEX_MAX = 16;               // "#RRGGBBAA" + marge
const STORY_FONT_MAX = 64;
const STORY_STYLE_MAX = 64;
const STORY_ARRAY_CAP = 32;             // keyframes/variantes ; le NOMBRE d'objets par scène est dans storyLimits.ts

// Les REGLAGES d'une image posee (#9175) — `ImageAdjustments` iOS : seules les
// valeurs actives voyagent. Bornes LARGES (le client borne chaque reglage a sa
// plage de curseur) mais finies : une charge ne decide pas du cout du rendu.
// `passthrough` comme le reste du blob — un reglage plus recent qu'un client
// ancien voyage, et ce client l'ignore.
const STORY_ADJUSTMENT_BOUND = 10;
const adjustmentValue = z.number().finite().min(-STORY_ADJUSTMENT_BOUND).max(STORY_ADJUSTMENT_BOUND).optional();
// Les EFFETS d'une image (#9498) — bloom et grain, ce que l'outil « Effets » de
// l'ancien editeur offrait de plus que les reglages — voyagent dans le meme sac.
// Leur curseur va de 0 a 1 sur iOS comme sur le web : la borne est la sienne.
const effectValue = z.number().finite().min(0).max(1).optional();
export const StoryMediaAdjustmentsSchema = z.object({
  exposure: adjustmentValue,
  brightness: adjustmentValue,
  contrast: adjustmentValue,
  saturation: adjustmentValue,
  vibrance: adjustmentValue,
  temperature: adjustmentValue,
  sharpness: adjustmentValue,
  blur: adjustmentValue,
  vignette: adjustmentValue,
  bloom: effectValue,
  grain: effectValue,
}).passthrough();

// Le RECADRAGE d'une image posee (#9499) — `MediaCropRect` iOS : un rectangle
// en FRACTIONS de la source, origine en haut a gauche, absent quand il est
// plein. Les quatre bornes ensemble, dans la source, d'aire non nulle — meme
// contrat que les cles `cropX/Y/W/H` du pont v3 (`canvas-v3.ts`).
const cropFraction = z.number().finite().min(0).max(1);
const cropSide = z.number().finite().gt(0).max(1);
export const StoryMediaCropSchema = z.object({
  x: cropFraction,
  y: cropFraction,
  width: cropSide,
  height: cropSide,
});

export const StoryMediaObjectSchema = z.object({
  id: z.string().max(STORY_ID_MAX).optional(),
  postMediaId: z.string().max(STORY_ID_MAX).optional(),
  mediaURL: z.string().max(2048).optional(),
  mediaType: z.string().max(32).optional(),
  placement: z.string().max(32).optional(),
  aspectRatio: z.number().min(0.05).max(20).optional(),
  x: z.number().min(-10).max(10).optional(),
  y: z.number().min(-10).max(10).optional(),
  scale: z.number().min(0).optional(),
  rotation: z.number().min(-720).max(720).optional(),
  // Plafond a 2 : l'auteur peut pousser un media au-dela de son niveau nominal
  // (quitte a saturer, c'est un choix de composition assume). Miroir de
  // `StoryVolume.maxGain` cote iOS — les deux valeurs doivent rester egales.
  volume: z.number().min(0).max(2).optional(),
  isBackground: z.boolean().optional(),
  loop: z.boolean().optional(),
  zIndex: z.number().int().min(-1000).max(1000).optional(),
  startTime: z.number().min(0).max(86400).optional(),
  duration: z.number().min(0).max(86400).optional(),
  // Fenetre de SOURCE — ou l'on entre dans le FICHIER. A ne pas confondre avec
  // `startTime`, qui dit quand la piste demarre sur la TIMELINE. Bornees comme
  // leurs freres : le blob vient du client, et le `.passthrough()` ci-dessous
  // ne valide rien de ce qu'on n'enumere pas ici.
  sourceStart: z.number().min(0).max(86400).optional(),
  intrinsicDuration: z.number().min(0).max(86400).optional(),
  fadeIn: z.number().min(0).max(60).optional(),
  fadeOut: z.number().min(0).max(60).optional(),
  sourceLanguage: z.string().max(STORY_LANG_MAX).optional(),
  thumbHash: z.string().max(STORY_THUMBHASH_MAX).optional(),
  // Le filtre PROPRE a l'objet (2026-09-28) : memes valeurs que le filtre de
  // slide (`StoryEffects.filter`, celui du fond). Borne comme ses freres.
  filter: z.string().max(32).optional(),
  adjustments: StoryMediaAdjustmentsSchema.optional(),
  crop: StoryMediaCropSchema.optional(),
  keyframes: StoryKeyframesBoundsSchema,
}).passthrough();

const StoryTextObjectSchema = z.object({
  id: z.string().max(STORY_ID_MAX).optional(),
  text: z.string().max(STORY_TEXT_MAX).optional(),
  content: z.string().max(STORY_TEXT_MAX).optional(),  // legacy field
  x: z.number().min(-10).max(10).optional(),
  y: z.number().min(-10).max(10).optional(),
  scale: z.number().min(0).optional(),
  rotation: z.number().min(-720).max(720).optional(),
  fontSize: z.number().min(1).max(1000).optional(),
  textSize: z.number().min(1).max(1000).optional(),  // legacy field
  fontFamily: z.string().max(STORY_FONT_MAX).optional(),
  textStyle: z.string().max(STORY_STYLE_MAX).optional(),
  textColor: z.string().max(STORY_HEX_MAX).optional(),
  textAlign: z.string().max(16).optional(),
  textBg: z.string().max(STORY_HEX_MAX).optional(),
  borderColor: z.string().max(STORY_HEX_MAX).optional(),
  borderWidth: z.number().min(0).max(100).optional(),
  // L'axe EFFET (#4870) — `glow` | `shadow` | `relief`, absent ⇒ aucun. Une
  // chaîne bornée comme `textStyle`, pas un énuméré : un client plus récent
  // peut publier une valeur que ce serveur ne connaît pas, et les lecteurs
  // retombent sur « aucun » plutôt que de refuser la story.
  textEffect: z.string().max(STORY_STYLE_MAX).optional(),
  zIndex: z.number().int().min(-1000).max(1000).optional(),
  startTime: z.number().min(0).max(86400).optional(),
  duration: z.number().min(0).max(86400).optional(),
  sourceLanguage: z.string().max(STORY_LANG_MAX).optional(),
  // Traductions écrites par le serveur : jamais bornées par le plafond de création (#13590).
  translations: z.record(z.string(), z.string()).optional(),
  /**
   * `User.id` quand cet objet EST un badge de référence, absent pour du texte
   * libre. C'est LUI que `collectMentionableText` lit pour exclure le badge de
   * la dérivation INLINE — sans quoi chaque badge se retransformerait en
   * mention de texte à la première édition.
   *
   * `passthrough()` le laisserait déjà passer, mais NON BORNÉ : seul le
   * garde-fou global de 256 KB l'arrêterait, et un champ que le serveur LIT
   * mérite d'être validé comme les autres.
   */
  referenceUserId: z.string().regex(OBJECT_ID_REGEX).optional(),
  keyframes: StoryKeyframesBoundsSchema,
}).passthrough();

const StoryStickerObjectSchema = z.object({
  id: z.string().max(STORY_ID_MAX).optional(),
  emoji: utf16Bounded(z.string(), { max: EMOJI_MAX_LENGTH }).optional(),
  x: z.number().min(-10).max(10).optional(),
  y: z.number().min(-10).max(10).optional(),
  scale: z.number().min(0).optional(),
  rotation: z.number().min(-720).max(720).optional(),
  zIndex: z.number().int().min(-1000).max(1000).optional(),
  keyframes: StoryKeyframesBoundsSchema,
}).passthrough().superRefine((sticker, ctx) => {
  // Un lien posé sur la scène (#25072) voyage dans `slots.linkUrl` et n'ouvre que le web.
  for (const message of sceneLinkSlotIssues(sticker.slots)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: ['slots'] });
  }
});

export const StoryAudioObjectSchema = z.object({
  id: z.string().max(STORY_ID_MAX).optional(),
  postMediaId: z.string().max(STORY_ID_MAX).optional(),
  placement: z.string().max(32).optional(),
  // Meme plafond que `StoryMediaObjectSchema` ci-dessus : 200 % de gain.
  volume: z.number().min(0).max(2).optional(),
  isBackground: z.boolean().optional(),
  waveformSamples: z.array(z.number()).max(2048).optional(),
  startTime: z.number().min(0).max(86400).optional(),
  duration: z.number().min(0).max(86400).optional(),
  // Fenetre de SOURCE — meme semantique que sur `StoryMediaObjectSchema` :
  // ou l'on entre dans le FICHIER, et non quand la piste demarre sur la
  // timeline.
  sourceStart: z.number().min(0).max(86400).optional(),
  intrinsicDuration: z.number().min(0).max(86400).optional(),
  sourceLanguage: z.string().max(STORY_LANG_MAX).optional(),
  // Le blob `storyEffects` est entierement controle par le client : `soundId`
  // designe une entree de la bibliotheque de sons et sert de cle de lecture
  // cote serveur. Sans forme ObjectId stricte il devient un vecteur d'injection
  // (chemin, operateur Mongo) avant meme la garde d'autorisation.
  soundId: z.string().regex(/^[a-f0-9]{24}$/).optional(),
  mediaURL: z.string().max(2048).optional(),
  keyframes: z.array(z.unknown()).max(STORY_ARRAY_CAP).optional(),
  backgroundAudioVariants: z.array(z.unknown()).max(STORY_ARRAY_CAP).optional(),
}).passthrough();

/// Taille max sérialisée JSON acceptée pour `storyEffects` : 256 KB. Couvre
/// largement le cas légitime (10 slides × 8 medias × thumbHash 100 chars +
/// textes < 2KB) tout en empêchant qu'un attaquant farcisse un field inconnu
/// (allowed via passthrough) avec un blob géant.
const STORY_EFFECTS_MAX_BYTES = 256 * 1024;

export const StoryEffectsSchema = z.object({
  background: z.string().max(64).optional(),
  thumbHash: z.string().max(STORY_THUMBHASH_MAX).optional(),
  mediaObjects: z.array(StoryMediaObjectSchema).optional(),
  textObjects: z.array(StoryTextObjectSchema).optional(),
  stickerObjects: z.array(StoryStickerObjectSchema).optional(),
  audioPlayerObjects: z.array(StoryAudioObjectSchema).optional(),
  slideDuration: z.number().min(0).max(86400).optional(),
  timelineDuration: StoryTimelineDurationSchema,
  scenes: StoryScenesBoundsSchema,
}).passthrough()
  .refine((effects) => {
    // Garde-fou final : sérialiser et vérifier taille totale. Couvre les
    // fields passthrough non-bornés individuellement.
    try {
      return JSON.stringify(effects).length <= STORY_EFFECTS_MAX_BYTES;
    } catch {
      return false;
    }
  }, { message: `storyEffects JSON exceeds ${STORY_EFFECTS_MAX_BYTES} bytes` })
  .superRefine(enforceStoryLimits);

/**
 * Une personne que le post NOMME sans que son texte le dise.
 *
 * `userId` OU `username`, au moins l'un des deux. Les deux existent parce que
 * les deux appelants sont réels : un sélecteur rend un `User.id`, tandis qu'un
 * canevas ne porte que le `@handle` qu'il affiche — et c'est LUI qui survit à
 * un brouillon repris trois jours plus tard, là où un id devrait être persisté
 * en parallèle des effets. Le serveur résout les pseudos avec la MÊME fonction
 * que l'extraction de texte (`MentionService.resolveUsernames`), donc les deux
 * voies ne peuvent pas diverger.
 *
 * `display` n'accepte PAS `INLINE` : le client ne déclare que ce que le texte
 * ne peut pas porter. INLINE est dérivé par le serveur, qui relit les `@handle`
 * de la légende ET des objets de canevas — accepter une déclaration INLINE
 * ouvrirait un second chemin vers le même fait, et les deux divergeraient au
 * premier désaccord.
 */
export const PostReferenceInputSchema = z.object({
  userId: z.string().regex(OBJECT_ID_REGEX).optional(),
  username: z.string().min(1).max(64).optional(),
  /**
   * OPTIONNEL, défaut PINNED — et ce n'est pas une commodité.
   *
   * `PostMentionInput` (SDK iOS) ne porte que `userId` et `username` : toute
   * app DÉJÀ INSTALLÉE envoie `{ username }` nu. Le rendre requis ferait
   * échouer la validation et rendrait 400 sur toute publication de story
   * portant une pastille, pour chaque version en circulation.
   *
   * PINNED parce que c'est EXACTEMENT ce que faisait l'ancien canal CANVAS :
   * un client ancien continue de se comporter à l'identique, sans le savoir.
   */
  display: z.enum(['PINNED', 'NOTE', 'SILENT']).default('PINNED'),
}).refine((m) => Boolean(m.userId || m.username), {
  message: 'userId ou username requis',
});

/**
 * L'audience d'une publication — UN seul schéma pour les quatre entrées (création,
 * édition, republication, publication d'une pièce jointe), dérivé de la liste
 * partagée `POST_VISIBILITIES`. Quatre `z.enum` recopiés à la main divergent : une
 * valeur ajoutée à l'un et oubliée aux autres refuse, selon la porte, une audience
 * que le schéma Prisma accepte.
 */
export const PostVisibilitySchema = z.enum(POST_VISIBILITIES);

export const CreatePostSchema = z.object({
  type: z.enum(['POST', 'REEL', 'STORY', 'STATUS']).default('POST'),
  visibility: PostVisibilitySchema.optional(),
  visibilityUserIds: z.array(z.string().regex(OBJECT_ID_REGEX)).max(500).optional(),
  content: z.string().max(5000).optional(),
  communityId: z.string().optional(),
  // Story-specific
  storyEffects: StoryEffectsSchema.optional(),
  // Opt-in AUTEUR : autorise l'extraction de la bande-son des VIDÉOS du post
  // vers la bibliothèque de sons (Sound crédité à l'auteur). Ne gouverne que
  // le démuxage vidéo — les pistes audio suivent `feedsSoundLibrary`.
  allowSoundExtraction: z.boolean().optional(),
  // Permission de sortie (#22821) : garder le RENDU dans son Kernel. Absent = refus à la création, inchangé à l'édition.
  allowKeeping: z.boolean().optional(),
  // Réglage AUTEUR posé à la publication (#3959) — désactive TOUT commentaire
  // sur ce post (`POST /posts/:postId/comments`, création et réponses).
  commentsDisabled: z.boolean().optional(),
  // DÉCLARÉ par le client, comme `capturedInApp` sur `PublishAttachmentSchema` :
  // rien côté serveur ne distingue un média passé par l'éditeur de montage
  // (recadrage, filtre, découpe) d'un média publié tel quel. Alimente les axes
  // d'engagement mutuellement exclusifs « montage in-app » (#5542) et
  // « publication directe » (#5543) — absent ou `false` ⇒ publication directe.
  editedInApp: z.boolean().optional(),
  // Status/mood-specific
  moodEmoji: z.string().max(10).optional(),
  // Gardé pour les clients publiés : la voix d'une republication vient de sa source.
  audioUrl: z.string().optional(),
  audioDuration: z.number().int().positive().optional(),
  // Original language override (ISO 639-1/639-3, optional BCP-47 region, e.g. "fr", "bas-CM").
  // `.max(6)` : parité avec la SSOT `CommonSchemas.language`.
  originalLanguage: z.string().min(2).max(6).optional(),
  // Langue MESURÉE côté client sur `content` (tinyld, `detectMeasuredLanguage`,
  // #5349) — jamais une préférence d'interface, jamais confondue avec
  // `originalLanguage` (revendication) ci-dessus. `PostTranslationService` la
  // préfère à sa propre détection par regex quand `originalLanguage` manque.
  detectedLanguage: z.string().min(2).max(6).optional(),
  // Media IDs (already uploaded)
  mediaIds: z.array(z.string()).optional(), // borne selon le type : storyLimits.ts (enforceMediaIds*)
  // Texte alternatif par média (accessibilité, `PostMedia.alt`) — clé = un id
  // de `mediaIds` ci-dessus, IGNORÉ pour tout id absent de `mediaIds` (le
  // service ne l'applique qu'aux lignes qu'il vient réellement de rattacher
  // à CE post, jamais à un média tiers glissé dans la carte).
  mediaAlt: z.record(z.string(), z.string().max(1000)).optional(),
  // LÉGENDE par média (`PostMedia.caption`) — même contrat, même garde et même
  // borne que `mediaAlt` ci-dessus : clé = un id de `mediaIds`, IGNORÉ pour tout
  // id absent.
  //
  // La colonne existait, était SERVIE (`postIncludes.ts`) et n'était écrite par
  // PERSONNE : ni les routes, ni iOS, ni le web. Un champ rendu que rien ne
  // remplit (#4055). Il porte, en profil Post, la légende de CE média — distincte
  // du `content` du post, qui reste celui de la publication (modèle § 3).
  mediaCaption: z.record(z.string(), z.string().max(1000)).optional(),
  // Références DÉCLARÉES — celles que le texte ne porte pas (badge sur le
  // canevas d'une story, note sous le contenu, métadonnée silencieuse). Chacune
  // porte son mode d'exposition, que l'édition relit pour savoir lesquelles
  // sont dans le texte et lesquelles n'y sont pas.
  mentions: z.array(PostReferenceInputSchema).max(50).optional(),
  // Mobile transcription for audio media
  mobileTranscription: MobileTranscriptionSchema.optional(),
  // Repost source ID (for StoryComposer publishing a repost via POST /posts)
  repostOfId: z.string().optional(),
  // Lieu partagé — champ dédié, JAMAIS un `metadata` brut (cf.
  // services/location/sharedPlace.ts). Validation stricte des coordonnées
  // et bornage des chaînes délégués à `parseSharedPlace`, appelé côté
  // `PostService.createPost`.
  location: z.unknown().optional(),
  // Découvrabilité géographique — INDÉPENDANTE du badge d'affichage
  // gouverné par `location` ci-dessus (voir
  // docs/superpowers/specs/2026-08-02-post-geolocation-nearby-search-design.md
  // §2). Le client envoie toujours la coordonnée EXACTE via `location` ; ce
  // champ ne fait QUE choisir le niveau d'arrondi de grille que le serveur
  // seul applique avant d'écrire `Post.geoPoint`/`Post.geoPrecision`
  // (`services/location/geoDiscoverability.ts::quantizeCoordinate`).
  // Absent => le quartier (NEIGHBORHOOD) quand un lieu est posé, décision
  // porteur du 2026-12-04 (#21576, #21582). Une valeur hors énumération
  // est rejetée ici (400 VALIDATION_ERROR), même garde que `visibility`
  // ci-dessus — jamais un `geoPoint`/`geoPrecision` brut, à aucun niveau.
  discoverabilityPrecision: z.enum(['EXACT', 'NEIGHBORHOOD', 'CITY', 'REGION']).optional(),
  // Opt-in EXPLICITE requis pour obtenir `EXACT` (#3637) — un geste séparé du
  // simple choix dans l'énumération ci-dessus. Sans lui (ou pour un auteur
  // dont la majorité n'est pas vérifiée), `EXACT` retombe sur `NEIGHBORHOOD`
  // côté serveur (`PostService.createPost` via `resolveDiscoverabilityPrecision`).
  discoverabilityPrecisionConfirmed: z.boolean().optional(),
  // Position de l'APPAREIL à la publication — distincte du LIEU (`location`).
  // Les clients l'arrondissent déjà à la ville ; le serveur la ramène de
  // nouveau à la grille CITY avant toute écriture et l'ignore si l'auteur a
  // coupé `attachCityToPublications` (`location/postOriginPosition.ts`).
  // `unknown` comme `location` : une origine invalide est IGNORÉE, elle ne
  // fait jamais échouer la publication qu'elle accompagne.
  originPosition: z.unknown().optional(),
  // « Publier AUSSI en réel » (#9476) — OPTIONNEL : un client qui n'envoie que
  // `type` publie exactement comme avant. Vrai, il n'est admis que sur une
  // STORY originale (`ALSO_AS_REEL_REQUIRES_STORY` sinon) ; le réel reçoit ses
  // PROPRES médias, par copie (`services/posts/storyReelCompanion.ts`), ou rien
  // ne part (`REEL_NOT_QUALIFIED`).
  alsoAsReel: z.boolean().optional(),
}).refine((data) => {
  // Une republication HÉRITE la liste de sa source (`PostService.createPost`,
  // `repostVisibilityInheritsAudienceList`) : ce que le client envoie est
  // remplacé, et il ne peut plus la lire — elle n'est servie qu'à l'auteur de
  // la source (#7407). L'exiger refuserait la republication qu'on autorise.
  if (data.repostOfId?.trim()) return true;
  if ((data.visibility === 'EXCEPT' || data.visibility === 'ONLY') && (!data.visibilityUserIds || data.visibilityUserIds.length === 0)) {
    return false;
  }
  return true;
}, { message: 'EXCEPT and ONLY visibility require at least one userId in visibilityUserIds' })
  .refine(hasAnyContentCarrier, {
    message: 'A post must carry something: content, media, audio, a mood, a repost, or story effects',
  })
  // 1000 caractères par texte à la CRÉATION (#13590) — sauf une republication, qui recopie le texte STOCKÉ de sa
  // source (`StoryComposerViewModel(reposting:)`) : une story stockée reste publiable telle qu'elle est.
  .superRefine((data, ctx) => {
    enforceMediaIdsOnCreate(data, ctx);
    if (data.repostOfId?.trim() || !data.storyEffects) return;
    enforceStoryTextLengthOnCreate(data.storyEffects, ctx);
  });

/**
 * Vrai des qu'un post porte quoi que ce soit a restituer.
 *
 * Tous les champs de contenu etaient optionnels sans qu'aucune regle n'exige
 * qu'au moins un soit present : `POST /posts { type: 'STORY' }` creait un objet
 * definitivement vide. Constate le 2026-07-26 en production — huit stories d'un
 * meme auteur avec `media: []`, `storyEffects: { textObjects: [] }` et
 * `content: null`, que le lecteur iOS rendait en ecran noir pendant toute la
 * duree de slide.
 *
 * Le predicat est deliberement PERMISSIF : un seul porteur suffit, et un fond
 * de couleur seul est une story legitime. Un faux rejet empecherait une
 * publication reelle — bien plus grave qu'un objet vide de plus en base.
 * Miroir cote lecture : `StoryContentPresence` (iOS).
 */
function hasAnyContentCarrier(data: {
  content?: string;
  mediaIds?: string[];
  audioUrl?: string;
  moodEmoji?: string;
  repostOfId?: string;
  storyEffects?: Record<string, unknown>;
}): boolean {
  if (data.content?.trim()) return true;
  if (data.mediaIds?.length) return true;
  if (data.audioUrl?.trim()) return true;
  if (data.moodEmoji?.trim()) return true;
  if (data.repostOfId?.trim()) return true;

  const effects = data.storyEffects;
  if (!effects) return false;

  // Un `storyEffects` present ne suffit pas : `{ textObjects: [] }` est
  // exactement la forme des stories vides observees. On regarde ce qu'il y a
  // DEDANS, en acceptant toute cle non vide autre que la coquille par defaut.
  return Object.entries(effects).some(([key, value]) => {
    if (value === null || value === undefined) return false;
    if (key === 'textObjects') {
      return Array.isArray(value) && value.some(
        (t) => typeof (t as { text?: unknown }).text === 'string'
          && (t as { text: string }).text.trim().length > 0,
      );
    }
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'string') return value.trim().length > 0;
    return true;
  });
}

export const UpdatePostSchema = z.object({
  content: z.string().max(5000).optional(),
  visibility: PostVisibilitySchema.optional(),
  visibilityUserIds: z.array(z.string().regex(OBJECT_ID_REGEX)).max(500).optional(),
  storyEffects: StoryEffectsSchema.optional(),
  // Opt-in extraction bande-son vidéo — même contrat que CreatePostSchema.
  // Basculer à false libère l'usage vidéo à la prochaine passe de capture.
  allowSoundExtraction: z.boolean().optional(),
  // Permission de sortie (#22821) : garder le RENDU dans son Kernel. Absent = refus à la création, inchangé à l'édition.
  allowKeeping: z.boolean().optional(),
  // #16541 — l'auteur ferme / rouvre les commentaires depuis l'édition. Absent =
  // inchangé. Un tiers modérateur passe par `PATCH /posts/:postId/comment-settings`.
  commentsDisabled: z.boolean().optional(),
  moodEmoji: z.string().max(10).optional(),
  // ISO 639-1 (or BCP-47) source language. Changing it re-runs the Prisme
  // translation pipeline from the new source and discards stale translations.
  originalLanguage: z.string().min(2).max(16).optional(),
  // Type is editable only between POST and REEL (service enforces the rest:
  // no repost, no STORY/STATUS, reel requires media).
  type: z.enum(['POST', 'REEL']).optional(),
  // Ids of attached media (PostMedia) to detach during the edit. Only media
  // belonging to this post is removed; a reel must keep at least one media.
  removeMediaIds: z.array(z.string()).max(50).optional(),
  // Références déclarées — TRI-ÉTAT, même contrat que `location` : clé ABSENTE =
  // inchangées (le texte seul est relu), `[]` = plus aucune référence déclarée,
  // liste = remplace l'ensemble déclaré. Les références issues du TEXTE sont
  // réconciliées à part, depuis la légende et le canevas, à chaque édition.
  mentions: z.array(PostReferenceInputSchema).max(50).optional(),
  // Ids of freshly uploaded media (PostMedia created by TUS with postId=null)
  // to attach during the edit — same contract and bound as CreatePostSchema.
  // On a STORY this counts as a content edit (engagement reset).
  mediaIds: z.array(z.string()).optional(), // borne selon le type : storyLimits.ts (enforceMediaIds*)
  // Texte alternatif par média — même contrat que `CreatePostSchema.mediaAlt`
  // (clé = un id de `mediaIds` ci-dessus, ignoré sinon). Édite l'accessibilité
  // d'un média qui vient d'être rattaché ; les médias déjà attachés au post ne
  // se réécrivent pas par ce canal (pas de renvoi d'`id` déjà lié).
  mediaAlt: z.record(z.string(), z.string().max(1000)).optional(),
  // Légende par média — même contrat que `CreatePostSchema.mediaCaption`.
  mediaCaption: z.record(z.string(), z.string().max(1000)).optional(),
  // Lieu partagé — tri-état : clé ABSENTE = inchangé, `null` = retrait,
  // objet = remplacement (validé par parseSharedPlace côté route, comme à
  // la création). Écrit/effacé dans metadata.location par le service.
  location: z.unknown().optional(),
}).refine((data) => {
  if ((data.visibility === 'EXCEPT' || data.visibility === 'ONLY') && (!data.visibilityUserIds || data.visibilityUserIds.length === 0)) {
    return false;
  }
  return true;
}, { message: 'EXCEPT and ONLY visibility require at least one userId in visibilityUserIds' })
  .superRefine(enforceMediaIdsOnUpdate);

/// Surfaces d'où peut partir un « Enregistrer ». Volontairement plus courte que
/// IMPRESSION_SOURCES : seules ces trois surfaces exposent l'action.
export const DOWNLOAD_SURFACES = ['feed', 'detail', 'reel'] as const;

export const RecordDownloadsSchema = z.object({
  /// Bornes alignées sur removeMediaIds : un poste ne porte jamais 50 médias,
  /// la borne est un garde-fou anti-abus, pas une limite produit.
  mediaIds: z.array(z.string()).min(1).max(50),
  surface: z.enum(DOWNLOAD_SURFACES).default('detail'),
});

export const CreateCommentSchema = z.object({
  // Le contenu peut être vide quand un média est joint (commentaire média seul).
  // Le refine ci-dessous garantit qu'un commentaire porte AU MOINS du texte ou un média.
  content: z.string().max(2000).optional().default(''),
  parentId: z.string().optional(),
  effectFlags: z.number().int().min(0).optional(),
  /// ISO 639-1 (or BCP-47) code of the language the comment is written in.
  /// Optional — when omitted the translation pipeline detects the language
  /// from the content as a fallback.
  originalLanguage: z.string().min(2).max(16).optional(),
  /// IDs de PostMedia déjà uploadés (uploadcontext=comment, postId/commentId=null
  /// pending) à attacher. Wire aligné sur le contrat message-with-attachments.
  ///
  /// **BORNÉ À `MAX_POST_MEDIA`, PAS À 1 (#6578).** La directive porteur du
  /// 2026-09-14 dit « ajouter d'autres média » au PLURIEL, la relation Prisma
  /// est déjà `PostMedia[]`, et `CommentAttachmentsTray` affiche déjà un
  /// TABLEAU de vignettes : borner à 1 faisait de ce bandeau un contrôle qui
  /// ment — il montrait N pièces pour n'en envoyer qu'une. Le plafond RÉUTILISE
  /// celui des médias d'un post : deux plafonds seraient deux vérités, et la
  /// seconde dériverait au premier ajustement.
  ///
  /// Chaque id est un ObjectId (#9745), comme `attachmentIds` du socket
  /// (`socket-event-schemas.ts`) : la colonne en est une, et une autre chaîne
  /// faisait lever la requête d'admission — 500 au lieu d'un refus lisible.
  attachmentIds: z.array(z.string().regex(OBJECT_ID_REGEX)).max(MAX_POST_MEDIA).optional(),
  /// Le média du POST COMMENTÉ que ce commentaire cite (#6578) — voie
  /// `metadata.quotedPostMedia`, AUCUNE colonne. `z.unknown()` parce que la
  /// forme est tranchée par `admitQuotedPostMedia`, seul site de la règle : la
  /// NATURE y est DÉRIVÉE du MIME relu et jamais crue sur parole, et un
  /// `postMediaId` étranger au post y est REFUSÉ. Un schéma qui validerait la
  /// forme ici donnerait l'illusion d'une garde là où il n'y a qu'une syntaxe.
  quotedPostMedia: z.unknown().optional(),
  /// Transcription Whisper produite côté mobile pour un média audio (évite la
  /// re-transcription serveur). Même structure que pour les posts.
  mobileTranscription: MobileTranscriptionSchema.optional(),
  /// Lieu partagé — même contrat que CreatePostSchema ci-dessus.
  location: z.unknown().optional(),
  /// Sticker (#9080) — la MÊME forme que le sticker d'un message
  /// (`MessageSticker`) : ce descripteur ici, l'image rendue en média joint
  /// (`attachmentIds`). `z.unknown()` parce que la loi est
  /// `parseMessageSticker`, seul site : le service l'écrit, blanchi, dans
  /// `metadata.sticker`.
  sticker: z.unknown().optional(),
}).refine(
  // Un sticker seul rend le corps non vide — mais VALIDE, comme pour un
  // message (`services/messaging/nonTextBody.ts`) : un sticker que la loi
  // rejette n'écrirait rien, le commentaire serait vide.
  (data) =>
    (data.content?.trim().length ?? 0) > 0 ||
    (data.attachmentIds?.length ?? 0) > 0 ||
    parseMessageSticker(data.sticker) !== null ||
    // Une référence de pack, de bibliothèque ou de fournisseur (#23142) : la route la prouve, et son
    // texte devient celui du commentaire.
    carriesStickerReference(data.sticker),
  { message: 'A comment must have text content, an attached media or a sticker' },
);

export const UpdateCommentSchema = z.object({
  /// Nouveau contenu — mêmes bornes que la création. `undefined` = inchangé.
  /// Un contenu blanc n'est accepté QUE pour un commentaire à média (retrait
  /// de légende) — garde métier dans `PostCommentService.updateComment`.
  content: z.string().max(2000).optional(),
  /// Effets visuels (bitmask partagé avec les messages — GLOW/PULSE/…).
  /// `0` retire tous les effets ; `undefined` = inchangé. Borné à Int32 max :
  /// Prisma `Int` est un int32 Mongo, et iOS reconstruit un `UInt32` depuis
  /// cette valeur — un flag hors borne casserait les deux côtés.
  effectFlags: z.number().int().min(0).max(0x7FFFFFFF).optional(),
  // ISO 639-1 (or BCP-47) source language, déclarée par le composer — même
  // contrat que `UpdatePostSchema.originalLanguage`. N'a d'effet QUE si
  // `content` change aussi (garde métier dans `PostCommentService.updateComment`) ;
  // absente sur un changement de texte, la redétection reprend la main.
  originalLanguage: z.string().min(2).max(16).optional(),
}).refine(
  (data) => data.content !== undefined || data.effectFlags !== undefined,
  { message: 'Nothing to update' },
);

export const RepostSchema = z.object({
  targetType: z.enum(['POST', 'REEL', 'STORY', 'STATUS']).optional(),
  content: z.string().max(5000).optional(),
  isQuote: z.boolean().default(false),
  // Audience choisie par le REPOSTEUR. Le composer l'affiche depuis toujours ;
  // sans ce champ elle n'atteignait aucune couche et tout repost sortait avec
  // la visibilité de l'original (donc PUBLIC, seule valeur repostable).
  visibility: PostVisibilitySchema.optional(),
});

export const TranslatePostSchema = z.object({
  // `.max(6)` : parité avec la SSOT `CommonSchemas.language` (code 639-3 régionalisé).
  targetLanguage: z.string().min(2).max(6),
  // Rejouer une langue DÉJÀ traduite — ce que demande le bouton « Retraduire »
  // de la feuille des langues du lecteur. Sans ce drapeau il appelait la même
  // route que « Traduire » et sortait aussitôt sur les gardes de cache : le
  // bouton ne faisait strictement rien, sans le moindre signal.
  force: z.boolean().optional(),
});

// ============================================
// ENGAGEMENT CAPTURE (LOT 4 — ingestion)
// ============================================

export const EngagementActionSchema = z.object({
  type: z.string().max(40),
  atMs: z.number().int().min(0),
});

export const WatchSampleSchema = z.object({
  positionMs: z.number().int().min(0),
  atMs: z.number().int().min(0),
});

export const EngagementSessionSchema = z.object({
  sessionId: z.guid(),
  // Champ informatif côté client uniquement : la route IGNORE ce userId et
  // prend l'identité du token auth (anti-spoof). Optionnel pour refléter
  // qu'il n'est pas fiable côté serveur.
  userId: z.string().optional(),
  postId: z.string().regex(OBJECT_ID_REGEX),
  contentType: z.enum(['POST', 'REEL', 'STORY', 'STATUS']),
  surface: z.string().max(40),
  startedAt: z.string(),
  dwellMs: z.number().int().min(0),
  watchMs: z.number().int().min(0).optional(),
  mediaDurationMs: z.number().int().min(0).optional(),
  completed: z.boolean().default(false),
  truncated: z.boolean().default(false),
  consent: z.string().max(40).optional(),
  actions: z.array(EngagementActionSchema).max(200).default([]),
  watchSamples: z.array(WatchSampleSchema).max(500).default([]),
});

export const EngagementBatchSchema = z.object({
  sessions: z.array(EngagementSessionSchema).min(1).max(50),
});

export type EngagementBatch = z.infer<typeof EngagementBatchSchema>;
export type EngagementSessionInput = z.infer<typeof EngagementSessionSchema>;

export const FeedQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

/** Au-delà, déplier un fil est un geste : la route des réponses le sert (#26655). */
const MAX_REPLIES_PREVIEW = 3;

/** Les commentaires d'un post : `replies` = combien de premières réponses joindre à chaque racine (#26655). */
export const CommentsQuerySchema = FeedQuerySchema.extend({
  replies: z.coerce.number().int().min(0).max(MAX_REPLIES_PREVIEW).default(0),
});

/**
 * Feed Reels : comme FeedQuery, plus `seed` = id du réel touché dans le Feed.
 * Présent → thread d'affinité « basé sur ce réel » ; absent → onglet « Pour toi ».
 */
export const ReelFeedQuerySchema = FeedQuerySchema.extend({
  seed: z.string().optional(),
});

export const LikeSchema = z.object({
  emoji: utf16Bounded(z.string(), { max: EMOJI_MAX_LENGTH }).default('❤️'),
});

/**
 * RETIRER une réaction. L'emoji y est optionnel et SANS défaut — les deux
 * moitiés comptent, et c'est pour cela que ce schéma ne réutilise pas son
 * jumeau `LikeSchema`.
 *
 * FOURNI ⇒ c'est celui-là qui part, exactement. C'est le chemin NOMINAL de la
 * règle produit (« re-toucher retire la DERNIÈRE réaction posée, une par une,
 * jusqu'à n'en plus avoir ») : la pile vit chez le client, qui sait donc ce
 * qu'il enlève. Sans ce champ, le serveur choisissait à sa place — et
 * annonçait son choix dans `post:unliked`, désynchronisant un client optimiste
 * sur un geste RÉUSSI.
 *
 * ABSENT ⇒ le serveur retire la PLUS RÉCENTE (`PostService.unlikePost`). Repli
 * pour les clients DÉJÀ DÉPLOYÉS, qui n'envoient aucun corps — et qui sert
 * exactement la même règle.
 *
 * Un défaut '❤️' rendrait ce repli INATTEIGNABLE : « rien demandé » deviendrait
 * « retire le cœur », et une pile sans cœur ne se pèlerait jamais.
 *
 * `min(1)` après `trim()` : SEULE l'absence de clé vaut « pas de désignation ».
 * Une chaîne vide ou blanche est une désignation MALFORMÉE, et la traiter comme
 * une absence retirerait une réaction que personne n'a nommée — exactement le
 * geste à l'aveugle que cette route existe pour supprimer.
 */
export const UnlikeSchema = z.object({
  emoji: utf16Bounded(z.string().trim(), { min: 1, max: EMOJI_MAX_LENGTH }).optional(),
});

/**
 * Réponse à un sticker interactif (#3954) — sondage/quiz pose `choice`, un
 * curseur emoji `numericValue`, une question/« à vous » `text`. Les trois
 * sont indépendamment optionnels ; au moins un est requis (`.refine`), le
 * kind `interactive` restant RÉSERVÉ au contrat (#3953) — ce schéma ne valide
 * pas la forme d'une réponse contre le sous-type de son sticker.
 */
export const PostInteractiveResponseSchema = z
  .object({
    choice: z.string().trim().min(1).max(200).optional(),
    numericValue: z.number().finite().optional(),
    text: z.string().trim().min(1).max(2000).optional(),
  })
  .refine(
    (data) => data.choice !== undefined || data.numericValue !== undefined || data.text !== undefined,
    { message: 'At least one of choice, numericValue or text is required' },
  );

// ============================================
// RESPONSE TYPES
// ============================================

export interface PaginatedResponse<T> {
  success: boolean;
  data: T[];
  pagination: {
    nextCursor: string | null;
    hasMore: boolean;
    limit: number;
  };
}

export interface SingleResponse<T> {
  success: boolean;
  data: T;
}

// ============================================
// FASTIFY TYPE AUGMENTATION
// ============================================

export interface PostParams {
  postId: string;
}

/**
 * `schema.params` Ajv partagé par toute route `/posts/:postId…` de ce module
 * (#6853). Sans lui, un `postId` non conforme — `"stories"`, un slug, une
 * chaîne vide — n'est rejeté par aucune couche avant le handler ; il retombe
 * sur un cast Prisma non gardé qui remonte en 500 générique, opaque pour
 * l'appelant. Posé en `schema.params`, Ajv refuse la requête AVANT le
 * handler et le gestionnaire d'erreurs global (`schemaValidationErrorResponse`)
 * la traduit en 400 nommant le champ fautif.
 *
 * `additionalProperties: true` (défaut) : ce schéma ne se prononce QUE sur
 * `postId` — les routes imbriquées (`:commentId`, `:objectId`, `:mediaId`)
 * gardent leur propre forme, ou son absence, sans qu'on la redéclare ici.
 */
export const postIdParamsSchema = {
  type: 'object',
  properties: {
    postId: { type: 'string', pattern: OBJECT_ID_PATTERN },
  },
  required: ['postId'],
} as const;

export interface CommentParams extends PostParams {
  commentId: string;
}

export interface PostObjectParams extends PostParams {
  /** `MeeshySceneObject.id` du sticker à l'intérieur du canvas — chaîne libre, pas un ObjectId. */
  objectId: string;
}

export interface UserParams {
  userId: string;
}

export interface CommunityParams {
  communityId: string;
}

/**
 * Publier une pièce jointe déjà reçue en conversation.
 *
 * `target` est OPTIONNEL : omis, la règle partagée choisit d'après le type MIME
 * (image → POST, vidéo/son → REEL). Une STORY ne sort jamais de cette
 * déduction — elle expire en 24 h, donc elle se demande explicitement.
 *
 * `capturedInApp` est DÉCLARÉ par le client, et il est le seul à pouvoir le
 * faire : rien dans un fichier ne distingue une photo prise à l'instant d'une
 * photo importée. Le serveur ne s'en sert pas pour décider — il l'enregistre
 * dans le journal de mutation, pour que « publié depuis une capture » reste
 * lisible après coup.
 *
 * `editedInApp` — même discipline que `capturedInApp`, mais une question
 * DISTINCTE : est-ce que le média a été RETOUCHÉ (montage, recadrage, filtre)
 * avant d'être publié depuis cet écran de partage ? Alimente les axes
 * d'engagement « montage in-app » (#5542) / « publication directe » (#5543).
 */
export const PublishAttachmentSchema = z.object({
  attachmentId: z.string().min(1),
  target: z.enum(['POST', 'REEL', 'STORY']).optional(),
  content: z.string().max(5000).optional(),
  visibility: PostVisibilitySchema.optional(),
  capturedInApp: z.boolean().optional(),
  editedInApp: z.boolean().optional(),
});
