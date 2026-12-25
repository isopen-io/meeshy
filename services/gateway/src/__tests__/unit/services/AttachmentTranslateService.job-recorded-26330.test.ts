/** #26330 — une tâche vocale s'inscrit avant de partir : aucune fin de tâche ne reste sans pièce. */
import { describe, expect, it, jest } from '@jest/globals';

const order: string[] = [];
const translateAsync = jest.fn<(userId: string, options: { jobId: string }) => Promise<{ jobId: string; status: string }>>();
jest.mock('../../../services/AudioTranslateService', () => ({
  ...(jest.requireActual('../../../services/AudioTranslateService') as object),
  AudioTranslateService: jest.fn(() => ({ translateAsync })),
}));
jest.mock('../../../services/attachments/atRest/atRestFiles', () => ({ readStoredFileBytes: jest.fn(async () => Buffer.from('son')) }));
jest.mock('../../../services/attachments/attachmentUseAdmission', () => ({ callerMayUseAttachment: jest.fn(async () => true) }));

import { AttachmentTranslateService } from '../../../services/AttachmentTranslateService';

const run = async (answer: (jobId: string) => Promise<{ jobId: string; status: string }>) => {
  order.length = 0;
  const piece = {
    id: 'att', messageId: 'msg', mimeType: 'audio/mp4', filePath: 'a.m4a', translations: null, transcription: null,
    isForwarded: false, forwardedFromAttachmentId: null, duration: 1, message: { id: 'msg', conversationId: 'conv', senderId: 'p' },
  };
  const prisma = {
    messageAttachment: { findUnique: jest.fn(async () => piece) },
    participant: { findUnique: jest.fn(async () => ({ userId: 'author' })), findFirst: jest.fn(async () => ({ id: 'p' })) },
    userVoiceModel: { findUnique: jest.fn(async () => null) },
    user: { findUnique: jest.fn(async () => null) },
  };
  const saveJobMapping = jest.fn(async (jobId: string, metadata: { attachmentId?: string }) => { order.push(`inscrit ${jobId} ${metadata.attachmentId}`); });
  translateAsync.mockImplementation(async (_user, { jobId }) => { order.push(`envoyé ${jobId}`); return answer(jobId); });
  const service = new AttachmentTranslateService(prisma as never, {} as never, { saveJobMapping } as never);
  const result = await service.translate('reader', 'att', { targetLanguages: ['en'], async: true });
  return { result, jobId: translateAsync.mock.calls.at(-1)![1].jobId };
};

describe('the voice job is recorded before it leaves (#26330)', () => {
  it('records the piece under the job id it then sends', async () => {
    const { result, jobId } = await run(async (id) => ({ jobId: id, status: 'pending' }));

    expect(result.success).toBe(true);
    expect(order).toEqual([`inscrit ${jobId} att`, `envoyé ${jobId}`]);
  });

  it('names the piece its translated text completes before the voice', async () => {
    await run(async (id) => ({ jobId: id, status: 'pending' }));

    expect(translateAsync).toHaveBeenLastCalledWith('reader', expect.objectContaining({ announcesTo: { messageId: 'msg', attachmentId: 'att' } }));
  });

  it('also records the id an older translator chooses by itself', async () => {
    const { jobId } = await run(async () => ({ jobId: 'mshy_old', status: 'pending' }));

    expect(order).toEqual([`inscrit ${jobId} att`, `envoyé ${jobId}`, 'inscrit mshy_old att']);
  });
});
