/**
 * L'APERÇU D'UN CONTENU POUR LES ROBOTS (#3673, parapluie #19331) — un post, un réel,
 * une story ou une humeur, déplié par WhatsApp, iMessage, Telegram, X ou Slack.
 *
 * Le robot est un lecteur SANS compte. Un contenu ne se nomme donc que si la loi de
 * lecture anonyme le sert (`isServableToAnonymous`, #9149 : public, vivant, d'un auteur
 * actif, et l'original d'une republication aussi) : la carte ne dit alors rien que le
 * lien n'ouvre déjà à quiconque le tient. Tout le reste rend l'aperçu GÉNÉRIQUE de
 * Meeshy, le même pour tous, qui ne dit pas si le contenu existe.
 *
 * Ce qui part : le TYPE et l'AUTEUR (« Réel de Amani Diallo »), le TEXTE, l'IMAGE — celle
 * que la passerelle COMPOSE pour toute publication (#21169, `ogImage/`) : la vignette d'une
 * vidéo, l'image, le son ou le texte sur le visuel de sa graine — et, pour une vidéo qu'un
 * robot sait jouer, `og:video`. Jamais un compteur, une
 * audience, un destinataire ni une coordonnée : le `select` ne les charge pas.
 *
 * Aux MOTEURS (#22422), la même carte dit en plus son adresse canonique, l'adresse de la
 * fiche de son auteur, son image carrée et ses données structurées (`structuredData.ts`)
 * — et s'indexe si le déploiement l'accorde (`indexable`). Le générique n'en porte aucune
 * et reste `noindex`.
 *
 * JAMAIS de date (#22628, décision porteur du 2026-12-06) : ni `article:published_time`,
 * ni `datePublished` / `uploadDate`, ni dans l'image. La page et l'image montrent l'AUTEUR
 * — son avatar, sa décoration d'avatar, la pastille de son humeur publique et vivante, son
 * nom — et aucun compteur ni bouton d'action.
 *
 * Langue (Prisme, face du cadrage) : celle que le robot demande (`Accept-Language`),
 * puis la langue d'origine du contenu, puis le français. Le texte descend les langues
 * du robot : une traduction à un rang servi gagne, sinon l'original (règle 1, jamais
 * une autre traduction).
 */

import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { isValidObjectId } from '@meeshy/shared/utils/object-id';
import { buildPostTranslationRecord, resolvePrismTranslation } from '@meeshy/shared/utils/conversation-helpers';
import { contentWebUrl } from '@meeshy/shared/utils/content-link';
import { formatClock } from '@meeshy/shared/utils/duration-format';
import { isServableToAnonymous } from '../../routes/posts/anonymousPostGate';
import { NOT_DELETED } from '../posts/softDelete';
import { publicMediaUrlFromEnv } from '../attachments/publicMediaUrl';
import { UNFURL_COPY, unfurlLanguageOf, type UnfurlContentKind, type UnfurlCopy, type UnfurlLanguage, type UnfurlMediaNature } from './catalog';
import {
  acceptedLanguages,
  cleanUserText,
  composeLinkUnfurl,
  LINK_UNFURL_OPEN_QUERY,
  type LinkUnfurl,
  type UnfurlAudio,
  type UnfurlVideo
} from './page';
import { OG_FRAMES, type OgCard, type OgFace, type OgFormat, type OgImageRef } from './ogImage/faces';
import { ogCardVersion } from './ogImage/cache';
import { contentStructuredData } from './structuredData';
import { storageKeyOfMediaUrl } from './ogImage/storedImage';
import { ogAuthorRingOf } from './ogImage/authorRing';
import { withoutPictographs } from './ogImage/faces';
import { mediaInSceneOrder } from './sceneLead';
import { fnv1a32 } from '@meeshy/shared/utils/publication-visual-seed';

const NAME_MAX = 60;
const TEXT_MAX = 200;
const DEFAULT_LANGUAGE: UnfurlLanguage = 'fr';

/** La plus grande variante d'image que l'image d'aperçu décode : celle du cadre, jamais plus. */
const IMAGE_WIDTH_MAX = 1200;

/** Les codecs qu'un lecteur de robot (Facebook, Telegram, Discord) sait jouer. */
const PLAYABLE_VIDEO_CODECS: ReadonlySet<string> = new Set(['h264', 'avc', 'avc1']);

const MEDIA_GLYPH: Readonly<Record<UnfurlMediaNature, string>> = { image: '📷', video: '🎬', audio: '🎤' };

const CONTENT_KINDS: ReadonlySet<string> = new Set<UnfurlContentKind>(['POST', 'REEL', 'STORY', 'STATUS']);

const MOOD_MAX = 8;

/**
 * L'humeur COURANTE de l'auteur (#22628) : la plus récente de ses humeurs PUBLIQUES,
 * vivantes, qui portent un émoji. Rien de ce qu'un lecteur sans compte ne voit pas :
 * une humeur réservée aux amis ou échue ne se lit même pas.
 */
const currentMoodSelect = (now: Date) =>
  ({
    where: { type: 'STATUS', visibility: 'PUBLIC', deletedAt: NOT_DELETED, moodEmoji: { not: null }, expiresAt: { gt: now } },
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { moodEmoji: true, visibility: true, deletedAt: true, expiresAt: true }
  }) as const;

const authorSelect = (now: Date) =>
  ({
    username: true,
    displayName: true,
    avatar: true,
    isActive: true,
    deletedAt: true,
    deactivatedAt: true,
    equippedAvatarRing: true,
    posts: currentMoodSelect(now)
  }) as const;

const mediaSelect = {
  id: true,
  mimeType: true,
  fileSize: true,
  fileUrl: true,
  thumbnailUrl: true,
  width: true,
  height: true,
  duration: true,
  imageVariants: true,
  renditions: true,
  videoCodec: true,
  variantOf: true
} as const;

/**
 * Ce que l'aperçu lit d'un contenu — un SUR-ENSEMBLE de `ANONYMOUS_POST_ACL_SELECT`, que
 * la garde lit : la loi de lecture anonyme s'applique telle quelle, sans seconde copie.
 */
const contentUnfurlSelect = (now: Date) => ({
  id: true,
  type: true,
  visibility: true,
  deletedAt: true,
  expiresAt: true,
  repostOfId: true,
  content: true,
  originalLanguage: true,
  translations: true,
  moodEmoji: true,
  storyEffects: true,
  author: { select: authorSelect(now) },
  media: { select: mediaSelect, orderBy: { order: 'asc' } },
  repostOf: {
    select: {
      visibility: true,
      deletedAt: true,
      expiresAt: true,
      author: { select: { isActive: true, deletedAt: true, deactivatedAt: true } },
      content: true,
      originalLanguage: true,
      translations: true,
      storyEffects: true,
      media: { select: mediaSelect, orderBy: { order: 'asc' } }
    }
  }
}) satisfies Prisma.PostSelect;

type UnfurlMediaRow = {
  readonly id?: string | null;
  readonly mimeType: string;
  readonly fileSize: number | null;
  readonly fileUrl: string;
  readonly thumbnailUrl: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly duration: number | null;
  readonly imageVariants: unknown;
  readonly renditions: unknown;
  readonly videoCodec: string | null;
  readonly variantOf?: string | null;
};

type Lifetime = { readonly visibility: string; readonly deletedAt: Date | null; readonly expiresAt: Date | null };

type Readable = {
  readonly content: string | null;
  readonly originalLanguage: string | null;
  readonly translations: unknown;
  readonly media: readonly UnfurlMediaRow[];
  /** Le canvas d'une publication composée : sa première scène décide ce qui se montre (#24427). */
  readonly storyEffects?: unknown;
};

export type ContentUnfurlSource = Lifetime & Readable & {
  readonly id: string;
  readonly type: string;
  readonly repostOfId: string | null;
  readonly moodEmoji: string | null;
  readonly author: {
    readonly username: string;
    readonly displayName: string | null;
    readonly avatar: string | null;
    readonly isActive: boolean;
    readonly deletedAt: Date | null;
    readonly deactivatedAt: Date | null;
    /** Le contour équipé (`"<pack>/<item>"`), visible des autres (#10632). */
    readonly equippedAvatarRing?: string | null;
    /** Son humeur courante, au plus une (`currentMoodSelect`). */
    readonly posts?: readonly (Lifetime & { readonly moodEmoji: string | null })[];
  } | null;
  readonly repostOf: (Lifetime & Readable & {
    readonly author: { readonly isActive: boolean; readonly deletedAt: Date | null; readonly deactivatedAt: Date | null } | null;
  }) | null;
};

/** Un identifiant de contenu plausible : un ObjectId. Tout le reste est inconnu, sans lecture. */
export function isContentUnfurlId(postId: string): boolean {
  return isValidObjectId(postId);
}

export async function loadContentUnfurlSource(prisma: PrismaClient, postId: string, now: Date = new Date()): Promise<ContentUnfurlSource | null> {
  return prisma.post.findFirst({
    where: { id: postId, deletedAt: NOT_DELETED },
    select: contentUnfurlSelect(now)
  });
}

const isContentKind = (type: string): type is UnfurlContentKind => CONTENT_KINDS.has(type);

/** Une adresse qu'un robot peut aller chercher : absolue et en `https`. */
function publicUrl(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  if (trimmed.length === 0) return null;
  const url = publicMediaUrlFromEnv(trimmed);
  return /^https:\/\//i.test(url) ? url : null;
}

const natureOf = (media: UnfurlMediaRow): UnfurlMediaNature | null => {
  const mime = media.mimeType.toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return null;
};

type Rendition = { readonly url: string; readonly width: number; readonly height: number; readonly codec?: string; readonly format?: string };

const renditionsOf = (raw: unknown): readonly Rendition[] =>
  Array.isArray(raw)
    ? raw.filter((entry): entry is Rendition =>
        typeof entry === 'object' && entry !== null &&
        typeof (entry as Rendition).url === 'string' &&
        Number.isFinite((entry as Rendition).width) && Number.isFinite((entry as Rendition).height))
    : [];

const durationOf = (media: UnfurlMediaRow): number | null =>
  media.duration !== null && Number.isFinite(media.duration) && media.duration > 0 ? media.duration : null;

/** Le fichier H.264 d'une vidéo : son rendu de compatibilité, sinon l'original s'il en est un. */
function playableVideoOf(media: UnfurlMediaRow): UnfurlVideo | null {
  const rendition = renditionsOf(media.renditions).find((entry) => PLAYABLE_VIDEO_CODECS.has((entry.codec ?? '').toLowerCase()));
  const renditionUrl = publicUrl(rendition?.url);
  if (rendition !== undefined && renditionUrl !== null) {
    return { url: renditionUrl, type: 'video/mp4', width: rendition.width, height: rendition.height, durationMs: durationOf(media) };
  }
  const codec = (media.videoCodec ?? '').toLowerCase();
  const fileUrl = publicUrl(media.fileUrl);
  if (fileUrl === null || media.mimeType.toLowerCase() !== 'video/mp4' || !PLAYABLE_VIDEO_CODECS.has(codec)) return null;
  return { url: fileUrl, type: 'video/mp4', width: media.width, height: media.height, durationMs: durationOf(media) };
}

/** La vidéo qu'un robot sait jouer, quand le premier média qui se MONTRE en est une (une image passe devant). */
function playableVideoOfFirstVisual(media: readonly UnfurlMediaRow[]): UnfurlVideo | null {
  const first = firstVisual(media);
  return first === undefined || natureOf(first) !== 'video' ? null : playableVideoOf(first);
}

/** « 🎬 Vidéo · 0:42 » : la description d'un média sans texte — celui qui se MONTRE. */
function mediaDescription(copy: UnfurlCopy, media: readonly UnfurlMediaRow[]): string | null {
  const first = leadMedia(media);
  if (first === undefined) return null;
  const nature = natureOf(first) as UnfurlMediaNature;
  const label = `${MEDIA_GLYPH[nature]} ${copy.mediaNature[nature]}`;
  const duration = nature !== 'image' && first.duration !== null && first.duration > 0 ? formatClock(first.duration / 1000) : null;
  return duration === null ? label : `${label} · ${duration}`;
}

/** Le texte du contenu dans les langues du robot, et la langue où il est servi : une traduction à un rang servi, sinon l'original. */
function servedTextIn(readable: Readable, robotLanguages: readonly string[]): { readonly text: string | null; readonly language: string | null } {
  const served = resolvePrismTranslation({
    translations: buildPostTranslationRecord(readable.translations),
    originalLanguage: readable.originalLanguage,
    preferredLanguages: robotLanguages
  });
  return { text: cleanUserText(served?.text ?? readable.content, TEXT_MAX), language: served?.language ?? readable.originalLanguage };
}

const servedText = (readable: Readable, robotLanguages: readonly string[]): string | null => servedTextIn(readable, robotLanguages).text;

/** Le premier média qui se MONTRE : une image ou une vidéo. */
const firstVisual = (media: readonly UnfurlMediaRow[]): UnfurlMediaRow | undefined =>
  media.find((entry) => natureOf(entry) === 'image' || natureOf(entry) === 'video');

/** Le média que la carte annonce : le premier qui se montre, sinon le premier son (#24427). */
const leadMedia = (media: readonly UnfurlMediaRow[]): UnfurlMediaRow | undefined =>
  firstVisual(media) ?? media.find((entry) => natureOf(entry) === 'audio');

/**
 * Le plus lourd des sons qu'un aperçu embarque (#24427) : un vocal ou un extrait tient
 * largement dessous ; au-delà, la carte montre l'onde et la durée sans rien embarquer.
 */
export const OG_AUDIO_BYTES_MAX = 15_000_000;

const AUDIO_MIME = /^audio\/[a-z0-9.+-]{1,40}$/;

/** Le son qu'un aperçu embarque : celui que la carte annonce, s'il est un son, léger, au stockage et d'un type lisible. */
export type OgAudioSource = { readonly key: string; readonly type: string };

function ogAudioOf(media: readonly UnfurlMediaRow[]): OgAudioSource | null {
  const lead = leadMedia(media);
  if (lead === undefined || natureOf(lead) !== 'audio') return null;
  if (lead.fileSize === null || lead.fileSize <= 0 || lead.fileSize > OG_AUDIO_BYTES_MAX) return null;
  const type = lead.mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  const key = storageKeyOfMediaUrl(lead.fileUrl);
  return key === null || !AUDIO_MIME.test(type) ? null : { key, type };
}

/** L'adresse du son embarqué : la porte de la passerelle, jamais le fichier nu ; `v` change avec le fichier. */
export function contentOgAudioUrl(postId: string, audio: OgAudioSource): string {
  return publicMediaUrlFromEnv(`/api/v1/posts/${encodeURIComponent(postId)}/og.audio?v=${ogAudioVersion(audio)}`);
}

export const ogAudioVersion = (audio: OgAudioSource): string => fnv1a32(`${audio.key}|${audio.type}`).toString(16);

/** L'adresse de la fiche de l'auteur, celle que `/u/<pseudo>` ouvre. */
const authorWebUrl = (origin: string, username: string): string => `${origin.replace(/\/+$/, '')}/u/${encodeURIComponent(username)}`;

function copyLanguage(robotLanguages: readonly string[], originalLanguage: string | null): UnfurlLanguage {
  const candidates = [...robotLanguages, originalLanguage ?? ''];
  return candidates.map(unfurlLanguageOf).find((language): language is UnfurlLanguage => language !== null) ?? DEFAULT_LANGUAGE;
}

/** Les médias propres du contenu : une variante générée (piste traduite) n'en est pas un. */
const ownMedia = (media: readonly UnfurlMediaRow[]): readonly UnfurlMediaRow[] => media.filter((entry) => !entry.variantOf);

/**
 * Les médias que la carte montre, dans l'ordre où le lecteur les voit : ceux du contenu, sinon
 * ceux de l'original d'une republication — chacun rangé par la première scène de SON canvas.
 */
function shownMedia(source: ContentUnfurlSource): readonly UnfurlMediaRow[] {
  const owner: Readable = ownMedia(source.media).length > 0 || source.repostOf === null ? source : source.repostOf;
  return mediaInSceneOrder(ownMedia(owner.media), owner.storyEffects);
}

export function composeContentUnfurl(params: {
  readonly source: ContentUnfurlSource | null;
  readonly acceptLanguage: string | undefined;
  readonly origin: string;
  readonly now: Date;
  /**
   * Le déploiement laisse-t-il ses contenus publics s'indexer (#22422) ? Absent : non.
   * Seule la carte NOMMÉE d'un contenu servable en hérite — le générique reste `noindex`.
   */
  readonly indexable?: boolean;
}): LinkUnfurl {
  const { source, acceptLanguage, origin, now } = params;
  const generic = composeLinkUnfurl({ source: null, identifier: '', acceptLanguage, origin, now });
  if (source === null || !isContentKind(source.type) || !isServableToAnonymous(source, now)) return generic;

  const author = source.author;
  const username = cleanUserText(author?.username, NAME_MAX);
  if (author === null || username === null) return generic;
  const name = cleanUserText(author.displayName, NAME_MAX) ?? `@${username}`;

  const ownText = cleanUserText(source.content, TEXT_MAX);
  const readable: Readable = ownText === null && source.repostOf !== null ? source.repostOf : source;
  const media = shownMedia(source);

  const robotLanguages = acceptedLanguages(acceptLanguage);
  const lang = copyLanguage(robotLanguages, readable.originalLanguage);
  const copy = UNFURL_COPY[lang];
  const { text, language: textLanguage } = servedTextIn(readable, robotLanguages);
  const mood = source.type === 'STATUS' ? cleanUserText(source.moodEmoji, 8) : null;
  const body = [mood, text].filter((part): part is string => part !== null).join(' ');
  const description = body.length > 0 ? body : mediaDescription(copy, media) ?? copy.contentPromise;

  const url = contentWebUrl(origin, source.type, source.id);
  const card: LinkUnfurl = {
    ...generic,
    lang,
    dir: copy.dir,
    locale: copy.locale,
    title: copy.contentBy[source.type](name),
    description,
    url,
    openUrl: `${url}?${LINK_UNFURL_OPEN_QUERY}`,
    linkLabel: copy.openContent,
    imageAlt: name,
    ogType: 'article'
  };

  const ogCard = contentOgCard({ source, language: lang, now });
  const video = playableVideoOfFirstVisual(media);
  const visual = firstVisual(media);
  const ogAudio = ogCard === null ? null : ogAudioOf(media);
  const audio: UnfurlAudio | null = ogAudio === null ? null : { url: contentOgAudioUrl(source.id, ogAudio), type: ogAudio.type };
  const imageUrl = ogCard === null ? generic.imageUrl : contentOgImageUrl({ postId: source.id, language: lang, card: ogCard });
  const squareImage = ogCard === null
    ? undefined
    : {
        url: contentOgImageUrl({ postId: source.id, language: lang, card: ogCard, format: 'square' }),
        type: 'image/png',
        width: OG_FRAMES.square.width,
        height: OG_FRAMES.square.height
      };
  const authorUrl = authorWebUrl(origin, username);
  return {
    ...card,
    imageUrl,
    imageMeta: ogCard === null ? undefined : { type: 'image/png', width: OG_FRAMES.wide.width, height: OG_FRAMES.wide.height },
    imageAlt: ogCard === null ? generic.imageAlt : name,
    card: 'summary_large_image',
    ogType: video === null ? 'article' : 'video.other',
    video,
    audio,
    indexable: params.indexable === true,
    ...(source.expiresAt === null ? {} : { availableUntil: source.expiresAt }),
    canonicalUrl: url,
    squareImage,
    article: { authorUrl },
    structuredData: contentStructuredData({
      origin: origin.replace(/\/+$/, ''),
      url,
      title: card.title,
      text: body.length > 0 ? body : null,
      description,
      language: body.length > 0 ? textLanguage : lang,
      authorName: name,
      authorUrl,
      images: squareImage === undefined ? [imageUrl] : [imageUrl, squareImage.url],
      isVideo: visual !== undefined && natureOf(visual) === 'video',
      video,
      durationMs: visual?.duration ?? null
    })
  };
}

/**
 * L'adresse de l'image composée (#21169) : la route de la passerelle, la langue du robot, l'empreinte de ce qu'elle montre.
 * `format: 'square'` désigne le carré 1200 × 1200 (#22422) ; absent, l'adresse de la large, inchangée.
 */
export function contentOgImageUrl(params: {
  readonly postId: string;
  readonly language: UnfurlLanguage;
  readonly card: OgCard;
  readonly format?: OgFormat;
}): string {
  const query = `${OG_IMAGE_LANGUAGE_QUERY}=${params.language}&v=${ogCardVersion(params.card)}${params.format === 'square' ? '&f=square' : ''}`;
  return publicMediaUrlFromEnv(`/api/v1/posts/${encodeURIComponent(params.postId)}/og.png?${query}`);
}

/** Le paramètre qui porte la langue du robot jusqu'à l'image : celui qui la télécharge n'envoie pas forcément la même. */
export const OG_IMAGE_LANGUAGE_QUERY = 'l';

/** Une image du stockage : la variante ≤ 1200 px, sinon la vignette, sinon l'original — par sa clé, jamais par une adresse. */
function ogImageRefOf(entry: UnfurlMediaRow): OgImageRef | null {
  const variant = renditionsOf(entry.imageVariants)
    .filter((candidate) => candidate.width <= IMAGE_WIDTH_MAX && storageKeyOfMediaUrl(candidate.url) !== null)
    .reduce<Rendition | null>((best, candidate) => (best === null || candidate.width > best.width ? candidate : best), null);
  if (variant !== null) return { key: storageKeyOfMediaUrl(variant.url) as string, width: variant.width, height: variant.height };
  const thumbnail = storageKeyOfMediaUrl(entry.thumbnailUrl);
  if (thumbnail !== null) return { key: thumbnail, width: null, height: null };
  const original = storageKeyOfMediaUrl(entry.fileUrl);
  return original === null ? null : { key: original, width: entry.width, height: entry.height };
}

function ogFaceOf(media: readonly UnfurlMediaRow[], text: string | null): OgFace {
  const first = leadMedia(media);
  const nature = first === undefined ? null : natureOf(first);
  const durationMs = first?.duration !== null && first?.duration !== undefined && first.duration > 0 ? first.duration : null;
  if (first !== undefined && nature === 'video') {
    const poster = storageKeyOfMediaUrl(first.thumbnailUrl);
    return { kind: 'video', poster: poster === null ? null : { key: poster, width: null, height: null }, durationMs };
  }
  if (nature === 'audio') return { kind: 'audio', durationMs };
  const images = media.filter((entry) => natureOf(entry) === 'image');
  const image = images.length > 0 ? ogImageRefOf(images[0]) : null;
  return image === null ? { kind: 'text', text } : { kind: 'image', image, count: images.length };
}

/** Un émoji d'humeur dessinable : des pictogrammes, et rien d'autre. */
function moodEmojiOf(value: string | null | undefined): string | null {
  const mood = cleanUserText(value, MOOD_MAX);
  return mood !== null && withoutPictographs(mood) === '' && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(mood) ? mood : null;
}

const isAlivePublic = (row: Lifetime, now: Date): boolean =>
  row.visibility === 'PUBLIC' && row.deletedAt === null && row.expiresAt !== null && row.expiresAt.getTime() > now.getTime();

/** L'humeur que la pastille montre : l'humeur publique et vivante de l'auteur, sinon celle de l'humeur même qu'on déplie. */
function authorMoodOf(source: ContentUnfurlSource, now: Date): string | null {
  const current = (source.author?.posts ?? []).find((row) => isAlivePublic(row, now) && moodEmojiOf(row.moodEmoji) !== null);
  if (current !== undefined) return moodEmojiOf(current.moodEmoji);
  return source.type === 'STATUS' && isAlivePublic(source, now) ? moodEmojiOf(source.moodEmoji) : null;
}

/** L'avatar de l'auteur, par sa clé de stockage : une adresse tierce n'en a pas, et rien ne part la chercher. */
function authorAvatarOf(avatar: string | null | undefined): OgImageRef | null {
  const key = storageKeyOfMediaUrl(avatar);
  return key === null ? null : { key, width: null, height: null };
}

/**
 * La carte que l'image d'aperçu dessine (#21169), sous la MÊME loi que la page : `null` pour
 * tout contenu qu'un lecteur sans compte ne peut pas lire. Le texte descend la seule langue
 * du robot ; la graine est celle du contenu MONTRÉ — l'original d'une republication nue.
 */
export function contentOgCard(params: {
  readonly source: ContentUnfurlSource | null;
  readonly language: UnfurlLanguage;
  readonly now: Date;
}): OgCard | null {
  const { source, language, now } = params;
  if (source === null || !isContentKind(source.type) || !isServableToAnonymous(source, now)) return null;
  const author = source.author;
  const username = cleanUserText(author?.username, NAME_MAX);
  if (author === null || username === null) return null;
  const ownText = cleanUserText(source.content, TEXT_MAX);
  const showsOriginal = ownText === null && ownMedia(source.media).length === 0 && source.repostOf !== null && source.repostOfId !== null;
  const readable: Readable = ownText === null && source.repostOf !== null ? source.repostOf : source;
  const media = shownMedia(source);
  return {
    seedId: showsOriginal ? (source.repostOfId as string) : source.id,
    authorName: cleanUserText(author.displayName, NAME_MAX) ?? `@${username}`,
    authorAvatar: authorAvatarOf(author.avatar),
    authorMood: authorMoodOf(source, now),
    authorRing: ogAuthorRingOf(author.equippedAvatarRing),
    kindLabel: UNFURL_COPY[language].contentKind[source.type],
    face: ogFaceOf(media, servedText(readable, [language]))
  };
}

/**
 * Le son que la porte `og.audio` sert (#24427), sous la MÊME loi que la page et l'image : `null`
 * pour tout contenu qu'un lecteur sans compte ne peut pas lire, ou qui ne s'annonce pas par un son.
 */
export function contentOgAudio(params: { readonly source: ContentUnfurlSource | null; readonly now: Date }): OgAudioSource | null {
  const { source, now } = params;
  if (contentOgCard({ source, language: DEFAULT_LANGUAGE, now }) === null || source === null) return null;
  return ogAudioOf(shownMedia(source));
}
