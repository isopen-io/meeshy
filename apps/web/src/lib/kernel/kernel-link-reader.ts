import { currentCredential } from '@/lib/api/client';
import { loadCommunity } from '@/lib/api/communities';
import { apiDeps } from '@/lib/api/deps';
import type { FeedPost } from '@/lib/api/feed-pages';
import type { ApiFailure, ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { loadPost, type PublicationDeps } from '@/lib/api/publication-detail';
import { sessionStore } from '@/lib/api/session';
import { contentCardModelOf } from '@/lib/feed/content-card';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { fetchPiece, type SavableMedia } from '@/lib/media/save-piece';

import type { KernelLinkTarget } from './kernel-kept';
import { shownType } from './kernel-library';
import { endOf, refusedState, type KernelLinkCard } from './kernel-live-links';

export type KernelLinkReader = {
  readonly card: (link: KernelLinkTarget, how: { readonly languages: readonly string[]; readonly signal: AbortSignal }) => Promise<KernelLinkCard>;
  readonly picture: (media: SavableMedia, signal: AbortSignal) => Promise<Blob | null>;
};

/** Ce que le navigateur, puis le service worker, ne gardent pas : ce qu'on lit depuis le Kernel ne se dépose pas sur le disque. */
function unstored(transport: HttpTransport): HttpTransport {
  const request = <T>(asked: HttpRequest): Promise<ApiResult<T>> => transport.request<T>({ ...asked, cache: 'no-store' });
  return Object.assign((asked: HttpRequest) => request(asked), { request }) as HttpTransport;
}

const refused = (failure: ApiFailure): KernelLinkCard => ({ state: refusedState(failure) }) as KernelLinkCard;
const oneLine = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
const pictureOf = (id: string, fileUrl: string | null | undefined): SavableMedia | null => (fileUrl == null || fileUrl === '' ? null : { id, fileUrl, mimeType: '', originalName: '' });

/** Une image de carte plus lourde ne se tient pas en mémoire (`KernelLivePostReader.imageCeiling` d'iOS). */
const PICTURE_CEILING = 32 << 20;

/** Le type vient du serveur : ce qui n'est pas une image ne se montre pas. */
const shownPicture = (blob: Blob): Blob | null => {
  const type = shownType(blob.type);
  return type.startsWith('image/') && blob.size <= PICTURE_CEILING ? blob.slice(0, blob.size, type) : null;
};

type Served = FeedPost & { readonly referenceAccess?: string | null };

type ReaderDeps = PublicationDeps & { readonly viewerId: () => string | null; readonly now?: () => number; readonly fetchImpl?: typeof fetch };

export function createKernelLinkReader({ source, transport, viewerId, now = Date.now, fetchImpl = (input, init) => fetch(input, init) }: ReaderDeps): KernelLinkReader {
  const deps = { source, transport: unstored(transport) };

  const postCard = (answer: ApiResult<Served>, languages: readonly string[]): KernelLinkCard => {
    if (!answer.ok) return refused(answer);
    if (typeof answer.data?.id !== 'string') return { state: 'unreachable' };
    const { expiresAt, referenceAccess, author } = answer.data;
    const ends = endOf({ expiresAt, referenceAccess, isMine: author?.id !== undefined && author.id === viewerId() });
    if (ends !== null && now() >= ends.atMs) return { state: ends.then };
    const model = contentCardModelOf(answer.data, { preferredLanguages: languages, now: new Date(now()), linkType: null, language: currentInterfaceLanguage() });
    return { state: 'shown', title: oneLine(model.author.name), excerpt: oneLine([model.moodEmoji, model.text?.full].filter(Boolean).join(' ')), picture: model.media === undefined ? null : pictureOf(model.media.id, model.media.src), ends };
  };

  return {
    card: async (link, { languages, signal }) => {
      if (link.kind === 'post') return postCard(await loadPost({ ...deps, postId: link.id, signal }), languages);
      const answer = await loadCommunity({ ...deps, communityId: link.id, signal });
      if (!answer.ok) return refused(answer);
      const { id, name, description, avatar, banner } = answer.data;
      return { state: 'shown', title: oneLine(name), excerpt: oneLine(description), picture: pictureOf(id, avatar ?? banner), ends: null };
    },
    picture: async (media, signal) => {
      const read = await fetchPiece(media, { signal, cache: 'no-store', deps: { fetchImpl, credential: currentCredential } });
      return read.status === 'ready' ? shownPicture(read.blob) : null;
    },
  };
}

export const kernelLinkReader = createKernelLinkReader({
  ...apiDeps,
  viewerId: () => {
    const { session } = sessionStore.getState();
    return session.status === 'authenticated' ? session.user.id : null;
  },
});
