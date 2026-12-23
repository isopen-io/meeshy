import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { SECTION_BRAND_INK } from '@/components/grouped-section';
import { browserTranscriptionConsent, retainedTranscriptionConsent, transcriptionPermissionRoute } from '@/lib/calls/call-transcription-permission';
import { transcriptionConsentScope } from '@/lib/calls/call-transcription-consent-scope';
import { loadCircleNotifyCatalog } from '@/lib/i18n-circle-notify-catalog';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { PrivacySection } from './settings-sections';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadCircleNotifyCatalog('fr');
});

afterEach(() => {
  unmountAll();
  globalThis.localStorage.clear();
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const storage = () => globalThis.localStorage;
const scope = () => transcriptionConsentScope();
const give = () => browserTranscriptionConsent({ storage: storage(), scope: scope() }).request();
const withdraw = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('[data-call-transcription-withdraw]');
const row = (host: HTMLElement) => host.querySelector('[data-call-transcription-consent]');
const afterExit = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, LAYER_MOTION_MS + 40)));
const mountSection = () => mount(<PrivacySection language="fr" view={{ kind: 'loading' }} disabled onToggle={() => undefined} onRetry={() => undefined} />);

describe('Confidentialité › Appels › retirer l’accord de transcrire ma voix (#25709)', () => {
  test('sans accord retenu, la ligne est absente', async () => {
    const host = await mountSection();
    expect(withdraw(host)).toBeNull();
    expect(host.querySelector('[data-call-transcription-consent]')).toBeNull();
  });

  test('accord donné, retiré : la ligne sort en fondu, l’appel en cours est prévenu et la plaque se repose', async () => {
    await give();
    const host = await mountSection();
    let heard = 0;
    const unwatch = browserTranscriptionConsent({ storage: storage(), scope: scope() }).watch(() => void (heard += 1));
    const button = withdraw(host);
    expect(button?.textContent).toBe('Retirer');
    expect(row(host)?.textContent).toContain('Transcrire ma voix en appel');
    await click(button);
    unwatch();
    expect(heard).toBe(1);
    expect(retainedTranscriptionConsent({ storage: storage(), scope: scope() })).toBe(false);
    expect(row(host)?.hasAttribute('data-leaving')).toBe(true);
    await afterExit();
    expect(row(host)).toBeNull();
    const next = browserTranscriptionConsent({ storage: storage(), scope: scope() });
    expect(transcriptionPermissionRoute({ permission: next.read(), localPanelOpen: false, supported: true })).toBe('askInPlaque');
  });

  test('« Retirer » porte l’encre de marque des actions de rangée, jamais une couleur inline invalide', async () => {
    await give();
    const button = withdraw(await mountSection());
    expect(button?.className).toContain(SECTION_BRAND_INK);
    expect(button?.style.color).toBe('');
  });

  test('réglage de l’appareil : présent même sans préférences de compte', async () => {
    await give();
    const host = await mount(<PrivacySection language="fr" view={{ kind: 'error' }} disabled onToggle={() => undefined} onRetry={() => undefined} />);
    expect(withdraw(host)).not.toBeNull();
  });
});
