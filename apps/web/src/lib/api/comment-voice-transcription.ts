import * as postsEndpoints from '@meeshy/shared/api/endpoints/posts';

import type { ConversationsDeps } from './conversations';
import type { ApiResult } from './http';

/**
 * TRANSCRIRE LE VOCAL D'UN COMMENTAIRE (#24200) — la passerelle relance son
 * pipeline audio (`POST /posts/:postId/comments/:commentId/transcribe`) ; la
 * transcription et les pistes traduites arrivent par `comment:media-updated`,
 * que le temps réel greffe sur la pièce du fil. « terminé » dit que le vocal
 * était déjà traité : la pièce servie le porte, ou le portera à la prochaine
 * lecture du fil.
 */
export type CommentVoiceTranscriptionStatus = 'processing' | 'completed';

export async function requestCommentVoiceTranscription(
  params: ConversationsDeps & { readonly postId: string; readonly commentId: string },
): Promise<ApiResult<{ readonly status: CommentVoiceTranscriptionStatus }>> {
  if (__FIXTURES__ && params.source === 'fixtures') return { ok: true, data: { status: 'processing' } };
  const result = await params.transport.request<unknown>({
    method: 'POST',
    path: postsEndpoints.byPostIdCommentsByCommentIdTranscribe(params.postId, params.commentId),
    body: {},
  });
  if (!result.ok) return result;
  const status = typeof result.data === 'object' && result.data !== null && (result.data as { readonly status?: unknown }).status === 'completed' ? 'completed' : 'processing';
  return { ok: true, data: { status } };
}
