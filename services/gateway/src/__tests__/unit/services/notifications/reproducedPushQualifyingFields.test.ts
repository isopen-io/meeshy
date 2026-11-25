/**
 * #19094 — le push de CORRECTION d'une notification porte ce qui QUALIFIE son
 * corps, comme le push de création : l'expéditeur (sous `showSenderName`),
 * l'horloge serveur et le type de la bulle, la durée d'un éphémère, et surtout
 * la clé de protection. Sans `notificationLocKey`, un client ne sait pas que la
 * bannière est un placeholder et retombe sur le corps ou le contenu qu'il a.
 *
 * @jest-environment node
 */
import { reproducedPushData } from '../../../../services/notifications/reproducedNotificationPush';

const SENDER_ID = '507f1f77bcf86cd799439012';

const protectedRow = (context: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'notif-1',
  type: 'new_message',
  content: '👁️ 💬',
  actor: { id: SENDER_ID, username: 'alice', displayName: 'Alice Martin', avatar: 'https://cdn/a.png' },
  context: {
    conversationId: 'conv-1',
    messageId: 'msg-1',
    notificationLocKey: 'notification.viewOnce.text',
    messageCreatedAt: '2026-11-20T10:00:00.000Z',
    messageType: 'text',
    ephemeralDuration: 30,
    effectFlags: 4,
    ...context,
  },
});

describe('reproducedPushData — les champs qualifiants du push de correction (#19094)', () => {
  it('porte la clé de protection, l’horloge, le type et la durée d’éphémère de la ligne relue', () => {
    const data = reproducedPushData({ row: protectedRow(), showSenderName: true });

    expect(data.notificationLocKey).toBe('notification.viewOnce.text');
    expect(data.createdAt).toBe('2026-11-20T10:00:00.000Z');
    expect(data.messageType).toBe('text');
    expect(data.ephemeralDuration).toBe('30');
    expect(data.effectFlags).toBe('4');
  });

  it('porte l’expéditeur, nommé seulement quand showSenderName le permet', () => {
    const shown = reproducedPushData({ row: protectedRow(), showSenderName: true });
    expect(shown.senderId).toBe(SENDER_ID);
    expect(shown.senderDisplayName).toBe('Alice Martin');
    expect(shown.senderUsername).toBe('alice');
    expect(shown.senderAvatar).toBe('https://cdn/a.png');

    const masked = reproducedPushData({ row: protectedRow(), showSenderName: false });
    expect(masked.senderId).toBe(SENDER_ID);
    expect(masked.senderDisplayName).toBe('');
    expect(masked.senderUsername).toBe('');
    expect(masked.senderAvatar).toBe('');
    expect(masked.imageURL).toBe('');
  });

  it('ne fait voyager aucun texte du message, ni l’original pré-enregistré ni sa traduction', () => {
    const data = reproducedPushData({
      row: protectedRow({ messageContent: 'secret brut', translatedContent: 'raw secret', encryptedContent: 'env' }),
      showSenderName: true,
    });

    expect(Object.values(data)).not.toContain('secret brut');
    expect(Object.values(data)).not.toContain('raw secret');
    expect(data).not.toHaveProperty('content');
    expect(data).not.toHaveProperty('encryptedContent');
  });

  it('garde la forme de la charge d’une ligne sans message : clés vides, aucune horloge inventée', () => {
    const data = reproducedPushData({
      row: { id: 'notif-2', type: 'post_comment', content: 'x', actor: null, context: { postId: 'p1' } },
      showSenderName: true,
    });

    expect(data.notificationLocKey).toBe('');
    expect(data.senderId).toBe('');
    expect(data).not.toHaveProperty('createdAt');
    expect(data).not.toHaveProperty('messageType');
    expect(data).not.toHaveProperty('ephemeralDuration');
  });
});
