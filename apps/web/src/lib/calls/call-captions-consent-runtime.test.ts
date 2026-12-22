import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { browserCaptionsDeps } from './call-captions-runtime';

/**
 * #25691 (D-270) — ce que le navigateur remet VRAIMENT au contrôleur : en plein appel, le micro est accordé et le
 * navigateur le dit, mais rien n'autorise pour autant à transcrire ma voix pour l'autre ; et demander l'accord
 * n'ouvre jamais un second flux micro.
 */

const CONSENT_PREFIX = 'meeshy.call.transcription-consent.';

type Probe = { readonly opened: number };

function grantedMicrophone(): Probe {
  const probe = { opened: 0 };
  const status = { state: 'granted', onchange: null };
  Object.defineProperty(window.navigator, 'permissions', { configurable: true, value: { query: async () => status } });
  Object.defineProperty(window.navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: async () => {
        probe.opened += 1;
        return { getTracks: () => [] };
      },
    },
  });
  return probe;
}

const consentKeys = (): readonly string[] => Object.keys(window.localStorage).filter((key) => key.startsWith(CONSENT_PREFIX));

describe('l’accord de transcrire ma voix, tel que le navigateur le remet au contrôleur (#25691)', () => {
  beforeAll(() => ensureHappyDomRegistered());
  afterAll(() => {
    consentKeys().forEach((key) => window.localStorage.removeItem(key));
    releaseHappyDomIfRegistered();
  });

  test('micro accordé par le navigateur, accord absent : « jamais demandée », la plaque se posera', async () => {
    grantedMicrophone();
    const deps = browserCaptionsDeps();
    await deps.permissionKnown;
    expect(deps.permission?.()).toBe('notDetermined');
  });

  test('« Transcrire » : accordée, retenue pour le prochain appel, et aucun second flux micro n’est ouvert', async () => {
    const probe = grantedMicrophone();
    const deps = browserCaptionsDeps();
    expect(await deps.requestPermission?.()).toBe('authorized');
    expect(probe.opened).toBe(0);
    expect(consentKeys()).toHaveLength(1);
    expect(browserCaptionsDeps().permission?.()).toBe('authorized');
  });
});
