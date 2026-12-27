/**
 * Lancer une traduction (#26312) : un traducteur injoignable se dit tout de suite.
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { translationLauncher } from '../../../../services/translation-requests/launchTranslation';

const PLAIN = { isViewOnce: false, isBlurred: false, effectFlags: 0, isEncrypted: false, encryptionMode: null };

const launchWith = (client: { isAcceptingRequests: () => boolean } | null, message: object = {}) => {
  const prisma = { messageAttachment: { findUnique: async () => ({ ...PLAIN, message: { ...PLAIN, expiresAt: null, deletedAt: null, ...message } }) } };
  const translateAttachment = jest.fn(async (_id: string, _options: object) => ({ taskId: 't' }));
  const pipeline = { handleNewMessage: jest.fn(), translateAttachment, getZmqClient: () => client };
  const launch = translationLauncher(prisma as unknown as PrismaClient, pipeline as unknown as Parameters<typeof translationLauncher>[1]);
  return { translateAttachment, launched: launch({ target: { kind: 'attachment', id: 'a1' }, targetLanguage: 'en' }) };
};

describe('translationLauncher', () => {
  it('envoie le vocal vers la seule langue demandée, dans la voix de son auteur s’il l’accepte', async () => {
    const { launched, translateAttachment } = launchWith({ isAcceptingRequests: () => true });
    expect(await launched).toBe(true);
    expect(translateAttachment).toHaveBeenCalledWith('a1', { targetLanguages: ['en'], generateVoiceClone: true });
  });

  it.each([
    ['à vue unique', { isViewOnce: true }],
    ['flouté', { isBlurred: true }],
    ['éphémère', { expiresAt: new Date(Date.now() + 60_000) }],
  ])('un vocal %s ne nourrit aucun modèle de voix', async (_name, message) => {
    const { launched, translateAttachment } = launchWith({ isAcceptingRequests: () => true }, message);
    expect(await launched).toBe(true);
    expect(translateAttachment).toHaveBeenCalledWith('a1', { targetLanguages: ['en'], generateVoiceClone: false });
  });

  it.each([['absent', null], ['en panne', { isAcceptingRequests: () => false }]])('un traducteur %s ne reçoit rien', async (_name, client) => {
    const { launched, translateAttachment } = launchWith(client);
    expect(await launched).toBe(false);
    expect(translateAttachment).not.toHaveBeenCalled();
  });
});
