import * as conversationsEndpoints from '@meeshy/shared/api/endpoints/conversations';

import { unwrap } from './client';
import type { ConversationsDeps } from './conversations';
import type { ApiResult } from './http';
import { readMessagePage } from './message-identity-refs';
import type { Message } from './types';

export const PINNED_MESSAGES_LIMIT = 50;
export const PINNED_MESSAGES_STALE_TIME = 60_000;

export const pinnedMessagesQueryKey = (conversationId: string) => ['conversation-pinned-messages', conversationId] as const;

export function pinnedMessagesPath(conversationId: string): string {
  const query = new URLSearchParams({ view: 'pinned', limit: String(PINNED_MESSAGES_LIMIT), total: 'false' });
  return `${conversationsEndpoints.byIdMessages(conversationId)}?${query.toString()}`;
}

export async function loadPinnedMessages(
  params: ConversationsDeps & { readonly conversationId: string; readonly signal?: AbortSignal },
): Promise<ApiResult<readonly Message[]>> {
  if (__FIXTURES__ && params.source === 'fixtures') {
    const { messagesOf } = await import('./fixtures');
    return { ok: true, data: messagesOf(params.conversationId).filter((message) => message.pinnedAt != null) };
  }
  const result = await readMessagePage(params, (headers) =>
    params.transport.request<readonly Message[]>({
      method: 'GET',
      path: pinnedMessagesPath(params.conversationId),
      headers,
      ...(params.signal === undefined ? {} : { signal: params.signal }),
    }),
  );
  if (!result.ok) return result;
  return { ok: true, data: Array.isArray(result.data) ? result.data : [] };
}

export function pinnedMessagesQueryOptions(deps: ConversationsDeps, conversationId: string) {
  return {
    queryKey: pinnedMessagesQueryKey(conversationId),
    staleTime: PINNED_MESSAGES_STALE_TIME,
    queryFn: async ({ signal }: { readonly signal?: AbortSignal }) =>
      unwrap(await loadPinnedMessages({ ...deps, conversationId, ...(signal === undefined ? {} : { signal }) })),
  };
}
