/**
 * Lancer une traduction (#26312) : un traducteur injoignable se dit tout de suite.
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { translationLauncher } from '../../../../services/translation-requests/launchTranslation';

const launchWith = (client: { isAcceptingRequests: () => boolean } | null) => {
  const translateAttachment = jest.fn(async (_id: string, _options: object) => ({ taskId: 't' }));
  const pipeline = { handleNewMessage: jest.fn(), translateAttachment, getZmqClient: () => client };
  const launch = translationLauncher({} as PrismaClient, pipeline as unknown as Parameters<typeof translationLauncher>[1]);
  return { translateAttachment, launched: launch({ target: { kind: 'attachment', id: 'a1' }, targetLanguage: 'en' }) };
};

describe('translationLauncher', () => {
  it('envoie le vocal vers la seule langue demandée, dans la voix de son auteur s’il l’accepte', async () => {
    const { launched, translateAttachment } = launchWith({ isAcceptingRequests: () => true });
    expect(await launched).toBe(true);
    expect(translateAttachment).toHaveBeenCalledWith('a1', { targetLanguages: ['en'], generateVoiceClone: true });
  });

  it.each([['absent', null], ['en panne', { isAcceptingRequests: () => false }]])('un traducteur %s ne reçoit rien', async (_name, client) => {
    const { launched, translateAttachment } = launchWith(client);
    expect(await launched).toBe(false);
    expect(translateAttachment).not.toHaveBeenCalled();
  });
});
