/** Un audio trop lourd pour le traducteur se refuse avant d'être lu : ses octets n'entrent jamais en mémoire. */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockTranslateSync = jest.fn(async (..._args: unknown[]) => ({ translationId: 't', translations: [] }));
jest.mock('../../../services/AudioTranslateService', () => ({
  ...(jest.requireActual('../../../services/AudioTranslateService') as object),
  AudioTranslateService: jest.fn(() => ({ translateSync: (...args: unknown[]) => mockTranslateSync(...args) })),
}));
const mockRead = jest.fn(async (..._args: unknown[]) => Buffer.from('son'));
jest.mock('../../../services/attachments/atRest/atRestFiles', () => ({
  ...(jest.requireActual('../../../services/attachments/atRest/atRestFiles') as object),
  readStoredFileBytes: (...args: unknown[]) => mockRead(...args),
}));
jest.mock('../../../services/attachments/attachmentUseAdmission', () => ({
  ...(jest.requireActual('../../../services/attachments/attachmentUseAdmission') as object),
  callerMayUseAttachment: async () => true,
}));

import { AttachmentTranslateService } from '../../../services/AttachmentTranslateService';

const TEN_MIB = 10 * 1024 * 1024;
const FRENCH_TRACK = { type: 'audio', transcription: 'bonjour', url: '/api/v1/attachments/file/translated/fr.mp3', durationMs: 900, format: 'mp3', cloned: false, quality: 1, createdAt: '2026-01-01T00:00:00.000Z' };

/** La ligne telle que la rend une projection : une colonne non demandée est absente. */
const translate = async (fileSize: number, targetLanguages: string[] = ['en']) => {
  const row: Record<string, unknown> = {
    id: 'att', messageId: 'msg', mimeType: 'audio/mp4', filePath: 'a.m4a', fileSize, uploadedBy: 'author', isViewOnce: false,
    transcription: null, translations: { fr: FRENCH_TRACK }, isForwarded: false, forwardedFromAttachmentId: null, duration: 1,
    message: { id: 'msg', conversationId: 'conv', senderId: 'p' },
  };
  const project = async ({ select }: { select?: Record<string, unknown> }) =>
    select ? Object.fromEntries(Object.keys(select).map((column) => [column, row[column]])) : row;
  const prisma = {
    messageAttachment: { findUnique: project },
    participant: { findUnique: async () => ({ userId: 'author' }), findFirst: async () => ({ id: 'p' }) },
    userVoiceModel: { findUnique: async () => null },
    user: { findUnique: async () => null },
  };
  return new AttachmentTranslateService(prisma as never, {} as never).translate('reader', 'att', { targetLanguages });
};

beforeEach(() => {
  mockRead.mockClear();
  mockTranslateSync.mockClear();
});

describe('un audio à traduire', () => {
  it('au-delà du plafond : refusé, sans lire le fichier ni solliciter le traducteur', async () => {
    expect(await translate(TEN_MIB + 1)).toMatchObject({ success: false, errorCode: 'AUDIO_TOO_LARGE' });
    expect(mockRead).not.toHaveBeenCalled();
    expect(mockTranslateSync).not.toHaveBeenCalled();
  });

  it('au plafond : il part, comme avant', async () => {
    expect(await translate(TEN_MIB)).toMatchObject({ success: true });
    expect(mockTranslateSync).toHaveBeenCalledTimes(1);
  });

  it('trop lourd mais déjà traduit : la piste rangée se sert', async () => {
    expect(await translate(TEN_MIB + 1, ['fr'])).toMatchObject({ success: true });
    expect(mockRead).not.toHaveBeenCalled();
  });
});
