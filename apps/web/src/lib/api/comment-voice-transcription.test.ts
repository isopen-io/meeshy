import { describe, expect, test } from 'bun:test';

import { requestCommentVoiceTranscription } from './comment-voice-transcription';
import type { ApiResult, HttpRequest, HttpTransport } from './http';

/**
 * #24200 — le vocal d'un commentaire se fait transcrire À LA DEMANDE, par la
 * route que la passerelle ouvre pour lui :
 * `POST /posts/:postId/comments/:commentId/transcribe`.
 */
const recording = (answer: ApiResult<unknown>) => {
  const calls: HttpRequest[] = [];
  const transport = {
    request: async (request: HttpRequest) => {
      calls.push(request);
      return answer;
    },
  } as unknown as HttpTransport;
  return { calls, deps: { source: 'gateway' as const, transport } };
};

describe('requestCommentVoiceTranscription (#24200)', () => {
  test('POST /posts/:postId/comments/:commentId/transcribe ; le travail mis en file rend « en cours »', async () => {
    const { calls, deps } = recording({ ok: true, data: { status: 'processing', mediaId: 'm-1' } });

    const result = await requestCommentVoiceTranscription({ ...deps, postId: 'p-1', commentId: 'c-1' });

    expect(calls).toEqual([{ method: 'POST', path: '/api/v1/posts/p-1/comments/c-1/transcribe', body: {} }]);
    expect(result).toEqual({ ok: true, data: { status: 'processing' } });
  });

  test('un vocal déjà traité rend « terminé »', async () => {
    const { deps } = recording({ ok: true, data: { status: 'completed', mediaId: 'm-1' } });

    const result = await requestCommentVoiceTranscription({ ...deps, postId: 'p-1', commentId: 'c-1' });

    expect(result).toEqual({ ok: true, data: { status: 'completed' } });
  });

  test('un refus de la passerelle remonte tel quel', async () => {
    const { deps } = recording({ ok: false, status: 404, error: 'COMMENT_VOICE_NOT_FOUND' });

    const result = await requestCommentVoiceTranscription({ ...deps, postId: 'p-1', commentId: 'c-1' });

    expect(result.ok).toBe(false);
  });
});
