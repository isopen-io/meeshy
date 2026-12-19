/**
 * #23996 — la session d'une application Android NATIVE naît et glisse en
 * classe application. L'application déclare `X-Meeshy-Platform: android` sous
 * le User-Agent par défaut d'OkHttp, que l'analyse range en `desktop` : la loi
 * de durée la prenait pour un navigateur (30 jours).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() })),
  },
}));

import { mergeClientHeaders, parseUserAgent } from '../../../services/GeoIPService';
import { sessionLifetimeDays } from '../../../services/SessionService';

const OKHTTP = 'okhttp/4.12.0';
const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

const NATIVE_ANDROID_HEADERS = {
  'x-meeshy-platform': 'android',
  'x-app-platform': 'android',
  'x-meeshy-version': '3.1.2',
  'x-meeshy-device': 'Pixel 8',
  'x-meeshy-os': '14',
};

const classOf = (userAgent: string, headers: Record<string, string>): number => {
  const { deviceInfo } = mergeClientHeaders(parseUserAgent(userAgent), null, headers);
  return sessionLifetimeDays({ isTrusted: false, userAgent: deviceInfo?.rawUserAgent ?? null, deviceType: deviceInfo?.type ?? null });
};

describe("la classe d'une session d'application Android native (#23996)", () => {
  it("l'application native (OkHttp, plateforme `android` déclarée) est une application : 365 jours", () => {
    expect(classOf(OKHTTP, NATIVE_ANDROID_HEADERS)).toBe(365);
  });

  it('la ligne garde un appareil mobile sous Android', () => {
    const { deviceInfo } = mergeClientHeaders(parseUserAgent(OKHTTP), null, NATIVE_ANDROID_HEADERS);

    expect(deviceInfo).toMatchObject({ type: 'mobile', isMobile: true, os: 'Android', model: 'Pixel 8', rawUserAgent: OKHTTP });
  });

  it('OkHttp SANS plateforme déclarée reste un navigateur : 30 jours', () => {
    expect(classOf(OKHTTP, {})).toBe(30);
  });

  it('Chrome sur Android reste un navigateur, même en déclarant `android` : 30 jours', () => {
    expect(classOf(CHROME_ANDROID, NATIVE_ANDROID_HEADERS)).toBe(30);
  });

  it('la coque (`android-shell`) reste un navigateur : 30 jours', () => {
    expect(classOf(CHROME_ANDROID, { 'x-meeshy-platform': 'android-shell' })).toBe(30);
  });
});
