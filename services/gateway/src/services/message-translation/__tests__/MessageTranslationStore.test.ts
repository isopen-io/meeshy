/** #26467 — ranger la traduction d'un message : la décision de chiffrer reste fermée, et un message supprimé ne reçoit rien. */
import { describe, expect, it, jest } from '@jest/globals';
import type { TranslationResult } from '../../zmq-translation';
import { MESSAGE_GONE, messageFound, translationsWrittenBy } from '../../../__tests__/helpers/messageTranslationWrites';
import { MessageTranslationStore } from '../MessageTranslationStore';

const CLEAR = 'the meeting moves to Thursday';
const result = { messageId: 'msg', sourceLanguage: 'fr', targetLanguage: 'en', translatedText: CLEAR, confidenceScore: 0.9, processingTime: 1, modelType: 'basic' } as TranslationResult;
const sealed = { encryptedContent: 'c1ph3r', isEncrypted: true, encryptionKeyId: 'key', encryptionIv: 'iv', encryptionAuthTag: 'tag' };

const build = (message: object | null | Error) => {
  const write = jest.fn<(command: unknown) => Promise<unknown>>(async () => messageFound('sender'));
  const encryptTranslation = jest.fn(async (_text: string, _conversationId: string) => sealed);
  const prisma = {
    message: { findUnique: async () => { if (message instanceof Error) throw message; return message; } },
    $runCommandRaw: write,
  };
  return { store: new MessageTranslationStore(prisma as never, { encryptTranslation }), write, encryptTranslation };
};
const inMode = (encryptionMode: string | null) => ({ deletedAt: null, conversationId: 'conv', encryptionMode });

describe('MessageTranslationStore', () => {
  it.each(['server', 'hybrid', 'SERVER'])('range chiffrée la traduction d un message en mode « %s » (#12822)', async (mode) => {
    const { store, write, encryptTranslation } = build(inMode(mode));

    await store.store(result);

    expect(encryptTranslation).toHaveBeenCalledWith(CLEAR, 'conv');
    expect(translationsWrittenBy(write.mock.calls[0]![0]).en).toMatchObject({
      text: 'c1ph3r', isEncrypted: true, encryptionKeyId: 'key', encryptionIv: 'iv', encryptionAuthTag: 'tag',
    });
    expect(JSON.stringify(write.mock.calls)).not.toContain(CLEAR);
  });

  it.each([null, 'e2ee'])('range telle quelle la traduction d un message en mode « %s »', async (mode) => {
    const { store, write, encryptTranslation } = build(inMode(mode));

    await store.store(result);

    expect(encryptTranslation).not.toHaveBeenCalled();
    expect(translationsWrittenBy(write.mock.calls[0]![0]).en).toMatchObject({ text: CLEAR, isEncrypted: false });
  });

  it('n écrit rien quand le message est illisible : son mode n est pas connu', async () => {
    const { store, write } = build(new Error('Database error'));

    await expect(store.store(result)).rejects.toThrow('Database error');

    expect(write).not.toHaveBeenCalled();
  });

  it('n écrit rien quand la clé manque', async () => {
    const { store, write, encryptTranslation } = build(inMode('server'));
    encryptTranslation.mockRejectedValueOnce(new Error('key-unavailable'));

    await expect(store.store(result)).rejects.toThrow('key-unavailable');

    expect(write).not.toHaveBeenCalled();
  });

  it.each([['supprimé', { ...inMode(null), deletedAt: new Date() }], ['absent', null]])('n écrit rien sur un message %s', async (_label, message) => {
    const { store, write } = build(message);

    expect(await store.store(result)).toEqual({ kind: 'gone' });
    expect(write).not.toHaveBeenCalled();
  });

  it('dit que le message a disparu quand l écriture ne le trouve plus', async () => {
    const { store, write } = build(inMode(null));
    write.mockResolvedValueOnce(MESSAGE_GONE);

    expect(await store.store(result)).toEqual({ kind: 'gone' });
  });
});
