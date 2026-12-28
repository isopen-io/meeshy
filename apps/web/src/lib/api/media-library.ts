import * as meEndpoints from '@meeshy/shared/api/endpoints/me';

import { postLinkOf, type KernelLinkTarget } from '@/lib/kernel/kernel-kept';
import type { SavableMedia } from '@/lib/media/save-piece';

import type { HttpTransport } from './http';
import { ApiError } from './client';
import { attachmentSrc } from './media-url';
import { mediaLibraryAvailability } from './media-library-availability';
import { HORS_DISQUE_PREFIXE } from './souverain';

export type SceneKind = 'story' | 'reel' | 'post';

/** Un média d'une de MES publications : ce qu'il faut pour le montrer, le joindre et le garder. */
export type SceneMedia = SavableMedia & {
  readonly thumbnailUrl: string | null;
  readonly durationMs?: number;
  readonly postedAt: number;
  readonly postId: string;
  /** Le genre servi de sa publication (`POST`, `REEL`, `STORY`…), et son texte. */
  readonly postType: string;
  readonly excerpt: string;
  /** Sa place dans sa publication, si la passerelle la dit. */
  readonly mediaIndex?: number;
  readonly mediaCount?: number;
  /** Une story d'un autre, recopiée sous mon nom, ou dont l'origine ne le dit pas : dans le doute, rien ne se garde. */
  readonly isCopy: boolean;
};

export type SceneMediaPage = { readonly items: readonly SceneMedia[]; readonly nextCursor: string | null };

type Deps = { readonly transport: Pick<HttpTransport, 'request'> };

const PAGE = 30;

const record = (value: unknown): Readonly<Record<string, unknown>> => (typeof value === 'object' && value !== null ? (value as Readonly<Record<string, unknown>>) : {});

function sceneMediaOf(raw: unknown): SceneMedia | null {
  const { id, mimeType, fileUrl, thumbnailUrl, duration, fileSize, originalName, origin } = record(raw);
  const { postId, type, excerpt, createdAt, mediaIndex, mediaCount, copiesEphemeralSource } = record(origin);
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
    postId: typeof postId === 'string' ? postId : '',
    postType: typeof type === 'string' ? type : '',
    ...(typeof mediaIndex === 'number' ? { mediaIndex } : {}),
    ...(typeof mediaCount === 'number' ? { mediaCount } : {}),
    excerpt: typeof excerpt === 'string' ? excerpt.trim() : '',
    isCopy: copiesEphemeralSource !== false,
  };
}

/** L'image qui montre un média sans le lire : sa vignette, sinon l'image elle-même. */
export const pictureOf = ({ thumbnailUrl, mimeType, fileUrl }: SavableMedia): string | null => {
  const source = thumbnailUrl ?? (mimeType.startsWith('image/') ? fileUrl : null);
  return source === null ? null : attachmentSrc(source);
};

/** CE QU'UN APPUI LONG GARDE DANS LE KERNEL (#26059) : le lien de la publication, quel que soit le média touché ; rien si un seul de ses médias vient de la story d'un autre. */
export const keepableOf = ({ postId, postType, isCopy }: SceneMedia, loaded: readonly SceneMedia[]): KernelLinkTarget | null =>
  isCopy || loaded.some((media) => media.postId === postId && media.isCopy) ? null : postLinkOf({ id: postId, type: postType });

export async function fetchMediaLibrary({ transport }: Deps, { kind, cursor, term = '', signal }: { readonly kind: SceneKind; readonly cursor: string | null; readonly term?: string; readonly signal?: AbortSignal }): Promise<SceneMediaPage> {
  const query = new URLSearchParams({ kind, limit: String(PAGE), ...(cursor === null ? {} : { cursor }), ...(term === '' ? {} : { q: term }) });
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
export type ScenesPage = {
  readonly items: readonly SceneMedia[];
  readonly next: SceneCursors;
  /** La recherche à laquelle cette page répond ; absent, aucune. */
  readonly term?: string;
};

/** Un genre en panne ne retire pas les autres et se redemande avec la suite ; tous en panne, la panne se dit. */
async function fetchScenes(deps: Deps, cursors: SceneCursors, term: string, signal?: AbortSignal): Promise<ScenesPage> {
  const asked = Object.entries(cursors) as readonly (readonly [SceneKind, string | null])[];
  const answers = await Promise.allSettled(asked.map(([kind, cursor]) => fetchMediaLibrary(deps, { kind, cursor, term, ...(signal === undefined ? {} : { signal }) })));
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
    ...(term === '' ? {} : { term }),
  };
}

/**
 * Du plus récent au plus ancien, tous genres mêlés. Chaque genre se pagine à part : ce qui est plus vieux que le dernier
 * média lu d'un genre qui a une suite attend cette suite, qui s'intercalerait au-dessus. Un genre en panne (son curseur n'a
 * pas avancé) ne retient pas les autres.
 */
export function scenesInOrder(pages: readonly ScenesPage[]): readonly SceneMedia[] {
  const items = pages.flatMap((page) => page.items).toSorted((a, b) => b.postedAt - a.postedAt);
  const [asked, reached] = [pages.at(-2)?.next ?? {}, pages.at(-1)?.next ?? {}];
  const waiting = (Object.entries(reached) as readonly (readonly [SceneKind, string | null])[]).filter(([kind, cursor]) => cursor !== (asked[kind] ?? null));
  const horizon = Math.max(...waiting.map(([kind]) => items.findLast(({ postType }) => postType.toLowerCase() === kind)?.postedAt ?? Number.NEGATIVE_INFINITY), Number.NEGATIVE_INFINITY);
  return items.filter(({ postedAt }) => postedAt >= horizon);
}

/**
 * « Mes Scènes » du panneau d'ajout, d'un genre ou de tous : la même page revient aussitôt quand on rouvre le panneau.
 * Une recherche, elle, ne se range pas sur le disque.
 */
export const mediaLibraryQueryOptions = (deps: Deps, kinds: readonly SceneKind[], term = '') => ({
  queryKey: term === '' ? (['me', 'scenes', kinds.join()] as const) : ([HORS_DISQUE_PREFIXE, 'scenes', kinds.join(), term] as const),
  queryFn: ({ pageParam, signal }: { readonly pageParam: SceneCursors; readonly signal?: AbortSignal }): Promise<ScenesPage> => fetchScenes(deps, pageParam, term, signal),
  initialPageParam: Object.fromEntries(kinds.map((kind) => [kind, null])) as SceneCursors,
  getNextPageParam: ({ next }: ScenesPage): SceneCursors | undefined => (Object.keys(next).length === 0 ? undefined : next),
});
