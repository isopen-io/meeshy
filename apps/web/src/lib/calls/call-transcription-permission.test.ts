import { describe, expect, test } from 'bun:test';

import { browserTranscriptionConsent, retainedTranscriptionConsent, transcriptionConsentKey, withdrawTranscriptionConsent, transcriptionPermissionRoute, type TranscriptionPermission, type TranscriptionPermissionRoute } from './call-transcription-permission';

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

describe('l’accord de transcrire ma voix, retenu par l’utilisateur (D-270)', () => {
  const memory = () => {
    const map = new Map<string, string>();
    return { map, storage: { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value) } };
  };

  test('aucun accord : jamais demandée, quel que soit ce que dit le navigateur du micro', async () => {
    const consent = browserTranscriptionConsent({ storage: memory().storage, scope: 'u1' });
    await consent.known;
    expect(consent.read()).toBe('notDetermined');
  });

  test('« Transcrire » retient l’accord, sans jamais rouvrir le micro', async () => {
    const { map, storage } = memory();
    const consent = browserTranscriptionConsent({ storage, scope: 'u1' });
    expect(await consent.request()).toBe('authorized');
    expect(consent.read()).toBe('authorized');
    expect(map.get(transcriptionConsentKey('u1'))).toBe('1');
  });

  test('l’accord survit à l’appel : un nouveau lecteur du même compte le retrouve', async () => {
    const { storage } = memory();
    await browserTranscriptionConsent({ storage, scope: 'u1' }).request();
    expect(browserTranscriptionConsent({ storage, scope: 'u1' }).read()).toBe('authorized');
  });

  test('l’accord d’un compte n’est pas celui d’un autre sur le même appareil', async () => {
    const { storage } = memory();
    await browserTranscriptionConsent({ storage, scope: 'u1' }).request();
    expect(browserTranscriptionConsent({ storage, scope: 'u2' }).read()).toBe('notDetermined');
  });

  test('stockage indisponible : l’accord vaut pour l’appel en cours, rien ne casse', async () => {
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('quota'); } };
    const consent = browserTranscriptionConsent({ storage: broken, scope: 'u1' });
    expect(consent.read()).toBe('notDetermined');
    expect(await consent.request()).toBe('authorized');
    expect(consent.read()).toBe('authorized');
  });

  test('sans stockage : jamais accordée d’avance', async () => {
    const consent = browserTranscriptionConsent({ storage: null, scope: 'u1' });
    expect(consent.read()).toBe('notDetermined');
  });
});

describe('retirer l’accord de transcrire ma voix depuis les réglages (#25709, D-270)', () => {
  const memory = () => {
    const map = new Map<string, string>();
    return { map, storage: { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value), removeItem: (key: string) => void map.delete(key) } };
  };

  test('accord donné, retiré : la plaque se repose, seul l’autre lit', async () => {
    const { storage } = memory();
    await browserTranscriptionConsent({ storage, scope: 'u1' }).request();
    expect(retainedTranscriptionConsent({ storage, scope: 'u1' })).toBe(true);
    withdrawTranscriptionConsent({ storage, scope: 'u1' });
    expect(retainedTranscriptionConsent({ storage, scope: 'u1' })).toBe(false);
    const next = browserTranscriptionConsent({ storage, scope: 'u1' });
    expect(next.read()).toBe('notDetermined');
    expect(transcriptionPermissionRoute({ permission: next.read(), localPanelOpen: false, supported: true })).toBe('askInPlaque');
  });

  test('l’accord d’un autre compte de l’appareil reste en place', async () => {
    const { storage } = memory();
    await browserTranscriptionConsent({ storage, scope: 'u1' }).request();
    await browserTranscriptionConsent({ storage, scope: 'u2' }).request();
    withdrawTranscriptionConsent({ storage, scope: 'u1' });
    expect(retainedTranscriptionConsent({ storage, scope: 'u2' })).toBe(true);
  });

  test('sans accord, ou stockage absent ou qui refuse : rien n’est retenu et rien ne casse', () => {
    expect(retainedTranscriptionConsent({ storage: memory().storage, scope: 'u1' })).toBe(false);
    expect(retainedTranscriptionConsent({ storage: null, scope: 'u1' })).toBe(false);
    const refusing = { getItem: () => { throw new Error('x'); }, setItem: () => undefined, removeItem: () => { throw new Error('x'); } };
    expect(retainedTranscriptionConsent({ storage: refusing, scope: 'u1' })).toBe(false);
    expect(() => withdrawTranscriptionConsent({ storage: refusing, scope: 'u1' })).not.toThrow();
    expect(() => withdrawTranscriptionConsent({ storage: null, scope: 'u1' })).not.toThrow();
  });
});
