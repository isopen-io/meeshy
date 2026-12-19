/**
 * #21239 — l'Android natif ouvre `voicemail` depuis la 3.1.1 : la cloche, le toast, le toucher sur le vocal,
 * l'accusé de remise, la réponse depuis la bannière et la révocation par conversation le reconnaissent. Une native
 * plus ancienne ou de version illisible le reçoit toujours en `new_message`, mêmes identifiants.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { PUSH_TYPE_FALLBACKS, pushPayloadForToken } from '../../../services/push-type-routing';

const payload = {
  title: 'Jean', body: 'Message après un appel manqué',
  data: { type: 'voicemail', conversationId: 'conv-1', messageId: 'msg-1', notificationId: 'n-1' },
};

const nativeAndroid = (appVersion: string | null) => ({ platform: 'android', appVersion, bundleId: 'me.meeshy.app' });

describe('pushPayloadForToken — voicemail vers l\'Android natif', () => {
  it('le plancher de l\'Android natif est la 3.1.1', () => {
    expect(PUSH_TYPE_FALLBACKS.get('voicemail')?.floors['android-native']).toBe('3.1.1');
  });

  it('une native au plancher ou au-dessus la reçoit telle quelle', () => {
    expect(pushPayloadForToken(nativeAndroid('3.1.1'), payload)).toBe(payload);
    expect(pushPayloadForToken(nativeAndroid('3.2.0'), payload)).toBe(payload);
  });

  it('une native sous le plancher, de version illisible ou l\'ancien paquet sous 3.1.1 la reçoit en new_message, mêmes identifiants', () => {
    for (const token of [
      nativeAndroid('3.1.0'),
      nativeAndroid(null),
      nativeAndroid('dev'),
      { platform: 'android', appVersion: '3.0.9', bundleId: 'me.meeshy.android' },
    ]) {
      const served = pushPayloadForToken(token, payload);
      expect(served.data).toEqual({ ...payload.data, type: 'new_message' });
      expect(served.title).toBe(payload.title);
      expect(served.body).toBe(payload.body);
    }
  });
});
