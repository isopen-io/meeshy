import * as meEndpoints from '@meeshy/shared/api/endpoints/me';

import type { SavableMedia } from '@/lib/media/save-piece';

import type { HttpTransport } from './http';
import { ApiError } from './client';
import { attachmentSrc } from './media-url';
import { mediaLibraryAvailability } from './media-library-availability';

export type SceneKind = 'story' | 'reel' | 'post';

/** Un média d'une de MES publications : ce qu'il faut pour le montrer, le joindre et le garder. */
export type SceneMedia = SavableMedia & {
  readonly thumbnailUrl: string | null;
  readonly durationMs?: number;
  readonly postedAt: number;
  readonly postId: string;
  /** Sa place parmi les médias de sa publication, et leur nombre. */
  readonly mediaIndex: number;
  readonly mediaCount: number;
  /** Une story d'un autre, recopiée sous mon nom : elle ne se garde pas dans mon Kernel. */
  /** Vrai aussi quand l'origine ne dit pas le contraire : dans le doute, rien ne se garde. */
  readonly isCopy: boolean;
};

export type SceneMediaPage = { readonly items: readonly SceneMedia[]; readonly nextCursor: string | null };

type Deps = { readonly transport: Pick<HttpTransport, 'request'> };

const PAGE = 30;

const record = (value: unknown): Readonly<Record<string, unknown>> => (typeof value === 'object' && value !== null ? (value as Readonly<Record<string, unknown>>) : {});

function sceneMediaOf(raw: unknown): SceneMedia | null {
  const { id, mimeType, fileUrl, thumbnailUrl, duration, fileSize, originalName, origin } = record(raw);
  const { postId, mediaIndex, mediaCount, createdAt, copiesEphemeralSource } = record(origin);
  const postedAt = typeof createdAt === 'string' ? Date.parse(createdAt) : Number.NaN;
  if (typeof id !== 'string' || typeof mimeType !== 'string' || typeof fileUrl !== 'string' || fileUrl === '' || Number.isNaN(postedAt)) return null;
  return {
    id,
    mimeType,
    fileUrl,
    thumbnailUrl: typeof thumbnailUrl === 'string' && thumbnailUrl !== '' ? thumbnailUrl : null,
    ...(typeof duration === 'number' ? { durationMs: duration } : {}),
    ...(typeof fileSize === 'number' ? { fileSize } : {}),
    originalName: typeof originalName === 'string' ? originalName : '',
    postedAt,
    postId: typeof postId === 'string' ? postId : id,
    mediaIndex: typeof mediaIndex === 'number' ? mediaIndex : 0,
    mediaCount: typeof mediaCount === 'number' ? mediaCount : 1,
    isCopy: copiesEphemeralSource !== false,
  };
}

/** L'image qui montre un média sans le lire : sa vignette, sinon l'image elle-même. */
export const pictureOf = ({ thumbnailUrl, mimeType, fileUrl }: SavableMedia): string | null => {
  const source = thumbnailUrl ?? (mimeType.startsWith('image/') ? fileUrl : null);
  return source === null ? null : attachmentSrc(source);
};

/**
 * CE QU'UN APPUI LONG GARDE DANS LE KERNEL (#22451, #24422) : la publication entière si tous ses médias sont lus, sinon le seul
 * média touché ; rien pour la story d'un autre recopiée sous mon nom, dont une seule marque ferme toute la publication.
 */
export function keepableOf(media: SceneMedia, loaded: readonly SceneMedia[]): { readonly medias: readonly SceneMedia[]; readonly shown: number } | null {
  const publication = loaded.filter(({ postId }) => postId === media.postId).toSorted((a, b) => a.mediaIndex - b.mediaIndex);
  if (media.isCopy || publication.some(({ isCopy }) => isCopy)) return null;
  const medias = publication.length === media.mediaCount ? publication : [media];
  return { medias, shown: medias.findIndex(({ id }) => id === media.id) };
}

export async function fetchMediaLibrary({ transport }: Deps, { kind, cursor, signal }: { readonly kind: SceneKind; readonly cursor: string | null; readonly signal?: AbortSignal }): Promise<SceneMediaPage> {
  const query = new URLSearchParams({ kind, limit: String(PAGE), ...(cursor === null ? {} : { cursor }) });
  const answer = await transport.request<unknown>({ method: 'GET', path: `${meEndpoints.mediaLibrary}?${query}`, ...(signal === undefined ? {} : { signal }) });
  if (!answer.ok && answer.status === 404) {
    mediaLibraryAvailability.learnAbsent();
    return { items: [], nextCursor: null };
  }
  if (!answer.ok) throw new ApiError(answer);
  const rows = Array.isArray(answer.data) ? answer.data : [];
  const { nextCursor } = record(answer.pagination);
  return { items: rows.map(sceneMediaOf).filter((media) => media !== null), nextCursor: typeof nextCursor === 'string' ? nextCursor : null };
}

/** Les genres qui ont encore une suite, chacun avec son curseur ; `null` : sa première page. */
export type SceneCursors = Readonly<Partial<Record<SceneKind, string | null>>>;
export type ScenesPage = { readonly items: readonly SceneMedia[]; readonly next: SceneCursors };

/** Un genre en panne ne retire pas les autres et se redemande avec la suite ; tous en panne, la panne se dit. */
async function fetchScenes(deps: Deps, cursors: SceneCursors, signal?: AbortSignal): Promise<ScenesPage> {
  const asked = Object.entries(cursors) as readonly (readonly [SceneKind, string | null])[];
  const answers = await Promise.allSettled(asked.map(([kind, cursor]) => fetchMediaLibrary(deps, { kind, cursor, ...(signal === undefined ? {} : { signal }) })));
  const failure = answers.every(({ status }) => status === 'rejected') ? answers[0] : undefined;
  if (failure?.status === 'rejected') throw failure.reason;
  return {
    items: answers.flatMap((answer) => (answer.status === 'fulfilled' ? answer.value.items : [])).toSorted((a, b) => b.postedAt - a.postedAt),
    next: Object.fromEntries(
      asked.flatMap(([kind, cursor], index) => {
        const answer = answers[index];
        if (answer?.status !== 'fulfilled') return [[kind, cursor]];
        return answer.value.nextCursor === null ? [] : [[kind, answer.value.nextCursor]];
      }),
    ),
  };
}

/** « Mes Scènes » du panneau d'ajout, d'un genre ou de tous : la même page revient aussitôt quand on rouvre le panneau. */
export const mediaLibraryQueryOptions = (deps: Deps, kinds: readonly SceneKind[]) => ({
  queryKey: ['me', 'scenes', kinds.join()] as const,
  queryFn: ({ pageParam, signal }: { readonly pageParam: SceneCursors; readonly signal?: AbortSignal }): Promise<ScenesPage> => fetchScenes(deps, pageParam, signal),
  initialPageParam: Object.fromEntries(kinds.map((kind) => [kind, null])) as SceneCursors,
  getNextPageParam: ({ next }: ScenesPage): SceneCursors | undefined => (Object.keys(next).length === 0 ? undefined : next),
});
