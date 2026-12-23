import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { stubGlobal, type RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { browserCaptionsDeps } from './call-captions-runtime';
import { transcriptionConsentScope, transcriptionConsentStorage } from './call-transcription-consent-scope';
import { withdrawTranscriptionConsent } from './call-transcription-permission';

/**
 * #25691 (D-270) — ce que le navigateur remet VRAIMENT au contrôleur : en plein appel, le micro est accordé et le
 * navigateur le dit, mais rien n'autorise pour autant à transcrire ma voix pour l'autre ; et demander l'accord
 * n'ouvre jamais un second flux micro.
 */

const CONSENT_PREFIX = 'meeshy.call.transcription-consent.';

type Probe = { readonly opened: () => number; readonly rendre: RendreGlobal };

/** En plein appel : le navigateur dit le micro accordé, et chaque `getUserMedia` se compte. */
function grantedMicrophone(): Probe {
  const streams: unknown[] = [];
  const status = { state: 'granted', onchange: null };
  const rendrePermissions = stubGlobal(window.navigator, 'permissions', { query: async () => status });
  const rendreMedia = stubGlobal(window.navigator, 'mediaDevices', {
    getUserMedia: async () => {
      streams.push(true);
      return { getTracks: () => [] };
    },
  });
  return {
    opened: () => streams.length,
    rendre: () => {
      rendreMedia();
      rendrePermissions();
    },
  };
}

const consentKeys = (): readonly string[] => Object.keys(window.localStorage).filter((key) => key.startsWith(CONSENT_PREFIX));

describe('l’accord de transcrire ma voix, tel que le navigateur le remet au contrôleur (#25691)', () => {
  const poses: RendreGlobal[] = [];
  const micro = (): Probe => {
    const probe = grantedMicrophone();
    poses.push(probe.rendre);
    return probe;
  };
  beforeAll(() => ensureHappyDomRegistered());
  afterEach(() => poses.splice(0).forEach((rendre) => rendre()));
  afterAll(() => {
    consentKeys().forEach((key) => window.localStorage.removeItem(key));
    releaseHappyDomIfRegistered();
  });

  test('micro accordé par le navigateur, accord absent : « jamais demandée », la plaque se posera', async () => {
    micro();
    const deps = browserCaptionsDeps();
    await deps.permissionKnown;
    expect(deps.permission?.()).toBe('notDetermined');
  });

  test('« Transcrire » : accordée, retenue pour le prochain appel, et aucun second flux micro n’est ouvert', async () => {
    const probe = micro();
    const deps = browserCaptionsDeps();
    expect(await deps.requestPermission?.()).toBe('authorized');
    expect(probe.opened()).toBe(0);
    expect(consentKeys()).toHaveLength(1);
    expect(browserCaptionsDeps().permission?.()).toBe('authorized');
  });

  test('retiré depuis les réglages : le contrôleur d’un appel en cours l’apprend, et l’accord n’est plus lu (#26037)', async () => {
    const deps = browserCaptionsDeps();
    await deps.requestPermission?.();
    let heard = 0;
    const unwatch = deps.watchWithdrawal?.(() => void (heard += 1));
    withdrawTranscriptionConsent({ storage: transcriptionConsentStorage(), scope: transcriptionConsentScope() });
    unwatch?.();
    expect(heard).toBe(1);
    expect(deps.permission?.()).toBe('notDetermined');
  });
});
