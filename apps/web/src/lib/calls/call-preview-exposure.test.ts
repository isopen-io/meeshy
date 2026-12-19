import { describe, expect, test } from 'bun:test';

import { previewExposure } from './call-preview-exposure';

const call = (over: Partial<Parameters<typeof previewExposure>[0]> = {}) => ({ previewed: true, previewConsent: { sendsAudio: false, sendsVideo: true }, media: 'video' as const, micMuted: false, cameraOn: true, ...over });

describe('ce que l’appelé reçoit vraiment', () => {
  test('rien tant que l’aperçu n’atteint pas l’appelé', () => expect(previewExposure(call({ previewed: false }))).toBe('nothing'));
  test('le défaut : il voit, il n’entend pas', () => expect(previewExposure(call())).toBe('seen'));
  test('micro consenti : il entend et voit', () => expect(previewExposure(call({ previewConsent: { sendsAudio: true, sendsVideo: true } }))).toBe('heardAndSeen'));
  test('micro consenti mais coupé pour l’appel : il n’entend pas', () => expect(previewExposure(call({ previewConsent: { sendsAudio: true, sendsVideo: true }, micMuted: true }))).toBe('seen'));
  test('appel vocal micro consenti : il entend', () => expect(previewExposure(call({ media: 'audio', cameraOn: false, previewConsent: { sendsAudio: true, sendsVideo: true } }))).toBe('heard'));
  test('appel vocal par défaut : rien ne part', () => expect(previewExposure(call({ media: 'audio', cameraOn: false }))).toBe('nothing'));
});
