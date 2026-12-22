import { describe, expect, test } from 'bun:test';

import { browserMicrophonePermission, transcriptionPermissionRoute, type TranscriptionPermission, type TranscriptionPermissionRoute } from './call-transcription-permission';

/** `TranscriptionPermissionRoute` d'iOS (#24364), une ligne par route. */
const route = (permission: TranscriptionPermission, localPanelOpen: boolean, supported = true): TranscriptionPermissionRoute => transcriptionPermissionRoute({ permission, localPanelOpen, supported });

describe('qui demande l’autorisation de transcrire ma voix (#24380)', () => {
  test('autorisée : on capte, panneau ouvert ou non', () => {
    expect(route('authorized', true)).toBe('capture');
    expect(route('authorized', false)).toBe('capture');
  });
  test('refusée ou restreinte : rien, dans les deux cas', () => {
    expect(route('denied', true)).toBe('none');
    expect(route('denied', false)).toBe('none');
  });
  test('jamais demandée, mon panneau ouvert : la demande système directe', () => {
    expect(route('notDetermined', true)).toBe('askSystem');
  });
  test('jamais demandée, seul l’autre lit : la demande passe par la plaque', () => {
    expect(route('notDetermined', false)).toBe('askInPlaque');
  });
  test('langue non reconnaissable : l’erreur se dit si mon panneau est ouvert, sinon rien — et rien ne démarre', () => {
    expect(route('authorized', true, false)).toBe('unsupported');
    expect(route('notDetermined', true, false)).toBe('unsupported');
    expect(route('authorized', false, false)).toBe('none');
    expect(route('notDetermined', false, false)).toBe('none');
  });
});

describe('la permission du micro du navigateur', () => {
  const stream = () => {
    const stopped: boolean[] = [];
    return { stopped, media: { getTracks: () => [{ stop: () => void stopped.push(true) }] } };
  };

  test('sans API de permissions : jamais demandée ; accordée par la demande, qui relâche le flux', async () => {
    const { stopped, media } = stream();
    const microphone = browserMicrophonePermission({ navigator: { mediaDevices: { getUserMedia: async () => media } } });
    expect(microphone.read()).toBe('notDetermined');
    expect(await microphone.request()).toBe('authorized');
    expect(microphone.read()).toBe('authorized');
    expect(stopped).toEqual([true]);
  });

  test('un refus de la demande se retient', async () => {
    const refusal = Object.assign(new Error('refused'), { name: 'NotAllowedError' });
    const microphone = browserMicrophonePermission({ navigator: { mediaDevices: { getUserMedia: async () => Promise.reject(refusal) } } });
    expect(await microphone.request()).toBe('denied');
    expect(microphone.read()).toBe('denied');
  });

  test('l’état du navigateur est lu, et suit ses changements', async () => {
    const status = { state: 'granted', onchange: null as (() => void) | null };
    const microphone = browserMicrophonePermission({ navigator: { permissions: { query: async () => status } } });
    await Promise.resolve();
    await Promise.resolve();
    expect(microphone.read()).toBe('authorized');
    status.state = 'denied';
    status.onchange?.();
    expect(microphone.read()).toBe('denied');
  });

  test('`known` se résout quand le navigateur a répondu — l’état est alors lu', async () => {
    const status = { state: 'granted', onchange: null as (() => void) | null };
    const microphone = browserMicrophonePermission({ navigator: { permissions: { query: async () => status } } });
    expect(microphone.read()).toBe('notDetermined');
    await microphone.known;
    expect(microphone.read()).toBe('authorized');
  });

  test('`known` se résout aussi quand le navigateur ne sait pas répondre (Firefox : « microphone » inconnu)', async () => {
    const microphone = browserMicrophonePermission({ navigator: { permissions: { query: async () => Promise.reject(new TypeError('microphone')) } } });
    await microphone.known;
    expect(microphone.read()).toBe('notDetermined');
  });

  test('un échec qui n’est pas un refus (micro introuvable, occupé) ne se retient pas comme un refus', async () => {
    const failure = Object.assign(new Error('busy'), { name: 'NotReadableError' });
    const microphone = browserMicrophonePermission({ navigator: { mediaDevices: { getUserMedia: async () => Promise.reject(failure) } } });
    expect(await microphone.request()).toBe('notDetermined');
    expect(microphone.read()).toBe('notDetermined');
  });

  test('hors navigateur : jamais demandée', async () => {
    const microphone = browserMicrophonePermission(null);
    await microphone.known;
    expect(microphone.read()).toBe('notDetermined');
    expect(await microphone.request()).toBe('notDetermined');
  });
});
