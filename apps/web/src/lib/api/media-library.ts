import * as meEndpoints from '@meeshy/shared/api/endpoints/me';

import type { SavableMedia } from '@/lib/media/save-piece';

import type { HttpTransport } from './http';
import { mediaLibraryAvailability } from './media-library-availability';

export type SceneKind = 'story' | 'reel' | 'post';

/** Un média d'une de MES publications : ce qu'il faut pour le montrer, le joindre et le garder. */
export type SceneMedia = SavableMedia & {
  readonly thumbnailUrl: string | null;
  readonly durationMs?: number;
  readonly postedAt: number;
  /** Une story d'un autre, recopiée sous mon nom : elle ne se garde pas dans mon Kernel. */
  readonly isCopy: boolean;
};

export type SceneMediaPage = { readonly items: readonly SceneMedia[]; readonly nextCursor: string | null };

type Deps = { readonly transport: Pick<HttpTransport, 'request'> };

const PAGE = 30;

const record = (value: unknown): Readonly<Record<string, unknown>> => (typeof value === 'object' && value !== null ? (value as Readonly<Record<string, unknown>>) : {});

function sceneMediaOf(raw: unknown): SceneMedia | null {
  const { id, mimeType, fileUrl, thumbnailUrl, duration, fileSize, originalName, origin } = record(raw);
  const { createdAt, copiesEphemeralSource } = record(origin);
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
    isCopy: copiesEphemeralSource === true,
  };
}

export async function fetchMediaLibrary({ transport }: Deps, { kind, cursor, signal }: { readonly kind: SceneKind; readonly cursor: string | null; readonly signal?: AbortSignal }): Promise<SceneMediaPage> {
  const query = new URLSearchParams({ kind, limit: String(PAGE), ...(cursor === null ? {} : { cursor }) });
  const answer = await transport.request<unknown>({ method: 'GET', path: `${meEndpoints.mediaLibrary}?${query}`, ...(signal === undefined ? {} : { signal }) });
  if (!answer.ok && answer.status === 404) {
    mediaLibraryAvailability.learnAbsent();
    return { items: [], nextCursor: null };
  }
  if (!answer.ok) throw new Error(`media library: ${answer.status}`);
  const rows = Array.isArray(answer.data) ? answer.data : [];
  const { nextCursor } = record(answer.pagination);
  return { items: rows.map(sceneMediaOf).filter((media) => media !== null), nextCursor: typeof nextCursor === 'string' ? nextCursor : null };
}

/** « Mes Scènes » du panneau d'ajout, par genre : la même page revient aussitôt quand on rouvre le panneau. */
export const mediaLibraryQueryOptions = (deps: Deps, kind: SceneKind) => ({
  queryKey: ['me', 'media-library', kind] as const,
  queryFn: ({ pageParam, signal }: { readonly pageParam: string | null; readonly signal?: AbortSignal }): Promise<SceneMediaPage> => fetchMediaLibrary(deps, { kind, cursor: pageParam, ...(signal === undefined ? {} : { signal }) }),
  initialPageParam: null as string | null,
  getNextPageParam: ({ nextCursor }: SceneMediaPage): string | undefined => nextCursor ?? undefined,
});
