/**
 * Un vocal protégé demandé en traduction (#26312, #21818), par les VRAIES portes de
 * lecture et d'ouverture : aucune n'est remplacée ici, parce qu'elles se sont déjà
 * contredites (l'une refusait la vue unique ouverte, l'autre refusait la fermée).
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { matchesMongoWhere } from '../../../helpers/mongo-where';
import { loadRequestedContent } from '../../../../services/translation-requests/requestedContent';

jest.mock('../../../../services/ConsentValidationService', () => ({
  ConsentValidationService: class {
    getConsentStatus = async () => ({ canTranscribeAudio: true, canTranslateAudio: true });
  },
}));

const NOW = new Date('2026-12-24T18:00:00Z');
const minutes = (count: number) => new Date(NOW.getTime() + count * 60_000);
const READER = '507f1f77bcf86cd799439001';
const PIECE = '507f1f77bcf86cd799439011';
const MESSAGE = '507f1f77bcf86cd799439012';
const PLAIN = { isViewOnce: false, isBlurred: false, effectFlags: 0, isEncrypted: false, encryptionMode: null };
const ALIVE = { isActive: true, bannedAt: null, leftAt: null, deletedForMe: null, shareLinkId: null, anonymousSession: null, joinedAt: minutes(-600) };

type Row = Record<string, unknown>;
type World = { readonly message?: Row; readonly viewedOnceAt?: Date; readonly listenedAt?: Date; readonly member?: Row; readonly isHiddenForMe?: true };

const ask = ({ message: over, viewedOnceAt, listenedAt, member, isHiddenForMe }: World) => {
  const message = {
    ...PLAIN, id: MESSAGE, conversationId: 'c', senderId: 'p-author', createdAt: minutes(-60), editedAt: null, deletedAt: null,
    expiresAt: null, ephemeralDuration: null, replyToId: null, viewOnceBurnedAt: null, conversation: { encryptionMode: null }, ...over,
  };
  const table = (rows: readonly Row[]) => ({
    findMany: async ({ where }: { where?: Row } = {}) => rows.filter((row) => matchesMongoWhere(row, where ?? {})),
    findFirst: async ({ where }: { where?: Row } = {}) => rows.find((row) => matchesMongoWhere(row, where ?? {})) ?? null,
    findUnique: async () => rows[0] ?? null,
  });
  const prisma = {
    message: table([message]),
    messageAttachment: table([{ ...PLAIN, id: PIECE, messageId: MESSAGE, mimeType: 'audio/mp4', transcription: null, translations: null, message }]),
    participant: table([{ ...ALIVE, id: 'p-reader', userId: READER, conversationId: 'c', ...member }]),
    messageStatusEntry: table(viewedOnceAt ? [{ messageId: MESSAGE, participantId: 'p-reader', viewedOnceAt, ephemeralExpiresAt: null }] : []),
    attachmentStatusEntry: table(listenedAt ? [{ attachmentId: PIECE, participantId: 'p-reader', listenedAt }] : []),
    conversationShareLink: table([]),
    conversation: table([{ id: 'c' }]),
    userConversationPreferences: table([]),
    userMessageDeletion: { findMany: async () => (isHiddenForMe ? [{ messageId: MESSAGE }] : []) },
  } as unknown as PrismaClient;
  return loadRequestedContent(prisma, { requesterId: READER, target: { kind: 'attachment', id: PIECE }, targetLanguage: 'en', now: NOW });
};

describe('par les vraies portes', () => {
  it.each<[string, World]>([
    ['ordinaire', {}],
    ['à vue unique, ouvert à l’instant', { message: { isViewOnce: true }, viewedOnceAt: minutes(-1) }],
    ['flouté et écouté', { message: { isBlurred: true }, listenedAt: minutes(-1) }],
    ['éphémère et écouté', { message: { expiresAt: minutes(5) }, listenedAt: minutes(-1) }],
  ])('un vocal %s se demande', async (_name, world) => {
    expect(await ask(world)).toMatchObject({ found: true });
  });

  it.each<[string, World, string]>([
    ['à vue unique jamais ouvert', { message: { isViewOnce: true } }, 'protected'],
    ['à vue unique refermé', { message: { isViewOnce: true }, viewedOnceAt: minutes(-10) }, 'protected'],
    ['à vue unique brûlé juste après son ouverture', { message: { isViewOnce: true, viewOnceBurnedAt: minutes(-1) }, viewedOnceAt: minutes(-1) }, 'gone'],
    ['à vue unique brûlé, même pour son auteur', { message: { isViewOnce: true, viewOnceBurnedAt: minutes(-1), senderId: 'p-reader' } }, 'gone'],
    ['flouté jamais écouté', { message: { isBlurred: true } }, 'protected'],
    ['supprimé', { message: { deletedAt: minutes(-1) } }, 'gone'],
    ['à vue unique ouvert, puis retiré de sa vue', { message: { isViewOnce: true }, viewedOnceAt: minutes(-1), isHiddenForMe: true }, 'gone'],
    ['d’une conversation quittée', { member: { isActive: false } }, 'gone'],
  ])('un vocal %s ne se demande pas', async (_name, world, refusal) => {
    expect(await ask(world)).toEqual({ found: false, refusal });
  });
});
