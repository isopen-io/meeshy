import { z } from 'zod';
import { readStickerRef } from './sticker-ref.js';
import { sceneLinkPayloadIssues } from '../utils/scene-link.js';

/** Kinds réservés (O1/S5/O10) — nomenclature connue, REFUSÉS en v1. */
export const RESERVED_KINDS = ['hashtag', 'annotation', 'interactive'] as const;
const ACTIVE_KINDS = ['text', 'media', 'sticker', 'audio', 'place', 'drawing', 'mention'] as const;

const AnchorSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('free'), x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
  z.object({ t: z.literal('band'), edge: z.enum(['top', 'bottom']) }),
]);

const KeyframeSchema = z.object({
  time: z.number().min(0),
  x: z.number().optional(), y: z.number().optional(),
  scale: z.number().positive().optional(),
  opacity: z.number().min(0).max(1).optional(),
  volume: z.number().min(0).max(1).optional(),
  easing: z.enum(['linear', 'easeIn', 'easeOut', 'easeInOut', 'spring']).optional(),
});

const TimingSchema = z.object({
  start: z.number().min(0).optional(),
  end: z.number().min(0).optional(),
  rate: z.number().min(0.25).max(4).optional(),
  keyframes: z.array(KeyframeSchema).max(60).optional(),
}).refine((t) => t.start === undefined || t.end === undefined || t.end >= t.start, {
  // Invariant temporel : un objet ne peut sortir de la timeline AVANT d'y
  // entrer. Ne se vérifie QUE lorsque les deux bornes sont posées — une timing
  // partielle (`{ start }` seul, `{ keyframes }` seul, cf. golden v1→v3) reste
  // valide. Même registre de garantie que `transcriptionSegmentSchema`
  // (`endMs >= startMs`, itération 234) : la borne haute >= la borne basse, la
  // durée nulle (`end === start`) acceptée.
  path: ['end'],
  message: 'TIMING_END_BEFORE_START',
});

export const ObjectV3Schema = z.object({
  id: z.string().min(1),
  kind: z.string().superRefine((k, ctx) => {
    if ((RESERVED_KINDS as readonly string[]).includes(k)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `KIND_RESERVED:${k}` });
    } else if (!(ACTIVE_KINDS as readonly string[]).includes(k)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `KIND_UNKNOWN:${k}` });
    }
  }),
  anchor: AnchorSchema,
  plane: z.enum(['bg', 'content', 'fg']),
  z: z.number().int(),
  transform: z.object({
    scale: z.number().positive(),
    rotation: z.number(),
    opacity: z.number().min(0).max(1),
  }),
  timing: TimingSchema.optional(),
  locale: z.string().min(2).max(8).optional(),
  // payload permissif PAR CONTRAT — il porte notamment, pour kind:text,
  // `translations: {lang: contenu}` (Prisme par objet, spec §C1 rév. 4/C6) :
  // le convertisseur A3 et le golden en font foi, pas une contrainte Zod.
  //
  // **Un objet `kind: media` référence un enregistrement du post par DEUX
  // clés acceptées, jamais contraintes ici pour la même raison (#6894)** :
  // `postMediaId` est la forme de RÉFÉRENCE — celle qu'écrit le composer iOS —
  // et `mediaId` un ALIAS, forme servie par cette passerelle pour un fond
  // `plane: bg` référencé sans porteur `content` associé. **Corrigé (revue
  // 2026-09-17)** : `storyEffectsV3.ts` (`CLAIM_PAYLOAD_KEYS = ['mediaId',
  // 'postMediaId']`) ne restreint ce couple à AUCUN plane ni kind particulier
  // — `unclaimedCanvasMediaIds`/`remapCanvasV3MediaIds` lisent les deux clés
  // sur tout objet pertinent, quel que soit son plan — et ne RENOMME jamais
  // `mediaId` en `postMediaId` : `remapCanvasV3MediaIds` change la VALEUR
  // sous la clé d'origine, jamais la clé elle-même. Les deux clés désignent
  // le MÊME enregistrement ; c'est l'ORDRE de lecture côté consommateur
  // (`postMediaId`, puis `mediaId`) qui fait foi pour ÉLIRE l'une des deux
  // quand un objet porte les deux à la fois — pas une préférence de forme.
  // Site de lecture unique côté iOS : `ObjectV3.mediaReference`
  // (`packages/MeeshySDK/Sources/MeeshySDK/Models/CanvasV3.swift`).
  payload: z.record(z.string(), z.unknown()),
}).superRefine((o, ctx) => {
  // **Le recadrage d'un média est DÉCLARÉ, même dans une charge permissive**
  // (#5085).
  //
  // Les quatre bornes voyagent dans `payload`, qui n'a aucun site où refuser.
  // Elles ont donc traversé la passerelle pendant tout un lot **sans lecteur
  // ni validation** : une image recadrée sur iOS se rendait entière ailleurs,
  // et rien ne pouvait rougir — un schéma permissif n'a pas de site où
  // refuser, et un lecteur qui ignore un champ ne se distingue pas d'un
  // lecteur qui ne l'a jamais reçu.
  //
  // **Une règle partagée n'est pas un contrat** : `media-crop.ts` dit comment
  // LIRE, pas que le champ EXISTE. Cette clause est le second fait, et c'est
  // elle qui donne une prise aux gardes — le prochain client qui oublie les
  // bornes se compare désormais à quelque chose.
  //
  // La charge reste permissive : on ne contraint QUE ces quatre clés, et
  // seulement là où elles ont un sens.
  // Un lien posé sur la scène (#25072) n'ouvre que le web : `sceneLinkPayloadIssues`.
  const issues = [
    ...mediaCropIssues(o.kind, o.payload),
    ...stickerRefIssues(o.kind, o.payload),
    ...sceneLinkPayloadIssues(o.kind, o.payload),
  ];
  for (const issue of issues) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: issue });
  }
});

/**
 * **L'objet sticker porte une référence OPTIONNELLE** (#23142, décision #23141) : la passerelle la
 * prouve et la réécrit (`canvasStickerRefs.ts`) ; le contrat dit seulement qu'elle est BIEN FORMÉE et
 * qu'elle n'appartient qu'à un sticker. Sans elle, un sticker garde son image : les anciennes scènes
 * restent lisibles. Le mouvement appartient à l'objet, jamais à la référence.
 */
function stickerRefIssues(kind: string, payload: Record<string, unknown>): string[] {
  // `null` vaut absent, comme pour un message : un client qui sérialise ses nuls ne perd pas sa scène.
  if (payload['ref'] === undefined || payload['ref'] === null) return [];
  if (kind !== 'sticker') return [`STICKER_REF_ON_NON_STICKER:${kind}`];
  return readStickerRef(payload['ref']) === null ? ['STICKER_REF_MALFORMED'] : [];
}

/** Les quatre bornes, telles qu'elles voyagent — à plat, jamais imbriquées. */
export const CROP_PAYLOAD_KEYS = ['cropX', 'cropY', 'cropW', 'cropH'] as const;

/**
 * **Les quatre bornes se lisent ENSEMBLE ou pas du tout**, et seul un `media`
 * en porte.
 *
 * Un recadrage amputé n'a pas de repli sensé : le compléter fabriquerait un
 * cadrage que personne n'a posé, et le rendrait indiscernable d'un vrai. Le
 * refuser AU FIL évite qu'un lecteur ait à choisir — et évite surtout que
 * trois lecteurs choisissent différemment.
 */
function mediaCropIssues(kind: string, payload: Record<string, unknown>): string[] {
  const present = CROP_PAYLOAD_KEYS.filter((k) => payload[k] !== undefined);
  if (present.length === 0) return [];
  if (kind !== 'media') return [`CROP_ON_NON_MEDIA:${kind}`];
  if (present.length !== CROP_PAYLOAD_KEYS.length) {
    const manquantes = CROP_PAYLOAD_KEYS.filter((k) => payload[k] === undefined);
    return [`CROP_INCOMPLETE:${manquantes.join(',')}`];
  }
  const invalides = CROP_PAYLOAD_KEYS.filter((k) => {
    const v = payload[k];
    return typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1;
  });
  return invalides.length > 0 ? [`CROP_OUT_OF_RANGE:${invalides.join(',')}`] : [];
}

// Variante TTS d'une piste, par langue — miroir du `backgroundAudioVariants`
// racine v1 (`StoryAudioVariant` iOS : les trois clés sont NON optionnelles
// des deux côtés, un décodeur Swift synthétisé refuse une variante amputée).
const AudioVariantSchema = z.object({
  postMediaId: z.string().min(1),
  language: z.string().min(2).max(8),
  isAutoGenerated: z.boolean(),
});

const BackgroundSoundSchema = z.object({
  source: z.discriminatedUnion('t', [
    z.object({ t: z.literal('original') }),
    z.object({ t: z.literal('library'), soundId: z.string().min(1) }),
  ]),
  volume: z.number().min(0).max(1).default(1),
  bounds: z.object({ start: z.number().min(0), end: z.number().min(0) })
    // Mêmes bornes temporelles que TimingSchema : la fin du segment d'audio ne
    // peut précéder son début. Les deux bornes étant requises ici, le refine
    // est inconditionnel. Durée nulle (`end === start`) acceptée.
    .refine((b) => b.end >= b.start, { path: ['end'], message: 'BOUNDS_END_BEFORE_START' })
    .optional(),
  variants: z.array(AudioVariantSchema).max(32).optional(),
  // Sous-titres voix par langue (karaoké = Prisme audio) — logement du
  // `voiceTranscriptions` racine v1 (spec §C1 rév. 4, revue totale C7).
  transcriptions: z.array(z.object({
    language: z.string().min(2).max(8),
    content: z.string(),
  })).optional(),
});

const SceneV3Schema = z.object({
  id: z.string().min(1),
  objects: z.array(ObjectV3Schema).max(60),
  opening: z.record(z.string(), z.unknown()).optional(),
  closing: z.record(z.string(), z.unknown()).optional(),
  clipTransitions: z.array(z.record(z.string(), z.unknown())).max(30).optional(),
  timelineDuration: z.number().positive().optional(),
  // Empreinte du canvas composite — le placeholder que quatre surfaces
  // affichent avant l'arrivée du média. Même plafond que la clé v1 homonyme.
  thumbHash: z.string().min(1).max(100).optional(),
  // Ratio du PORTEUR d'origine (largeur/hauteur), quand la scène provient d'une
  // conversion v1 (révision de S8).
  //
  // S8 gravait la disparition de `canvasAspectRatio` — « le porteur garde son
  // propre ratio ». L'argument vaut pour la LECTURE : un lecteur peint une
  // scène 9:16 et le porteur letterboxe lui-même. Il ne vaut pas pour
  // l'ÉDITION. `remapFreeAnchor` est AFFINE (`y' = top + y·h`, où
  // `h = 9/16 ÷ carrierAspect` et `top = (1−h)/2`) : elle est donc inversible —
  // mais seulement si l'on sait encore ce que valait le porteur. Jeté, il
  // rendait la conversion à sens unique, et rouvrir un ancien post recadrait
  // définitivement ses objets (sur du 16:9, `y = 0,90` devenait `0,6266`).
  //
  // `StoryDraftStore` avait déjà dû le repersister hors document, par
  // diapositive, pour les seuls brouillons. Le loger ICI cesse d'industrialiser
  // ce pansement et rend au document sa source de vérité unique.
  //
  // OPTIONNEL et ADDITIF : un document v3 natif n'en a pas — il n'a jamais eu
  // d'autre porteur que sa scène. Aucun lecteur existant n'est cassé.
  carrierAspect: z.number().positive().finite().optional(),
});

/**
 * Comment l'auteur veut que ses scènes soient PRÉSENTÉES (#5322).
 *
 * Décision d'AUTEUR, donc elle voyage avec la publication : deux lecteurs
 * doivent voir la même mise en page, et la recalculer côté lecteur (d'après le
 * nombre de scènes, leur format, l'appareil) rendrait deux réponses pour un
 * même post.
 *
 * Miroirs à tenir ENSEMBLE : `MosaicLayoutMode` (Swift, `CanvasV3.swift`) et le
 * miroir Kotlin. Le défaut de lecture est `carousel` sur les trois plateformes
 * (directive porteur 2026-09-06 : « le défilement image par image […] doit être
 * le mode par défaut »), et c'est celui que reçoit TOUT le corpus antérieur au
 * champ. Seul mode PAGINÉ — une scène par page — donc le seul qui ne plafonne
 * ni ne reporte.
 */
export const MosaicLayoutModeSchema = z.enum(['wave', 'hero', 'reel', 'sine', 'carousel']);
export type MosaicLayoutMode = z.infer<typeof MosaicLayoutModeSchema>;

/**
 * Le nombre de scènes d'une publication : une par média, donc la borne de
 * `MAX_POST_MEDIA` (#26893). Écrite ici pour qu'un lecteur de canevas n'embarque
 * pas `attachment.ts` ; un test tient les deux égales.
 */
export const CANVAS_SCENES_MAX = 199;

export const CanvasV3Schema = z.object({
  v: z.literal(3),
  // O3 — `scenes` absent tant qu'aucun objet visuel : jamais de cadre vide.
  // Présent, il porte au moins une scène.
  scenes: z.array(SceneV3Schema).min(1).max(CANVAS_SCENES_MAX).optional(),
  sound: BackgroundSoundSchema.optional(),
  // OPTIONNEL et ADDITIF : absent de toute publication antérieure au
  // 2026-09-06, et le lecteur retombe alors sur `carousel`. Un canvas
  // mono-scène n'a rien à en dire — une mosaïque d'un élément n'en est pas une.
  layout: MosaicLayoutModeSchema.optional(),
});

export type CanvasV3 = z.infer<typeof CanvasV3Schema>;
export type SceneV3 = z.infer<typeof SceneV3Schema>;
export type ObjectV3 = z.infer<typeof ObjectV3Schema>;
export type BackgroundSoundV3 = z.infer<typeof BackgroundSoundSchema>;
export type KeyframeV3 = z.infer<typeof KeyframeSchema>;
export type AudioVariantV3 = z.infer<typeof AudioVariantSchema>;
