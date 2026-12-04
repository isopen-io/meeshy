/**
 * Une messagerie d'appel manqué (#21180) est notifiée sous le type `voicemail`,
 * et sa ligne copie le texte du message comme celle d'un `new_message`. Quand
 * l'appelant édite ce texte — souvent pour retirer ce qui n'aurait pas dû être
 * écrit —, la copie dénormalisée doit suivre, comme pour tout message.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

import { reproduceEditedMessageNotifications } from '../reproduceEditedMessageNotifications';

const MESSAGE_ID = '507f1f77bcf86cd799439011';
const RECIPIENT_ID = '64a000000000000000000001';

const ORDINARY_MESSAGE = {
  messageType: 'text',
  isEncrypted: false,
  isViewOnce: false,
  isBlurred: false,
  effectFlags: 0,
  expiresAt: null,
  createdAt: new Date('2026-12-01T10:00:00Z'),
};

const voicemailRow = () => ({
  id: '607f1f77bcf86cd799439001',
  userId: RECIPIENT_ID,
  type: 'voicemail',
  content: 'mon code est 4821',
  context: { messageContent: 'mon code est 4821', messageOriginalLanguage: 'fr' },
  metadata: { action: 'view_message', messagePreview: 'mon code est 4821' },
});

const harness = () => {
  const update = jest.fn<any>().mockResolvedValue({});
  const announceNotificationsReproduced = jest.fn<any>().mockResolvedValue(undefined);
  const prisma = {
    notification: { findMany: jest.fn<any>().mockResolvedValue([voicemailRow()]), update },
    message: { findUnique: jest.fn<any>().mockResolvedValue(ORDINARY_MESSAGE) },
    user: { findMany: jest.fn<any>().mockResolvedValue([]) },
  } as any;
  return { prisma, update, announcer: { announceNotificationsReproduced } as any, announceNotificationsReproduced };
};

describe('l’édition d’un message laissé après un appel manqué (#21180)', () => {
  it('réécrit la notification « voicemail » sans le texte retiré', async () => {
    const { prisma, update, announcer } = harness();

    const reproduced = await reproduceEditedMessageNotifications(prisma, { messageId: MESSAGE_ID, content: 'rappelle-moi' }, announcer);

    expect(reproduced).toBe(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(update.mock.calls[0][0].data)).not.toContain('4821');
  });
});
