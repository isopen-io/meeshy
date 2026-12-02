import { describe, expect, test } from 'bun:test';

import { THREAD_ANCHOR_PARAM } from '@/lib/view/thread-anchor';

import { categoryAccepts, categoryQuery, notificationAccent, notificationFamily } from './categories';
import { bannerActions } from './content-detail';
import { DELIVERY_RECEIPT_TYPES } from './delivery-receipt-types';
import { decodeRealtimeNotification, MESSAGE_NOTIFICATION_TYPES, type NotificationRecord } from './record';
import { notificationTarget, pushTapTarget } from './target';

/**
 * UNE MESSAGERIE D'APPEL MANQUÉ EST UN MESSAGE (#21239). La passerelle persiste
 * et pousse `voicemail` (« Message de X après un appel manqué ») ; le web la
 * range parmi les messages, en accuse la remise, y offre « Répondre », et son
 * toucher ouvre la conversation SUR le vocal.
 */

const voicemail = (partial: Partial<NotificationRecord> = {}): NotificationRecord => ({
  id: 'n-vm',
  type: 'voicemail',
  title: 'Message de Awa après un appel manqué',
  content: 'Message après un appel manqué',
  actor: { id: 'u-awa', username: 'awa', displayName: 'Awa', avatar: null },
  context: { conversationId: 'conv-1', messageId: 'msg-vm', conversationType: 'direct' },
  metadata: {},
  state: { isRead: false, createdAt: '2026-12-01T08:00:00.000Z' },
  ...partial,
});

describe('la ligne de la cloche se range parmi les messages', () => {
  test('`voicemail` est de la famille des messages, à leur teinte', () => {
    expect(notificationFamily('voicemail')).toBe('messages');
    expect(categoryQuery('messages').types?.split(',')).toContain('voicemail');
    expect(categoryQuery('calls').types?.split(',')).not.toContain('voicemail');
    expect(categoryAccepts('messages', voicemail())).toBe(true);
    expect(notificationAccent('voicemail')).toBe(notificationAccent('new_message'));
  });

  test('lue, elle quitte la cloche comme tout message ouvert', () => {
    expect(categoryAccepts('all', voicemail({ state: { isRead: true, createdAt: '2026-12-01T08:00:00.000Z' } }))).toBe(false);
  });

  test('le temps réel la cadre comme un message : le groupe reste au contexte, le titre n’est pas recomposé', () => {
    expect(MESSAGE_NOTIFICATION_TYPES.has('voicemail')).toBe(true);
    const realtime = decodeRealtimeNotification({
      id: 'n-vm',
      type: 'voicemail',
      title: 'Awa',
      subtitle: 'Équipe',
      content: 'Message après un appel manqué',
      state: { isRead: false, createdAt: '2026-12-01T08:00:00.000Z' },
    });
    expect(realtime?.title).toBe('Awa');
    expect(realtime?.subtitle).toBeUndefined();
  });
});

describe('le toucher ouvre la conversation sur le vocal', () => {
  test('la cloche ancre le fil sur le message de la messagerie', () => {
    expect(notificationTarget(voicemail())).toEqual({
      route: 'thread',
      params: { conversation: 'conv-1' },
      search: { [THREAD_ANCHOR_PARAM]: 'msg-vm' },
    });
  });

  test('le push aussi, par la clé `messageId` de sa charge', () => {
    expect(pushTapTarget({ type: 'voicemail', conversationId: 'conv-1', messageId: 'msg-vm' })).toEqual({
      route: 'thread',
      params: { conversation: 'conv-1' },
      search: { [THREAD_ANCHOR_PARAM]: 'msg-vm' },
    });
  });

  test('sans message nommé, le fil s’ouvre comme avant', () => {
    expect(pushTapTarget({ type: 'voicemail', conversationId: 'conv-1' })).toEqual({ route: 'thread', params: { conversation: 'conv-1' } });
  });

  test('un message ordinaire garde son ouverture d’avant, sans ancre', () => {
    expect(pushTapTarget({ type: 'new_message', conversationId: 'conv-1', messageId: 'msg-1' })).toEqual({
      route: 'thread',
      params: { conversation: 'conv-1' },
    });
  });
});

describe('l’accusé de remise et « Répondre » la reconnaissent', () => {
  test('sa remise s’accuse comme celle de tout message', () => {
    expect(DELIVERY_RECEIPT_TYPES.has('voicemail')).toBe(true);
  });

  test('la bannière in-app offre « Répondre » dans sa conversation', () => {
    expect(bannerActions(voicemail())).toEqual([{ kind: 'reply', path: '/c/conv-1' }]);
  });
});
