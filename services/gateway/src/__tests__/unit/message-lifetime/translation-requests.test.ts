/**
 * #26334 — une demande de traduction (#26312) relit le message qu'elle vise : un
 * message échu n'en ressort pas, ni par la demande, ni par la liste des demandes.
 * La porte de lecture est la VRAIE : elle est doublée partout ailleurs.
 *
 * @jest-environment node
 */
import { loadRequestedContent } from '../../../services/translation-requests/requestedContent';
import { TranslationRequestService } from '../../../services/translation-requests/TranslationRequestService';

jest.mock('../../../services/attachments/attachmentSideContentAdmission', () => ({ attachmentSideContentIsProducible: async () => true }));
jest.mock('../../../services/ConsentValidationService', () => ({
  ConsentValidationService: class {
    async getConsentStatus() {
      return { canTranscribeAudio: true, canTranslateAudio: true, hasVoiceDataConsent: true };
    }
  },
}));

const READER = '507f1f77bcf86cd799439001';
const MESSAGE = '507f1f77bcf86cd799439011';
const PIECE = '507f1f77bcf86cd799439012';
const NOW = new Date('2026-12-24T10:00:00.000Z');
const LATER = new Date('2026-12-24T10:00:01.000Z');
const SECRET = 'le code du coffre est 4417';

const world = (lifetimeEndsAt: Date | null) => {
  const message = {
    id: MESSAGE, conversationId: 'c1', senderId: 'p-author', createdAt: new Date(1), deletedAt: null, editedAt: null, lifetimeEndsAt,
    replyToId: null, content: SECRET, originalLanguage: 'fr', translations: { en: { text: 'the safe code is 4417' } },
    isEncrypted: false, encryptionMode: null, encryptedContent: null, encryptionMetadata: null, conversation: { encryptionMode: null },
    isViewOnce: false, viewOnceBurnedAt: null, isBlurred: false, effectFlags: 0, expiresAt: null, ephemeralDuration: null,
  };
  const participation = { id: 'p1', userId: READER, role: 'member', joinedAt: new Date(0), shareLinkId: null, historyVisibleFrom: null, permissions: null, anonymousSession: null };
  const rows = [{
    id: 'row-1', requesterId: READER, key: 'k', targetKind: 'message', targetId: MESSAGE, targetPart: null, sourceLanguage: 'fr', targetLanguage: 'en',
    contentVersion: 'original', engine: 'meeshy', stages: [{ kind: 'text', state: 'running' }], state: 'running', failure: null, requestedAt: new Date(1), updatedAt: new Date(1),
  }];
  return {
    message: { findUnique: async () => message },
    messageAttachment: {
      findUnique: async () => ({
        messageId: MESSAGE, mimeType: 'audio/mp4', forwardedFromAttachmentId: null, message,
        transcription: { text: SECRET, language: 'fr' }, translations: { en: { transcription: 'the safe code is 4417', url: 'https://x/en.mp3' } },
      }),
    },
    participant: { findFirst: async () => participation, findUnique: async () => participation },
    conversationShareLink: { findUnique: async () => null },
    userMessageDeletion: { findMany: async () => [] },
    userConversationPreferences: { findFirst: async () => null, findUnique: async () => null, findMany: async () => [] },
    translationRequest: {
      findMany: async () => rows,
      findUnique: async () => rows[0],
      updateMany: async ({ data }: { data: object }) => { Object.assign(rows[0], data); return { count: 1 }; },
      deleteMany: async () => ({ count: 1 }),
    },
  } as never;
};

const load = (kind: 'message' | 'attachment', lifetimeEndsAt: Date | null) =>
  loadRequestedContent(world(lifetimeEndsAt), { requesterId: READER, target: { kind, id: kind === 'message' ? MESSAGE : PIECE }, targetLanguage: 'en', now: NOW });

describe.each(['message', 'attachment'] as const)('demander la traduction : %s', (kind) => {
  it('échu, il est introuvable, comme un identifiant inconnu', async () => {
    expect(await load(kind, NOW)).toEqual({ found: false, refusal: 'gone' });
  });

  it('une seconde avant son échéance, ou sans durée, il se traduit encore', async () => {
    expect(await load(kind, LATER)).toMatchObject({ found: true });
    expect(await load(kind, null)).toMatchObject({ found: true });
  });
});

describe('la liste des demandes', () => {
  const list = async (lifetimeEndsAt: Date | null) => {
    const told: unknown[] = [];
    const service = new TranslationRequestService({
      prisma: world(lifetimeEndsAt),
      launch: async () => true,
      notify: (_requesterId, request) => { told.push(request); },
      onError: (error) => { throw error; },
      now: () => NOW,
      wait: async () => undefined,
    });
    return { listed: await service.list(READER), told };
  };

  it('la demande d’un message qui vient d’échoir s’éteint sans un mot du message', async () => {
    const { listed, told } = await list(NOW);
    expect(listed).toEqual([]);
    expect(told).toEqual([expect.objectContaining({ state: 'cancelled', failure: 'content-gone' })]);
    expect(JSON.stringify(told)).not.toContain('4417');
  });

  it('celle d’un message encore servi aboutit', async () => {
    expect((await list(LATER)).listed).toEqual([expect.objectContaining({ state: 'ready' })]);
  });
});
