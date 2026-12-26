import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, kernelBench } from '@/test-support/kernel-bench';

import { KernelJournal } from './kernel-journal';
import { KernelTextProvider } from './kernel-parts';

const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

const row = (kind: string, success: boolean, at: string) => ({ kind, success, at, device: 'Chrome · macOS', location: 'Douala, CM', ip: '10.0.x.x' });

async function shown(rows: readonly unknown[]) {
  const bench = await kernelBench();
  await bench.vault.create(CODE, 'alphanumeric');
  bench.gateway.answer(meEndpoints.kernelAttempts, () => bench.gateway.ok(rows));
  const host = await mounter.mount(<KernelTextProvider value={kernelTextOf('fr')}><KernelJournal vault={bench.vault} /></KernelTextProvider>);
  await mounter.settleUntil(() => host.querySelector('[data-kernel-attempt]') !== null, 'le journal se lit');
  return { bench, lines: [...host.querySelectorAll('[data-kernel-attempt]')] };
}

describe('le journal du Kernel (#26548)', () => {
  test('chaque ligne dit ce qui s’est passé, quand, où et depuis quel appareil', async () => {
    const { lines } = await shown([
      row('KERNEL_DEPOSIT_SETTING_CHANGED', true, '2026-12-24T09:30:00.000Z'),
      row('KERNEL_INTERRUPTED_NOTICE', true, '2026-12-24T09:20:00.000Z'),
      row('KERNEL_UNLOCK_FAILED', false, '2026-12-24T09:10:00.000Z'),
    ]);
    expect(lines.map((line) => line.querySelector('[data-kernel-attempt-name]')?.textContent)).toEqual(['Changement du réglage d’ajout', 'Avis envoyé : ouvertures interrompues', 'Code incorrect']);
    expect(lines.map((line) => line.getAttribute('data-kernel-attempt'))).toEqual(['succeeded', 'notice', 'failed']);
    expect(lines[0]?.querySelector('time')?.getAttribute('datetime')).toBe('2026-12-24T09:30:00.000Z');
    expect(lines[0]?.textContent).toContain('Douala, CM · 10.0.x.x · Chrome · macOS');
  });

  test('l’issue que seule l’icône montre se lit aussi, et un avis envoyé n’en a pas', async () => {
    const { lines } = await shown([row('KERNEL_UNLOCKED', true, '2026-12-24T09:30:00.000Z'), row('KERNEL_UNLOCK_FAILED', false, '2026-12-24T09:20:00.000Z'), row('KERNEL_INTERRUPTED_NOTICE', true, '2026-12-24T09:10:00.000Z')]);
    expect(lines.map((line) => line.querySelector('.sr-only')?.textContent ?? null)).toEqual(['Réussie', 'Échouée', null]);
  });

  test('le web demande tout le journal, et reste compris d’une passerelle qui ne connaît que les ouvertures interrompues', async () => {
    const { bench } = await shown([row('KERNEL_CREATED', true, '2026-12-24T09:30:00.000Z')]);
    const asked = bench.gateway.seen.map(({ path }) => new URL(path, 'https://kernel.test')).find(({ pathname }) => pathname === meEndpoints.kernelAttempts);
    expect(asked?.searchParams.get('all')).toBe('1');
    expect(asked?.searchParams.get('interrupted')).toBe('1');
  });
});
