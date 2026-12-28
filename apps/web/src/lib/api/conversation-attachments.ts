import * as attachmentsEndpoints from '@meeshy/shared/api/endpoints/attachments';

import type { SavableMedia } from '@/lib/media/save-piece';

import { ApiError } from './client';
import type { HttpTransport } from './http';

export type AttachmentFamily = 'media' | 'audio' | 'document';

/** Un média d'une de mes conversations. La passerelle ne sert jamais ce qui est protégé, éphémère ou chiffré. */
export type ConversationMedia = SavableMedia & {
  readonly thumbnailUrl: string | null;
  readonly postedAt: number;
  readonly senderName: string | null;
  readonly conversationTitle: string | null;
};

export type ConversationMediaPage = { readonly items: readonly ConversationMedia[]; readonly nextCursor: string | null };

type Deps = { readonly transport: Pick<HttpTransport, 'request'> };
type Search = { readonly family: AttachmentFamily | null; readonly term: string };

const PAGE = 30;

const record = (value: unknown): Readonly<Record<string, unknown>> => (typeof value === 'object' && value !== null ? (value as Readonly<Record<string, unknown>>) : {});
const said = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

export const familyOf = (mimeType: string): AttachmentFamily => (/^(image|video)\//.test(mimeType) ? 'media' : mimeType.startsWith('audio/') ? 'audio' : 'document');

function conversationMediaOf(raw: unknown): ConversationMedia | null {
  const { id, mimeType, thumbnailUrl, fileSize, originalName, createdAt, senderName, conversationTitle } = record(raw);
  const postedAt = typeof createdAt === 'string' ? Date.parse(createdAt) : Number.NaN;
  if (typeof id !== 'string' || typeof mimeType !== 'string' || Number.isNaN(postedAt)) return null;
  return {
    id,
    mimeType,
    fileUrl: attachmentsEndpoints.byAttachmentId(id),
    thumbnailUrl: said(thumbnailUrl),
    ...(typeof fileSize === 'number' ? { fileSize } : {}),
    originalName: said(originalName) ?? '',
    postedAt,
    senderName: said(senderName),
    conversationTitle: said(conversationTitle),
  };
}

async function fetchConversationAttachments({ transport }: Deps, { family, term, cursor, signal }: Search & { readonly cursor: string | null; readonly signal?: AbortSignal }): Promise<ConversationMediaPage> {
  const query = new URLSearchParams({ limit: String(PAGE), ...(family === null ? {} : { family }), ...(term === '' ? {} : { q: term }), ...(cursor === null ? {} : { cursor }) });
  const answer = await transport.request<unknown>({ method: 'GET', path: `${attachmentsEndpoints.search}?${query}`, ...(signal === undefined ? {} : { signal }) });
  if (!answer.ok) throw new ApiError(answer);
  const { attachments } = record(answer.data);
  const rows = Array.isArray(attachments) ? attachments.map(conversationMediaOf).filter((media) => media !== null) : [];
  return { items: rows.filter(({ mimeType }) => family === null || familyOf(mimeType) === family), nextCursor: said(record(answer.pagination).nextCursor) };
}

/** Les médias de toutes mes conversations : par famille, par nom, ou les deux. Sans l'un ni l'autre, rien ne se demande. */
export const conversationAttachmentsQueryOptions = (deps: Deps, search: Search) => ({
  queryKey: ['me', 'conversation-attachments', search.family, search.term] as const,
  queryFn: ({ pageParam, signal }: { readonly pageParam: string | null; readonly signal?: AbortSignal }): Promise<ConversationMediaPage> => fetchConversationAttachments(deps, { ...search, cursor: pageParam, ...(signal === undefined ? {} : { signal }) }),
  initialPageParam: null as string | null,
  getNextPageParam: ({ nextCursor }: ConversationMediaPage): string | undefined => nextCursor ?? undefined,
  enabled: search.family !== null || search.term !== '',
});
