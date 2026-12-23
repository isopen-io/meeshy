import { contentLinkTarget } from '@meeshy/shared/utils/content-link';

import type { FeedPost } from '@/lib/api/feed-pages';
import type { InterfaceLanguage } from '@/lib/interface-language';

import type { CardLinkPreview } from './imager-link';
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
 * Un site EXTERNE n'a pas d'aperçu sur le web : la page n'a pas le droit de le
 * lire (CORS), et la passerelle ne le sert pas encore (#25968).
 */
export type ImagerLinkPreview = CardLinkPreview & {
  readonly image: CardSource | null;
  /** Rend les pixels de l'image. */
  readonly dispose: () => void;
};

export type LinkPreviewDeps = {
  readonly postIdOfToken: (token: string) => Promise<string | null>;
  readonly post: (postId: string) => Promise<FeedPost | null>;
  readonly faceOf: (post: FeedPost) => { readonly title: string | null; readonly description: string | null; readonly imageUrl: string | null };
  readonly pixels: (url: string, postId: string) => Promise<{ readonly source: CardSource; readonly dispose: () => void } | null>;
};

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
  const image = face.imageUrl === null ? null : await deps.pixels(face.imageUrl, post.id);
  return { title: face.title, description: face.description, image: image?.source ?? null, dispose: () => image?.dispose() };
}

async function browserDeps(): Promise<LinkPreviewDeps> {
  const [{ apiDeps }, { appQueryClient }, content, { contentCardModelOf }, { fetchCardMediaBlob }, media, { currentReaderLanguages }, { currentInterfaceLanguage }] = await Promise.all([
    import('@/lib/api/deps'),
    import('@/lib/api/query-client'),
    import('@/lib/api/content-card'),
    import('@/lib/feed/content-card'),
    import('./message-card-fetch'),
    import('./message-card-media-load'),
    import('./scene/scene-export-launch'),
    import('@/lib/interface-language'),
  ]);
  const language: InterfaceLanguage = currentInterfaceLanguage();
  const decode = media.browserDecodeImage(window);
  return {
    postIdOfToken: async (token) => (await appQueryClient.fetchQuery(content.contentLinkTargetQueryOptions(apiDeps, token)))?.postId ?? null,
    post: async (postId) => (await appQueryClient.fetchQuery(content.contentPostQueryOptions({ ...apiDeps, postId, queryClient: appQueryClient }))) ?? null,
    faceOf: (post) => {
      const model = contentCardModelOf(post, { preferredLanguages: currentReaderLanguages(), now: new Date(), linkType: null, language });
      return { title: model.author.name, description: model.text?.full ?? null, imageUrl: model.media?.src ?? null };
    },
    pixels: async (url, postId) => {
      const blob = await fetchCardMediaBlob(url, `link-${postId}`);
      if (blob === null) return null;
      const bitmap = decode === undefined ? null : await decode(blob).catch(() => null);
      if (bitmap !== null) return { source: bitmap, dispose: () => ('close' in bitmap && typeof bitmap.close === 'function' ? bitmap.close() : undefined) };
      const address = URL.createObjectURL(blob);
      const source = await media.imageFromUrl(address, document, IMAGE_TIMEOUT_MS);
      if (source === null) URL.revokeObjectURL(address);
      return source === null ? null : { source, dispose: () => URL.revokeObjectURL(address) };
    },
  };
}

const IMAGE_TIMEOUT_MS = 8000;

/** `null` : rien à montrer de plus que l'adresse. Un site externe ne réveille aucun module de lecture. */
export const loadImagerLinkPreview = async (url: string): Promise<ImagerLinkPreview | null> => (contentLinkTarget(url) === null ? null : linkPreviewOf(url, await browserDeps()));
