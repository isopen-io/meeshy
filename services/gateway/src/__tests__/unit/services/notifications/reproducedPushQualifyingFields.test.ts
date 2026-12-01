/**
 * #19094 — le push de CORRECTION d'une notification porte ce qui QUALIFIE sa
 * BANNIÈRE : l'expéditeur nommé (sous `showSenderName`), la durée d'un
 * éphémère, le régime de la conversation, et la clé de localisation recopiée
 * de la ligne. Il ne porte RIEN de ce qui déclenche le pré-enregistrement
 * d'une bulle par la NSE iOS (`prePersistedMessagePlan` : `senderId` +
 * `messageId` + `conversationId` sur un type d'arrivée) : son texte ne voyage
 * pas, et une NSE déjà publiée graverait une bulle VIDE étiquetée « en »
 * quand le push de création n'a jamais atteint l'appareil.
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
  it('recopie la clé de localisation, la durée d’éphémère et le régime de la ligne relue', () => {
    const data = reproducedPushData({
      row: protectedRow({ conversationEncryptionMode: 'server' }),
      showSenderName: true,
    });

    expect(data.notificationLocKey).toBe('notification.viewOnce.text');
    expect(data.ephemeralDuration).toBe('30');
    expect(data.effectFlags).toBe('4');
    expect(data.conversationEncryptionMode).toBe('server');
  });

  it.each(['new_message', 'message_reply', 'user_mentioned', 'message_forwarded'])(
    'un %s corrigé ne porte aucune clé qui réveille le pré-enregistrement NSE d’une bulle sans texte',
    (type) => {
      const data = reproducedPushData({ row: { ...protectedRow(), type }, showSenderName: true });

      expect(data.messageId).toBe('msg-1');
      expect(data.conversationId).toBe('conv-1');
      expect(data).not.toHaveProperty('senderId');
      expect(data).not.toHaveProperty('createdAt');
      expect(data).not.toHaveProperty('messageType');
    }
  );

  it('nomme l’expéditeur seulement quand showSenderName le permet', () => {
    const shown = reproducedPushData({ row: protectedRow(), showSenderName: true });
    expect(shown.senderDisplayName).toBe('Alice Martin');
    expect(shown.senderUsername).toBe('alice');
    expect(shown.senderAvatar).toBe('https://cdn/a.png');

    const masked = reproducedPushData({ row: protectedRow(), showSenderName: false });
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
    expect(data).not.toHaveProperty('ephemeralDuration');
    expect(data).not.toHaveProperty('conversationEncryptionMode');
  });
});
