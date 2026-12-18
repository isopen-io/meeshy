import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { HIDE_IP_STORAGE_KEY, readHideIpAddress, writeHideIpAddress } from '@/lib/calls/call-address-privacy';
import { loadCircleNotifyCatalog } from '@/lib/i18n-circle-notify-catalog';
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
  writeHideIpAddress(false);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const row = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('[data-setting="hideIPAddress"]');
const mountSection = (view: Parameters<typeof PrivacySection>[0]['view']) =>
  mount(<PrivacySection language="fr" view={view} disabled onToggle={() => undefined} onRetry={() => undefined} />);

describe('Confidentialité › Appels › Masquer mon adresse IP (#11507)', () => {
  test('la rangée d’iOS : coupée par défaut, son titre, AUCUNE légende au repos, la réponse derrière le (i)', async () => {
    const host = await mountSection({ kind: 'loading' });
    const switchRow = row(host)?.parentElement;
    expect(row(host)?.getAttribute('aria-checked')).toBe('false');
    expect(row(host)?.getAttribute('aria-label')).toBe('Masquer mon adresse IP');
    expect(switchRow?.querySelector('[data-row-caption]')).toBeNull();
    expect(switchRow?.querySelector('[aria-label="Que fait « Masquer mon adresse IP » ?"]')).not.toBeNull();
    expect(switchRow?.textContent).toContain('Vos appels passent par un relais Meeshy : votre correspondant ne voit pas votre adresse IP. La connexion peut être un peu plus lente. Ce réglage vaut pour cet appareil.');
  });

  test('c’est un réglage de l’appareil : il marche même hors ligne ou sans préférences de compte', async () => {
    const host = await mountSection({ kind: 'error' });
    expect(row(host)?.disabled).toBe(false);
    await click(row(host));
    expect(row(host)?.getAttribute('aria-checked')).toBe('true');
    expect(readHideIpAddress()).toBe(true);
  });

  test('la préférence est relue au rechargement de l’écran', async () => {
    writeHideIpAddress(true);
    const host = await mountSection({ kind: 'loading' });
    expect(row(host)?.getAttribute('aria-checked')).toBe('true');
    await click(row(host));
    expect(readHideIpAddress()).toBe(false);
    expect(HIDE_IP_STORAGE_KEY).toBe('me.meeshy.calls.hideIPAddress');
  });
});
