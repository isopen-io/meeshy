import {
  buildPostTranslationRecord,
  buildTranslationRecord,
  resolvePrismTranslation,
} from '@meeshy/shared/utils/conversation-helpers';
import {
  transcriptTranslationTexts,
  transcriptTranslationTracks,
} from '@meeshy/shared/types/attachment-audio';

import type { TranslatableContentKind } from '@meeshy/shared/utils/translation-display';

import type { Attachment } from './types';

/** Ce qu'une liste de langues laisse passer d'un contenu — absent : tout. */
export type PrismAdmission = (content: {
  readonly originalLanguage: string | null | undefined;
  readonly kind: TranslatableContentKind;
  readonly target: string;
}) => boolean;

const ADMISSION_OF = new WeakMap<readonly string[], PrismAdmission>();

/**
 * UNE LISTE QUI NE VAUT QUE POUR CERTAINES PAIRES (#26314) : posée par la porte
 * d'affichage (`lib/view/display-prism.ts`), lue par `served`. Les lecteurs
 * n'emportent pas la loi pour un cas que le serveur seul ouvre.
 */
export function limitPrism(languages: readonly string[], admits: PrismAdmission): readonly string[] {
  ADMISSION_OF.set(languages, admits);
  return languages;
}

/**
 * LE PRISME LINGUISTIQUE — servi par `@meeshy/shared`, jamais réécrit ici.
 *
 * Ce fichier portait une COPIE de `resolvePrismTranslation()`, écrite quand le
 * POC ne construisait pas le paquet partagé et documentée comme devant
 * disparaître. Elle a disparu : il ne reste qu'une ADAPTATION DE FORME, et
 * même celle-là est faite par `shared` (`buildTranslationRecord`, qui accepte
 * les deux dialectes de traduction du dépôt — `{language,content}` et
 * `{targetLanguage,translatedContent}`).
 *
 * CE QUE CE FICHIER AJOUTE, et pourquoi il existe encore : `served()` rend la
 * PAIRE — le texte ET la langue dans laquelle il est servi. Un appelant qui
 * peint lit `text` ; un appelant qui doit DIRE la langue (attribut `lang`,
 * pastille, `aria-label`) lit `language`. C'est la distinction que le CLAUDE.md
 * tire du cycle 122 : un résolveur qui élit la bonne traduction n'a corrigé
 * personne tant qu'on ne sait pas QUI l'affiche — et un lecteur d'écran qui
 * prononce un texte français avec une voix anglaise est ce défaut-là, rendu
 * audible.
 */
export type Served = {
  readonly text: string;
  readonly language: string;
  /** Vrai quand le texte servi n'est PAS l'original. */
  readonly translated: boolean;
};

/**
 * LE PRISME D'UNE RANGÉE — le prisme du LECTEUR, l'exploration en tête.
 *
 * SITE UNIQUE de l'insertion au rang 0 (revue #5805). Le ternaire
 * `displayLanguage === undefined ? languages : [displayLanguage, ...languages]`
 * était recopié à l'IDENTIQUE en quatre endroits — `bubble.tsx:190`,
 * `focal-row.tsx:283`, `use-message-menu.ts:73` et, ajouté par le lot #5805,
 * `view/media.ts` — dont un doc-comment AVOUAIT la jumelle : « le MÊME prisme
 * est remis à `Attachments`, qui le RECOMPOSE à l'identique depuis les deux
 * props ». Quatre copies d'une règle d'ORDRE sont quatre occasions de servir
 * un rang différent du rang exploré, et la divergence ne se verrait que sur le
 * site oublié — la forme exacte des trois familles de résolveurs qui ont
 * divergé sur trois clients (CLAUDE.md § Prisme, cycle 120).
 *
 * LE CHOIX NE DESCEND PAS (#26314, loi `translation-display`) : une langue
 * choisie qui n'est pas là laisse l'original, jamais une autre traduction que
 * personne n'a demandée. La langue d'ORIGINE choisie rend l'original.
 */
export const prismFor = (params: {
  readonly readerLanguages: readonly string[];
  /** La langue EXPLORÉE au geste (« Traduire », pastille, drapeau du pied) — absente au repos. */
  readonly displayLanguage?: string | undefined;
}): readonly string[] =>
  params.displayLanguage === undefined ? params.readerLanguages : [params.displayLanguage];

/**
 * @param preferredLanguages ce que l'écran a le droit d'afficher, ordonné — la
 *   sortie de `useDisplayLanguages` (`lib/view/display-prism.ts`), jamais une
 *   liste reconstruite à la main. Vide : l'original.
 * @param kind le contenu servi, que lisent les paires ouvertes par le serveur.
 * @param translations soit le tableau d'un message, soit la carte
 *   `{ langue: texte }` que la passerelle précalcule pour une ligne de liste.
 */
export function served(params: {
  readonly preferredLanguages: readonly string[];
  readonly originalLanguage: string | null | undefined;
  readonly translations: unknown;
  readonly original: string;
  readonly kind?: TranslatableContentKind;
}): Served {
  const { preferredLanguages, originalLanguage, translations, original, kind = 'message' } = params;
  const record = Array.isArray(translations)
    ? buildTranslationRecord(translations)
    : ((translations ?? {}) as Readonly<Record<string, string>>);

  const admits = ADMISSION_OF.get(preferredLanguages);
  const admitted =
    admits === undefined
      ? record
      : Object.fromEntries(Object.entries(record).filter(([target]) => admits({ originalLanguage, kind, target })));

  // `exactOptionalPropertyTypes` : `shared` déclare `originalLanguage?: string
  // | null`, donc passer explicitement `undefined` est refusé — on n'écrit la
  // clé que lorsqu'elle a une valeur.
  const resolved = resolvePrismTranslation({
    translations: admitted,
    ...(originalLanguage === undefined ? {} : { originalLanguage }),
    preferredLanguages,
  });

  // `null` ⇒ servir l'original : soit aucune traduction vers une langue du
  // lecteur, soit — et c'est le cas qu'un résolveur faux rate — le message est
  // DÉJÀ écrit dans une de ses langues, à son rang.
  if (resolved === null) return { text: original, language: originalLanguage ?? '', translated: false };
  return { text: resolved.text, language: resolved.language, translated: true };
}

/**
 * LA LÉGENDE D'UN MÉDIA (#6280) — même dispositif que `resolveFeedText`
 * (`lib/feed/text.ts`, pour `Post.content`), appliqué à `PostMedia.caption`.
 * DEUX COUPLES distincts, jamais mélangés : `captionLanguage`/
 * `captionTranslations` décrivent la LÉGENDE, `Post.originalLanguage`/
 * `Post.translations` décrivent le CORPS du post — trois contenus que la
 * directive porteur #6280 interdit de confondre même à chaînes égales
 * (`Post.content`, la légende, `alt`).
 *
 * `captionTranslations` partage la forme `{ langue: { text, … } }` de
 * `Post.translations` (jamais celle, tableau, de `Message.translations`) :
 * `buildPostTranslationRecord` (@meeshy/shared) est donc le dépouillement
 * juste, pas `buildTranslationRecord`.
 */
export function resolveMediaCaption(params: {
  readonly preferredLanguages: readonly string[];
  readonly captionLanguage: string | null | undefined;
  readonly captionTranslations: unknown;
  readonly caption: string;
}): Served {
  return served({
    preferredLanguages: params.preferredLanguages,
    originalLanguage: params.captionLanguage,
    translations: buildPostTranslationRecord(params.captionTranslations),
    original: params.caption,
    kind: 'caption',
  });
}

/**
 * LE TEXTE ALTERNATIF D'UN MÉDIA (#7392) — le TROISIÈME contenu traduisible
 * d'un `PostMedia`, et le seul qu'un lecteur d'écran PRONONCE.
 *
 * Le doc-comment de `resolveMediaCaption` ci-dessus ÉNUMÉRAIT déjà les trois
 * contenus que la directive porteur #6280 interdit de confondre même à chaînes
 * égales — « `Post.content`, la légende, `alt` » — et deux seulement avaient un
 * résolveur. Le fil servait `PostMedia.alt` BRUT, dans la langue de l'auteur,
 * pendant que la légende descendait le Prisme deux lignes plus haut : la carte
 * `altTranslations` n'était même pas DÉCLARÉE sur `FeedMedia`, donc jetée au
 * décodage, donc la descente était impossible en aval.
 *
 * Le défaut que ce site referme est celui que l'en-tête de ce fichier nomme
 * comme sa raison d'exister — « un lecteur d'écran qui prononce un texte
 * français avec une voix anglaise est ce défaut-là, rendu audible ». C'était la
 * seule chaîne du dépôt à ne pas traverser `served()`.
 *
 * TROIS couples, jamais mélangés : `altLanguage`/`altTranslations` décrivent le
 * texte alternatif, `captionLanguage`/`captionTranslations` la légende,
 * `Post.originalLanguage`/`Post.translations` le corps. Même dialecte CARTE que
 * la légende (`{ langue: { text, … } }`), donc même dépouillement
 * (`buildPostTranslationRecord`), jamais celui du dialecte TABLEAU d'un message.
 *
 * **La conversation descend DÉJÀ ce couple** par la loi partagée
 * `resolveMediaDescription` (#12333, `lib/view/media.ts` → `electDescription`),
 * qui fait concourir la description de l'auteur ET la transcription dans une
 * seule descente. Le FIL n'a pas de transcription à faire concourir — son
 * `altText` alimente l'attribut `alt` d'une image, quand la légende et la
 * transcription y sont rendues en texte VISIBLE, ailleurs. D'où une projection
 * de `served()` sur le seul couple de l'alt, et non un appel à la loi à deux
 * sources : y verser une transcription ferait prononcer au lecteur d'écran le
 * texte que l'écran montre déjà.
 */
export function resolveMediaAlt(params: {
  readonly preferredLanguages: readonly string[];
  readonly altLanguage: string | null | undefined;
  readonly altTranslations: unknown;
  readonly alt: string;
}): Served {
  return served({
    preferredLanguages: params.preferredLanguages,
    originalLanguage: params.altLanguage,
    translations: buildPostTranslationRecord(params.altTranslations),
    original: params.alt,
    kind: 'caption',
  });
}

/**
 * LE TEXTE D'UNE TRANSCRIPTION, QUEL QUE SOIT SON DISCRIMINANT.
 *
 * `Attachment.transcription` (`packages/shared/types/attachment.ts`) porte le
 * type V1 — l'union `AudioTranscription | VideoTranscription |
 * DocumentTranscription | ImageTranscription` de `attachment-transcription.ts`
 * — PAS le type V2 de `attachment-audio.ts` dont la spécification de ce lot
 * s'inspirait (`transcription?.text` uniforme). Les DEUX types partagent le
 * même nom `AttachmentTranscription` dans deux modules différents ; seul le
 * premier atteint le champ réel. Sur cette union DÉCLARÉE, UNE seule variante
 * (`AudioTranscription`) nomme son texte `transcribedText` — les trois autres
 * (vidéo, document, image) le nomment `text`.
 *
 * MAIS élire le champ PAR `type` est faux sur le wire réel (défaut majeur,
 * revue #5805) : `type` est optionnel et AUCUN écrivain de production ne le
 * pose (`AudioTranslateService.ts:790-797`, `AttachmentTranslateService.ts:
 * 648-662`) ; et quand `type === 'audio'` est présent — la forme même que les
 * tests du gateway anticipent (`sync.test.ts:1372`,
 * `attachments-metadata-scope-guard.test.ts:60`) — le texte réel vit dans
 * `text`, jamais dans `transcribedText`. La passerelle elle-même lit les DEUX
 * sans regarder `type` (`messages-list.ts:579` : `att.transcription.text ||
 * att.transcription.transcribedText`), et la RÉFÉRENCE iOS (D-1) fait de même
 * (`MessageModels.swift:89` : `text ?? transcribedText`, repris par
 * `MessagePersistenceActor.swift:1370,1580`). Site UNIQUE de ce détour
 * TOLÉRANT : `servedTranscript` ci-dessous, jamais un `.text` ni un
 * `.transcribedText` direct sur la valeur du champ. Le cast est nécessaire :
 * le type partagé ne déclare `text` que sur les trois variantes non-audio,
 * une forme que la passerelle ne respecte pas (même détour que
 * `decodeAttachment`, `api/decode.ts`).
 */
export const transcriptionTextOf = (
  transcription: NonNullable<Attachment['transcription']> | null | undefined,
): string | undefined => {
  // DURCI en `=== null` (défaut bloquant, revue #5805) : `decodeAttachment`
  // (`api/decode.ts`) défait déjà ce `null` à la frontière — mesuré sur
  // `gate.staging.meeshy.me`, la passerelle sert `transcription: null`
  // explicite sur toute pièce SANS transcription — mais ce garde-fou tient
  // pour tout appelant qui construirait une `MediaAttachment` sans passer
  // par le décodeur (le type partagé ne déclare pas `| null`, `tsc` ne
  // l'aurait pas signalé).
  if (transcription === undefined || transcription === null) return undefined;
  const wireShape = transcription as { readonly text?: string; readonly transcribedText?: string };
  return wireShape.text ?? wireShape.transcribedText;
};

/**
 * LA DESCENTE DU TEXTE D'UNE PIÈCE JOINTE (#5805, cycle 128 du CLAUDE.md) —
 * une projection de `served()` sur les jumelles de dépouillement de
 * `attachment-audio.ts` (site UNIQUE : `transcriptTranslationTexts`).
 *
 * `Message.translations` traduit `Message.content` ; une pièce jointe a SA
 * PROPRE transcription et SES PROPRES traductions (colonne `translations` de
 * l'attachment), un décalage documenté au CLAUDE.md comme la raison pour
 * laquelle la bannière d'un vocal est restée hors du Prisme jusqu'au cycle
 * 123. `servedTranscript` DIT la langue — c'est elle qui alimente `lang=`, le
 * texte affiché sous l'onde, et le rang que `resolveAudioTrack` reçoit
 * ci-dessous, jamais qu'il ne redescend.
 *
 * `original` retombe sur `alt` puis `originalName` : une pièce SANS
 * transcription (un fichier, une image sans description) n'a rien à
 * traduire, mais garde un texte de repli non vide pour l'accessibilité — sauf
 * si l'appelant n'a lui-même rien à offrir (ni alt, ni nom), auquel cas le
 * texte est vide plutôt qu'inventé.
 */
export function servedTranscript(params: {
  readonly preferredLanguages: readonly string[];
  readonly attachment: Pick<Attachment, 'transcription' | 'translations' | 'alt' | 'originalName'>;
  readonly fallbackLanguage: string;
}): Served {
  const { preferredLanguages, attachment, fallbackLanguage } = params;
  const original = transcriptionTextOf(attachment.transcription) ?? attachment.alt ?? attachment.originalName ?? '';
  const originalLanguage = attachment.transcription?.language ?? fallbackLanguage;
  return served({
    preferredLanguages,
    originalLanguage,
    translations: transcriptTranslationTexts(attachment.translations),
    original,
    kind: 'voice',
  });
}

/** Une piste audio SERVIE — la paire fichier/langue, plus les métadonnées que la piste élue porte. */
export type ServedTrack = {
  readonly url: string;
  readonly language: string;
  /** Vrai quand la piste servie n'est PAS l'originale. */
  readonly translated: boolean;
  readonly mimeType?: string;
  readonly durationMs?: number;
  /** La piste imite la voix de l'auteur (#26429). */
  readonly cloned?: true;
};

/**
 * L'ÉLECTION DE LA PISTE (#5805, cycle 128) — REÇOIT la langue du texte déjà
 * servi (`servedTranscript` ci-dessus, ou `displayLanguage`), ne la
 * redescend JAMAIS : deux descentes indépendantes serviraient une
 * transcription française au-dessus d'une piste espagnole, un défaut PIRE
 * qu'une traduction absente (CLAUDE.md § Prisme, cycle 128 ; `tasks/lessons.md`
 * § 284). Miroir de `AudioTrackLanguageResolver.url(for:)`
 * (`:86-95`) : la langue servie SANS piste retombe sur l'original, exactement
 * comme la langue servie ÉGALE à l'originale.
 */
export function resolveAudioTrack(params: {
  readonly servedLanguage: string;
  readonly originalLanguage: string;
  readonly originalUrl: string;
  readonly translations: unknown;
}): ServedTrack {
  const { servedLanguage, originalLanguage, originalUrl, translations } = params;
  const original: ServedTrack = { url: originalUrl, language: originalLanguage, translated: false };
  if (servedLanguage === originalLanguage) return original;

  const track = transcriptTranslationTracks(translations)[servedLanguage];
  if (track === undefined) return original;

  return {
    url: track.url,
    language: servedLanguage,
    translated: true,
    ...(track.mimeType !== undefined ? { mimeType: track.mimeType } : {}),
    ...(track.durationMs !== undefined ? { durationMs: track.durationMs } : {}),
    ...(track.cloned === true ? { cloned: true as const } : {}),
  };
}

/**
 * L'ÉLECTION D'UN VOCAL, EN UN SEUL SITE (#9687) — le texte servi
 * (`servedTranscript`), PUIS la piste dans la langue de ce texte
 * (`resolveAudioTrack`) : une seule descente du Prisme (CLAUDE.md § Prisme,
 * cycle 128). Consommée par la bulle (`view/media.ts#electAudio`, qui y insère
 * la langue explorée) et par les cartes d'« Imagine »
 * (`export/message-card-subject.ts#servedCardMediaOf`) — ici, et pas dans
 * `view/media.ts`, pour que les cartes ne tirent pas le morceau des bulles.
 */
export function electServedAudio(params: {
  readonly preferredLanguages: readonly string[];
  readonly attachment: Pick<Attachment, 'transcription' | 'translations' | 'alt' | 'originalName' | 'fileUrl'>;
  readonly fallbackLanguage: string;
}): { readonly described: Served; readonly track: ServedTrack } {
  const described = servedTranscript(params);
  const track = resolveAudioTrack({
    servedLanguage: described.language,
    originalLanguage: params.attachment.transcription?.language ?? params.fallbackLanguage,
    originalUrl: params.attachment.fileUrl,
    translations: params.attachment.translations,
  });
  return { described, track };
}

