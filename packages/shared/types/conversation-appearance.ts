/**
 * `ConversationAppearance` (#10631, § 5.4) — le fond ET l'accent PERSONNELS
 * d'une conversation : un choix du lecteur, stocké sur sa ligne
 * `UserConversationPreferences`, synchronisé entre SES appareils, jamais
 * partagé avec les autres membres.
 *
 * Le fond COMMUN (#26356) est à côté : `Conversation.sharedBackground`, choisi
 * pour tout le monde, `null` quand il n'y en a pas. {@link electConversationBackground}
 * dit lequel des deux se peint.
 *
 * Deux lecteurs, deux régimes : `parseConversationAppearance` est STRICT (la
 * passerelle, à l'écriture) ; `readConversationAppearance` est TOLÉRANT PAR
 * CHAMP (les clients) — un fond d'une passerelle plus récente retombe sur
 * Signature sans perdre l'accent, et inversement. Absent ⇔ Signature.
 */
import * as z from 'zod/mini';
import { APPEARANCE_GAMUT, GAMUT_KEYS, isGamutKey, type GamutKey, type GamutScheme } from '../design/appearance/gamut.js';
import { conversationAccentPaletteFromPrimary, type ConversationAccentPalette } from '../utils/conversation-colors.js';
import { PACK_SLUG_PATTERN } from './content-pack.js';

export const APPEARANCE_VERSION = 1;

export const PHOTO_VEIL_MAX = 0.8;
export const PHOTO_VEIL_STEP = 0.05;
export const PHOTO_BLUR_MAX = 24;

const OBJECT_ID_PATTERN = /^[0-9a-f]{24}$/i;
const slug = z.string().check(z.regex(PACK_SLUG_PATTERN), z.maxLength(24));
const gamutKey = z.enum(GAMUT_KEYS);

const onVeilStep = (veil: number): boolean => Math.abs(veil / PHOTO_VEIL_STEP - Math.round(veil / PHOTO_VEIL_STEP)) < 1e-6;

/** Un fond de FICHIER : la pièce, son voile, son flou. Une vidéo se règle comme une photo. */
const MEDIA_SHAPE = {
  attachmentId: z.string().check(z.regex(OBJECT_ID_PATTERN)),
  veil: z.number().check(z.minimum(0), z.maximum(PHOTO_VEIL_MAX), z.refine(onVeilStep)),
  blur: z.int().check(z.minimum(0), z.maximum(PHOTO_BLUR_MAX)),
} as const;

const BACKGROUND_SHAPES = {
  signature: { kind: z.literal('signature') },
  design: { kind: z.literal('design'), pack: slug, design: slug },
  solid: { kind: z.literal('solid'), color: gamutKey },
  photo: { kind: z.literal('photo'), ...MEDIA_SHAPE },
  /** #26356 — muette et en boucle ; un client antérieur ne connaît pas ce fond et peint Signature. */
  video: { kind: z.literal('video'), ...MEDIA_SHAPE },
} as const;

/** À l'écriture : un champ inconnu est refusé. */
const BackgroundSchema = z.discriminatedUnion('kind', [
  z.strictObject(BACKGROUND_SHAPES.signature),
  z.strictObject(BACKGROUND_SHAPES.design),
  z.strictObject(BACKGROUND_SHAPES.solid),
  z.strictObject(BACKGROUND_SHAPES.photo),
  z.strictObject(BACKGROUND_SHAPES.video),
]);

/** À la lecture : un champ AJOUTÉ par une passerelle plus récente est ignoré, le fond connu reste servi. */
const TolerantBackgroundSchema = z.discriminatedUnion('kind', [
  z.object(BACKGROUND_SHAPES.signature),
  z.object(BACKGROUND_SHAPES.design),
  z.object(BACKGROUND_SHAPES.solid),
  z.object(BACKGROUND_SHAPES.photo),
  z.object(BACKGROUND_SHAPES.video),
]);
export type ConversationBackground = z.infer<typeof BackgroundSchema>;
export type MediaConversationBackground = Extract<ConversationBackground, { readonly attachmentId: string }>;

export const isMediaBackground = (background: ConversationBackground): background is MediaConversationBackground =>
  background.kind === 'photo' || background.kind === 'video';

const ConversationAppearanceSchema = z.strictObject({
  v: z.literal(APPEARANCE_VERSION),
  background: BackgroundSchema,
  /** `null` = l'accent calculé de la conversation (la loi actuelle). */
  accent: z.nullable(gamutKey),
  /** La couche Lottie ; ignorée sous « Réduire les animations ». */
  animate: z.boolean(),
});
export type ConversationAppearance = {
  readonly v: typeof APPEARANCE_VERSION;
  readonly background: ConversationBackground;
  readonly accent: GamutKey | null;
  readonly animate: boolean;
};

export const DEFAULT_APPEARANCE: ConversationAppearance = {
  v: APPEARANCE_VERSION,
  background: { kind: 'signature' },
  accent: null,
  animate: true,
};

/**
 * LE FOND PAR DÉFAUT DE CHAQUE TYPE DE CONVERSATION (#24350) — ce que peint `signature`, le fond de « rien de choisi ».
 * Des modèles du pack `essentiels`, installé d'office et que personne ne retire : chaque client les embarque, donc le
 * premier rendu du fil a déjà son fond, sans réseau. Le catalogue embarqué par iOS et Android porte cette table
 * (`conversationDefaults`), aucun client ne la recopie. Rien de stocké ne change : `{ kind: 'signature' }` reste la
 * valeur « rien de choisi », et un ancien client continue d'y peindre son dégradé.
 */
export const SIGNATURE_WALLPAPER_PACK = 'essentiels';

export const CONVERSATION_DEFAULT_WALLPAPERS = {
  direct: 'signature-prisme',
  group: 'signature-bulles',
  public: 'signature-constellation',
  global: 'signature-routes',
  broadcast: 'signature-diffusion',
} as const satisfies Readonly<Record<string, string>>;

const isDefaultedType = (type: string): type is keyof typeof CONVERSATION_DEFAULT_WALLPAPERS => Object.prototype.hasOwnProperty.call(CONVERSATION_DEFAULT_WALLPAPERS, type);

/** Le fond par défaut d'un type ; un type inconnu (d'une passerelle plus récente) se lit comme une conversation privée. */
export function defaultWallpaperFor(type: string | null | undefined): { readonly pack: string; readonly design: string } {
  const key = typeof type === 'string' && isDefaultedType(type) ? type : 'direct';
  return { pack: SIGNATURE_WALLPAPER_PACK, design: CONVERSATION_DEFAULT_WALLPAPERS[key] };
}

/** Un fond commun n'est jamais `signature` : « aucun » s'écrit `null`. */
export type SharedConversationBackground = Exclude<ConversationBackground, { readonly kind: 'signature' }>;

/** `Conversation.sharedBackground`, tel qu'il se range et se sert : le fond seul, ni accent ni auteur. */
export type SharedBackground = {
  readonly v: typeof APPEARANCE_VERSION;
  readonly background: SharedConversationBackground;
};

/**
 * La Signature choisie POUR MOI par-dessus un fond commun se range en modèle :
 * `{ kind: 'signature' }` veut dire « rien de choisi », donc « celui de tous ».
 */
export const explicitSignature = (conversationType: string | null | undefined): SharedConversationBackground => ({
  kind: 'design',
  ...defaultWallpaperFor(conversationType),
});

/** Le fond PEINT : le mien, sinon celui de tous, sinon `signature` (le fond du type). */
export function electConversationBackground(choices: {
  readonly personal: ConversationBackground;
  readonly shared: SharedConversationBackground | null;
}): ConversationBackground {
  return choices.personal.kind === 'signature' && choices.shared !== null ? choices.shared : choices.personal;
}

const MEBIBYTE = 1024 * 1024;

/** Ce qu'un fichier choisi comme fond accepte. Un GIF ou un SVG n'en est pas un : l'un ne s'arrête pas, l'autre est un document. */
export const BACKGROUND_MEDIA_LIMITS = {
  imageMaxBytes: 10 * MEBIBYTE,
  videoMaxBytes: 25 * MEBIBYTE,
  videoMaxDurationMs: 30_000,
  imageTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/avif'],
  videoTypes: ['video/mp4', 'video/quicktime', 'video/webm'],
} as const;

/** Un conteneur coupé à trente secondes finit sur l'image suivante : cet écart n'est pas une vidéo trop longue. */
const VIDEO_DURATION_SLACK_MS = 500;

export type BackgroundMediaRefusal = 'unsupported' | 'image-too-large' | 'video-too-large' | 'video-too-long';

/** `null` = admis. Une vidéo dont la durée est inconnue est refusée. */
export function refuseBackgroundMedia(media: {
  readonly mimeType: string;
  readonly bytes: number;
  readonly durationMs?: number | null;
}): BackgroundMediaRefusal | null {
  const { imageMaxBytes, videoMaxBytes, videoMaxDurationMs } = BACKGROUND_MEDIA_LIMITS;
  const type = (media.mimeType.split(';')[0] ?? '').trim().toLowerCase();
  if (!(media.bytes > 0)) return 'unsupported';
  if ((BACKGROUND_MEDIA_LIMITS.imageTypes as readonly string[]).includes(type)) return media.bytes > imageMaxBytes ? 'image-too-large' : null;
  if (!(BACKGROUND_MEDIA_LIMITS.videoTypes as readonly string[]).includes(type)) return 'unsupported';
  const { durationMs } = media;
  if (typeof durationMs !== 'number' || !(durationMs > 0)) return 'unsupported';
  if (durationMs > videoMaxDurationMs + VIDEO_DURATION_SLACK_MS) return 'video-too-long';
  return media.bytes > videoMaxBytes ? 'video-too-large' : null;
}

const SharedBackgroundSchema = z.strictObject({ v: z.literal(APPEARANCE_VERSION), background: BackgroundSchema });

export type SharedBackgroundWrite =
  | { readonly kind: 'set'; readonly shared: SharedBackground }
  | { readonly kind: 'cleared' }
  | { readonly kind: 'invalid' };

/** STRICT : la passerelle, à l'écriture. `null` retire le fond commun ; `invalid` ⇒ 400 `INVALID_APPEARANCE`. */
export function parseSharedBackground(input: unknown): SharedBackgroundWrite {
  if (input === null) return { kind: 'cleared' };
  const parsed = SharedBackgroundSchema.safeParse(input);
  if (!parsed.success) return { kind: 'invalid' };
  const { background } = parsed.data;
  return background.kind === 'signature' ? { kind: 'invalid' } : { kind: 'set', shared: { v: APPEARANCE_VERSION, background } };
}

/** TOLÉRANT : les clients. Un fond commun illisible ou d'une passerelle plus récente se lit « aucun ». */
export function readSharedBackground(input: unknown): SharedConversationBackground | null {
  const background = TolerantBackgroundSchema.safeParse(asRecord(input)?.['background']);
  return background.success && background.data.kind !== 'signature' ? background.data : null;
}

/** STRICT : la passerelle, à l'écriture. `null` ⇒ 400 `INVALID_APPEARANCE`. */
export const parseConversationAppearance = (input: unknown): ConversationAppearance | null => {
  const parsed = ConversationAppearanceSchema.safeParse(input);
  if (!parsed.success) return null;
  // Reconstruit champ par champ : la passerelle compile ces sources avec
  // `strictNullChecks: false`, où zod infère CHAQUE clé optionnelle — rendre
  // `parsed.data` tel quel cassait la construction de son image Docker.
  const { v, background, accent, animate } = parsed.data;
  return { v, background, accent, animate };
};

const asRecord = (input: unknown): Readonly<Record<string, unknown>> | null =>
  typeof input === 'object' && input !== null && !Array.isArray(input) ? (input as Readonly<Record<string, unknown>>) : null;

/** TOLÉRANT PAR CHAMP : les clients. Jamais une conversation illisible. */
export function readConversationAppearance(input: unknown): ConversationAppearance {
  const record = asRecord(input);
  if (record === null) return DEFAULT_APPEARANCE;
  const background = TolerantBackgroundSchema.safeParse(record['background']);
  return {
    v: APPEARANCE_VERSION,
    background: background.success ? background.data : DEFAULT_APPEARANCE.background,
    accent: isGamutKey(record['accent']) ? record['accent'] : null,
    animate: typeof record['animate'] === 'boolean' ? record['animate'] : DEFAULT_APPEARANCE.animate,
  };
}

/** La projection depuis le tableau `userPreferences` du wire (entrée unique du lecteur, `take: 1`). */
export function appearanceFromPreferences(userPreferences: unknown): ConversationAppearance {
  if (!Array.isArray(userPreferences)) return DEFAULT_APPEARANCE;
  const [own] = userPreferences as readonly unknown[];
  return readConversationAppearance(asRecord(own)?.['appearance']);
}

/**
 * L'accent EFFECTIF : un accent personnel ⇒ sa primaire dans le schéma
 * courant, déclinée à ±30° ; sinon la palette calculée de la conversation,
 * inchangée. UNE fonction, appelée par le site qui calcule déjà l'accent.
 */
export function resolveAppearanceAccent(args: {
  readonly computedPrimary: string;
  readonly appearance: ConversationAppearance;
  readonly scheme: GamutScheme;
}): ConversationAccentPalette {
  const { appearance, computedPrimary, scheme } = args;
  return conversationAccentPaletteFromPrimary(appearance.accent === null ? computedPrimary : APPEARANCE_GAMUT[appearance.accent][scheme].accent);
}
