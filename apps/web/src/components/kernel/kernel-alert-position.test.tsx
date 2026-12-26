import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import type { KernelAlertPositionSource } from '@/lib/kernel/kernel-alert-position';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, kernelBench, settle } from '@/test-support/kernel-bench';

import { KernelAlertPosition } from './kernel-alert-position';
import { KernelLocked } from './kernel-gate';
import { KernelTextProvider } from './kernel-parts';

const mounter = createActMounter();
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

const SOURCE: KernelAlertPositionSource = { known: () => null, prepare: async () => undefined, authorize: async () => true, isRefused: async () => false, forget: () => undefined };
const open = async (position: Partial<KernelAlertPositionSource>, alertPosition?: boolean) => {
  const bench = await kernelBench({ position: { ...SOURCE, ...position }, ...(alertPosition === undefined ? {} : { alertPosition }) });
  await bench.vault.create(CODE, 'alphanumeric');
  return bench;
};
const show = (node: React.ReactNode) => mounter.mount(<KernelTextProvider value={kernelTextOf('fr')}>{node}</KernelTextProvider>);
const waits = async (fact: string, holds: () => boolean): Promise<void> => {
  for (let turn = 0; turn < 400 && !holds(); turn += 1) await act(() => settle(5));
  if (!holds()) throw new Error(`jamais vu : ${fact}`);
};

describe('« Position dans les alertes » dans les réglages (#26500)', () => {
  test('éteinte par défaut, avec les mots des apps ; l’allumer l’allume', async () => {
    const { vault } = await open({}, false);
    const host = await show(<KernelAlertPosition vault={vault} />);
    const toggle = () => host.querySelector<HTMLButtonElement>('[role="switch"]');
    expect([toggle()?.textContent, toggle()?.getAttribute('aria-checked')]).toEqual(['Position dans les alertes', 'false']);
    expect(host.textContent).toContain('Précise au mètre, elle reste dans tes courriels d’alerte.');
    await mounter.click(toggle());
    await waits('allumée', () => toggle()?.getAttribute('aria-checked') === 'true' && toggle()?.disabled === false);
  });

  test('un refus du navigateur la laisse éteinte et le dit', async () => {
    const { vault } = await open({ authorize: async () => false }, false);
    const host = await show(<KernelAlertPosition vault={vault} />);
    await mounter.click(host.querySelector('[role="switch"]'));
    await waits('le refus', () => host.querySelector('[role="alert"]')?.textContent === 'Position non autorisée');
    expect(host.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
  });

  test('consentie ailleurs mais refusée par ce navigateur, elle le dit', async () => {
    const { vault } = await open({ isRefused: async () => true }, true);
    const host = await show(<KernelAlertPosition vault={vault} />);
    await waits('le refus', () => host.textContent?.includes('Position non autorisée') === true);
  });

  test('une passerelle qui ne la connaît pas n’en montre rien', async () => {
    const { vault } = await open({});
    expect((await show(<KernelAlertPosition vault={vault} />)).textContent).toBe('');
  });

  test('le pavé qui paraît prépare la position, sans rien demander', async () => {
    const prepared: string[] = [];
    const { vault } = await open({ prepare: async () => void prepared.push('mesure') }, true);
    await vault.lock();
    const { phase } = vault.store.getState();
    if (phase.kind !== 'locked') throw new Error('attendu fermé');
    await show(<KernelLocked vault={vault} info={phase.info} waiting={0} />);
    expect(prepared).toEqual(['mesure']);
  });
});
