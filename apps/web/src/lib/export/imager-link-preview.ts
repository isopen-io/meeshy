import { contentLinkTarget } from '@meeshy/shared/utils/content-link';

import type { FeedPost } from '@/lib/api/feed-pages';
import type { ContentCardModel } from '@/lib/feed/content-card';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { cardKindOf } from './imager-kind';
import type { CardLinkPreview } from './imager-link';
import type { CardLinkContent } from './message-card-content-card';
import type { CardSource } from './message-card-paint';

/**
 * **L'APERÇU D'UN LIEN SUR LA CARTE** (#25965) — le titre, le résumé et l'image
 * d'une adresse, quand Meeshy les connaît : une publication, un réel, une story
 * ou une humeur, directement ou par un lien suivi `/l/<jeton>`.
 *
 * **PUBLIC, OU RIEN.** Une carte quitte Meeshy : la lecture du lecteur ne suffit
 * pas à y peindre un contenu réservé à des amis. Sans aperçu, le lien garde son
 * hôte et son adresse — ce que le message écrivait déjà.
 *
 * Un site EXTERNE se lit par la passerelle (#25968) : la page n'a pas le droit de
 * le lire elle-même (CORS), et le site ne voit jamais l'adresse du lecteur. La
 * passerelle applique la préférence « Aperçu des liens ». Un lien né d'un échange
 * chiffré de bout en bout ne lui est JAMAIS montré : l'atelier ne le demande pas.
 */
export type ImagerLinkPreview = CardLinkPreview & {
  readonly image: CardSource | null;
  /** La carte du contenu Meeshy désigné — `null` : un site externe. */
  readonly content: CardLinkContent | null;
  readonly avatar: CardSource | null;
  /** Rend les pixels de l'image. */
  readonly dispose: () => void;
};

type Pixels = { readonly source: CardSource; readonly dispose: () => void };

export type LinkPreviewDeps = {
  readonly postIdOfToken: (token: string) => Promise<string | null>;
  readonly post: (postId: string) => Promise<FeedPost | null>;
  readonly faceOf: (post: FeedPost) => { readonly content: CardLinkContent; readonly imageUrl: string | null; readonly avatarUrl: string | null };
  readonly pixels: (url: string, id: string) => Promise<Pixels | null>;
};

/** 2:3, le portrait d'un réel ou d'une story sur la carte (contrat § 4). */
const PORTRAIT_RATIO = 2 / 3;

const isPublic = (post: { readonly visibility?: string | null }): boolean => (post.visibility ?? '').toUpperCase() === 'PUBLIC';

/** Une republication montre son original : lui aussi doit être public quand la passerelle dit son audience. */
const travels = (post: FeedPost): boolean => {
  const original = post.repostOf as { readonly visibility?: string | null } | null | undefined;
  return isPublic(post) && (original?.visibility === undefined || original.visibility === null || isPublic(original));
};

export async function linkPreviewOf(url: string, deps: LinkPreviewDeps): Promise<ImagerLinkPreview | null> {
  const target = contentLinkTarget(url);
  if (target === null) return null;
  const postId = target.kind === 'content' ? target.postId : await deps.postIdOfToken(target.token);
  const post = postId === null ? null : await deps.post(postId);
  if (post === null || !travels(post)) return null;
  const face = deps.faceOf(post);
  const read = (address: string | null, id: string) => (address === null ? null : deps.pixels(address, id).catch(() => null));
  const [image, avatar] = await Promise.all([read(face.imageUrl, post.id), read(face.avatarUrl, `${post.id}-avatar`)]);
  return {
    title: face.content.author,
    description: face.content.text,
    image: image?.source ?? null,
    content: face.content,
    avatar: avatar?.source ?? null,
    dispose: () => {
      image?.dispose();
      avatar?.dispose();
    },
  };
}

/** Une vidéo ou une image seule garde sa nature ; un son seul se montre par son lecteur. */
export function linkContentOf(model: ContentCardModel, label: string): CardLinkContent {
  const only = model.visual.kind === 'media' ? model.visual.media : null;
  const portrait = model.type === 'REEL' || model.type === 'STORY';
  return {
    kind: cardKindOf({ support: model.type, supportPainted: true, comment: false }) ?? 'post',
    label,
    author: model.author.name,
    initials: model.author.initials,
    text: [model.moodEmoji, model.text?.full].filter((word) => word !== undefined).join(' ') || null,
    ratio: portrait ? PORTRAIT_RATIO : (model.media?.aspectRatio ?? 1),
    video: only?.kind === 'video' ? { durationMs: only.durationMs ?? null } : null,
    sound: model.visual.kind === 'sound' ? { durationMs: model.visual.sound.durationSeconds === undefined ? null : model.visual.sound.durationSeconds * 1000 } : null,
    likes: model.stats.likes,
    favorites: model.stats.favorites,
  };
}

export type ExternalPreview = { readonly title: string | null; readonly description: string | null; readonly image: { readonly data: string } | null };

export type ExternalPreviewDeps = {
  readonly read: (url: string) => Promise<ExternalPreview | null>;
  readonly pixelsOf: (blob: Blob) => Promise<Pixels | null>;
};

const JPEG = 'image/jpeg';

const blobOf = (base64: string): Blob | null => {
  try {
    return new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))], { type: JPEG });
  } catch {
    return null;
  }
};

/** Le titre, le résumé et l'image d'un site externe, lus par la passerelle — l'image arrive déjà réencodée. */
export async function externalPreviewOf(url: string, deps: ExternalPreviewDeps): Promise<ImagerLinkPreview | null> {
  const found = await deps.read(url);
  if (found === null) return null;
  const blob = found.image === null ? null : blobOf(found.image.data);
  const image = blob === null ? null : await deps.pixelsOf(blob).catch(() => null);
  if (found.title === null && found.description === null && image === null) return null;
  return { title: found.title, description: found.description, image: image?.source ?? null, content: null, avatar: null, dispose: () => image?.dispose() };
}

const IMAGE_TIMEOUT_MS = 8000;

async function pixelsOfBlob(blob: Blob): Promise<Pixels | null> {
  const media = await import('./message-card-media-load');
  const bitmap = await media.browserDecodeImage(window)?.(blob).catch(() => null);
  if (bitmap != null) return { source: bitmap, dispose: () => ('close' in bitmap && typeof bitmap.close === 'function' ? bitmap.close() : undefined) };
  const address = URL.createObjectURL(blob);
  const source = await media.imageFromUrl(address, document, IMAGE_TIMEOUT_MS);
  if (source === null) URL.revokeObjectURL(address);
  return source === null ? null : { source, dispose: () => URL.revokeObjectURL(address) };
}

async function browserDeps(): Promise<LinkPreviewDeps> {
  const [{ apiDeps }, { appQueryClient }, content, { contentCardModelOf }, { fetchCardMediaBlob }, { currentReaderLanguages }, { currentInterfaceLanguage }, { translateExportCard }] = await Promise.all([
    import('@/lib/api/deps'),
    import('@/lib/api/query-client'),
    import('@/lib/api/content-card'),
    import('@/lib/feed/content-card'),
    import('./message-card-fetch'),
    import('./scene/scene-export-launch'),
    import('@/lib/interface-language'),
    import('@/lib/i18n-export-card-catalog'),
  ]);
  const language: InterfaceLanguage = currentInterfaceLanguage();
  return {
    postIdOfToken: async (token) => (await appQueryClient.fetchQuery(content.contentLinkTargetQueryOptions(apiDeps, token)))?.postId ?? null,
    post: async (postId) => (await appQueryClient.fetchQuery(content.contentPostQueryOptions({ ...apiDeps, postId, queryClient: appQueryClient }))) ?? null,
    faceOf: (post) => {
      const model = contentCardModelOf(post, { preferredLanguages: currentReaderLanguages(), now: new Date(), linkType: null, language });
      const kind = cardKindOf({ support: model.type, supportPainted: true, comment: false }) ?? 'post';
      return { content: linkContentOf(model, translateExportCard(language, `export.card.kind.${kind}`)), imageUrl: model.media?.src ?? null, avatarUrl: model.author.avatarSrc ?? null };
    },
    pixels: async (url, id) => {
      const blob = await fetchCardMediaBlob(url, `link-${id}`);
      return blob === null ? null : pixelsOfBlob(blob);
    },
  };
}

async function readExternal(url: string): Promise<ExternalPreview | null> {
  const [{ apiDeps }, { loadLinkPreview }] = await Promise.all([import('@/lib/api/deps'), import('@/lib/api/link-preview')]);
  const result = await loadLinkPreview(apiDeps, url);
  return result.ok ? result.data : null;
}

/** `null` : rien à montrer de plus que l'adresse. */
export const loadImagerLinkPreview = async (url: string): Promise<ImagerLinkPreview | null> =>
  contentLinkTarget(url) === null ? externalPreviewOf(url, { read: readExternal, pixelsOf: pixelsOfBlob }) : linkPreviewOf(url, await browserDeps());
