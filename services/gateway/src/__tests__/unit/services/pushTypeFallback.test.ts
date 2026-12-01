/**
 * UN TYPE NEUF SE REPLIE, IL NE SE TAIT PAS (#21180). `voicemail` est un
 * message : un appareil qui ne sait pas l'ouvrir le reçoit en `new_message`,
 * avec la même conversation et le même message — la réponse depuis la
 * bannière, l'accusé de remise et la bulle pré-enregistrée restent les siens.
 * Aucun client publié ne route encore `voicemail` (mesuré : NSE iOS, service
 * worker web et coque, Android natif) ; chaque lot client pose son plancher.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import {
  PUSH_TYPE_FALLBACKS,
  pushPayloadForToken,
  type PushTypeFallbacks,
} from '../../../services/push-type-routing';

const payload = {
  title: 'Jean', body: 'Message après un appel manqué',
  data: { type: 'voicemail', conversationId: 'conv-1', messageId: 'msg-1', notificationId: 'n-1' },
};

const IOS = (appVersion: string | null) => ({ platform: 'ios', appVersion, bundleId: 'me.meeshy.app' });
const ANDROID = { platform: 'android', appVersion: '9.9.9', bundleId: 'me.meeshy.app' };
const WEB = { platform: 'web', appVersion: '9.9.9', bundleId: null };

const floorsWithIos = (ios: string): PushTypeFallbacks =>
  new Map([['voicemail', { fallback: 'new_message', floors: { ios, 'android-native': null, 'android-shell': null, web: null } }]]);

describe('pushPayloadForToken — voicemail', () => {
  it('aucun client publié ne la route : tout appareil la reçoit en new_message, mêmes identifiants', () => {
    expect(PUSH_TYPE_FALLBACKS.get('voicemail')).toEqual({
      fallback: 'new_message',
      floors: { ios: null, 'android-native': null, 'android-shell': null, web: null },
    });
    for (const token of [IOS('9.9.9'), ANDROID, WEB]) {
      const served = pushPayloadForToken(token, payload);
      expect(served.data).toEqual({ ...payload.data, type: 'new_message' });
      expect(served.body).toBe(payload.body);
    }
  });

  it('un appareil au plancher la reçoit telle quelle', () => {
    const fallbacks = floorsWithIos('1.2.0');
    expect(pushPayloadForToken(IOS('1.2.0'), payload, fallbacks)).toBe(payload);
    expect(pushPayloadForToken(IOS('1.3.0 (42)'), payload, fallbacks)).toBe(payload);
  });

  it('un appareil sous le plancher, ou de version illisible, la reçoit repliée', () => {
    const fallbacks = floorsWithIos('1.2.0');
    expect(pushPayloadForToken(IOS('1.1.9'), payload, fallbacks).data?.type).toBe('new_message');
    expect(pushPayloadForToken(IOS(null), payload, fallbacks).data?.type).toBe('new_message');
  });

  it('laisse intact tout autre type', () => {
    const message = { ...payload, data: { ...payload.data, type: 'new_message' } };
    expect(pushPayloadForToken(IOS('1.0.0'), message)).toBe(message);
    const untyped: { title: string; body: string; data?: Readonly<Record<string, string>> } = { title: 't', body: 'b' };
    expect(pushPayloadForToken(IOS('1.0.0'), untyped)).toEqual(untyped);
  });
});
