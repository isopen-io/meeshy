import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
import { describe, expect, test } from 'bun:test';

import type { SharedLocationFix } from '@/lib/shared-locations/shared-location-sending';
import { CODE, kernelBench } from '@/test-support/kernel-bench';

import { ALERT_POSITION_FRESH_MS, createKernelAlertPosition } from './kernel-alert-position';

const HERE: SharedLocationFix = { latitude: 48.85, longitude: 2.35, accuracy: 12 };
type Permission = 'granted' | 'prompt' | 'denied';

/** Un navigateur : sa permission, ce que la personne répond à sa question, et chaque mesure demandée. */
function browser(permission: Permission, options: { readonly answers?: Permission; readonly fix?: SharedLocationFix | null } = {}) {
  let clock = 0;
  const seen = { permission, measures: 0 };
  const source = createKernelAlertPosition({
    permission: async () => seen.permission,
    fixes: {
      isGranted: async () => seen.permission === 'granted',
      currentFix: async () => {
        seen.measures += 1;
        seen.permission = options.answers ?? seen.permission;
        if (seen.permission === 'denied') return { kind: 'denied' };
        const fix = options.fix === undefined ? HERE : options.fix;
        return fix === null ? { kind: 'unavailable' } : { kind: 'fix', fix };
      },
    },
    now: () => clock,
  });
  return { source, seen, advance: (ms: number) => void (clock += ms) };
}

const vaultOf = async (consent: boolean | undefined, source: ReturnType<typeof browser>['source']) => {
  const bench = await kernelBench({ position: source, ...(consent === undefined ? {} : { alertPosition: consent }) });
  await bench.vault.create(CODE, 'alphanumeric');
  await bench.vault.lock();
  bench.gateway.seen.length = 0;
  return bench;
};
type Bench = Awaited<ReturnType<typeof kernelBench>>;
const CONCLUSIONS: readonly string[] = [meEndpoints.kernelUnlockAbort, meEndpoints.kernelUnlockFinish];
const carried = ({ gateway }: Bench): readonly unknown[] => gateway.seen.filter(({ path }) => CONCLUSIONS.includes(path)).map(({ json }) => json?.position);
const told = ({ gateway }: Bench): readonly unknown[] => gateway.seen.filter(({ path }) => path === meEndpoints.kernelAlertPosition).map(({ json }) => json);

describe('la position dans les alertes (#26500)', () => {
  test('consentie et déjà connue, chaque essai la porte, raté comme réussi, sans rien mesurer', async () => {
    const { source, seen } = browser('granted');
    const bench = await vaultOf(true, source);
    await source.prepare();
    await bench.vault.unlock('mauvais-code-1');
    await bench.vault.unlock(CODE);
    expect([carried(bench), seen.measures]).toEqual([[HERE, HERE], 1]);
  });

  test('sans accord servi, ou sans position connue depuis moins de cinq minutes, rien ne part', async () => {
    for (const consent of [false, undefined]) {
      const { source } = browser('granted');
      const bench = await vaultOf(consent, source);
      await source.prepare();
      await bench.vault.unlock('mauvais-code-1');
      expect(carried(bench)).toEqual([undefined]);
    }
    const { source, advance, seen } = browser('granted');
    const bench = await vaultOf(true, source);
    await bench.vault.unlock('mauvais-code-1');
    await source.prepare();
    advance(ALERT_POSITION_FRESH_MS + 1);
    await bench.vault.unlock('mauvais-code-2');
    expect([carried(bench), seen.measures]).toEqual([[undefined, undefined], 1]);
  });

  test('un essai n’attend pas la mesure en cours', async () => {
    const { source } = browser('granted');
    const slow = { ...source, prepare: () => new Promise<void>(() => undefined) };
    const bench = await vaultOf(true, slow);
    bench.vault.prepareAttempt();
    expect((await bench.vault.unlock(CODE)).kind).toBe('opened');
    expect(carried(bench)).toEqual([undefined]);
  });

  test('le pavé mesure à l’avance avec l’accord et la permission, et ne la demande jamais', async () => {
    for (const [permission, consent, measures] of [['granted', true, 1], ['granted', false, 0], ['prompt', true, 0], ['denied', true, 0]] as const) {
      const { source, seen } = browser(permission);
      const bench = await vaultOf(consent, source);
      bench.vault.prepareAttempt();
      await Promise.resolve();
      expect([permission, consent, seen.measures]).toEqual([permission, consent, measures]);
    }
  });

  test('l’allumer demande la permission, puis le dit à la passerelle', async () => {
    const { source, seen } = browser('prompt', { answers: 'granted' });
    const bench = await vaultOf(false, source);
    await bench.vault.unlock(CODE);
    expect([seen.measures, await bench.vault.setAlertPosition(true)]).toEqual([0, null]);
    expect([told(bench), bench.vault.store.getState().status?.alertPosition]).toEqual([[{ enabled: true }], true]);
  });

  test('un refus se dit et ne change rien sur le compte ; l’éteindre ne demande rien', async () => {
    const refused = browser('prompt', { answers: 'denied' });
    const off = await vaultOf(false, refused.source);
    await off.vault.unlock(CODE);
    expect([await off.vault.setAlertPosition(true), told(off), off.vault.store.getState().status?.alertPosition]).toEqual(['position-refused', [], false]);
    const denied = browser('denied');
    const on = await vaultOf(true, denied.source);
    await on.vault.unlock(CODE);
    expect([await on.vault.setAlertPosition(false), told(on), denied.seen.measures]).toEqual([null, [{ enabled: false }], 0]);
  });

  test('éteinte, elle l’est aussitôt : une relecture qui échoue ne la rallume pas', async () => {
    const { source } = browser('granted');
    const bench = await vaultOf(true, source);
    await bench.vault.unlock(CODE);
    bench.gateway.answer(meEndpoints.kernel, () => bench.gateway.refuse(502, 'BAD_GATEWAY'));
    expect([await bench.vault.setAlertPosition(false), bench.vault.store.getState().status?.alertPosition]).toEqual([null, false]);
  });

  test('la mesure s’oublie dès que l’autorisation est retirée, que le réglage s’éteint ou que le Kernel se referme', async () => {
    const withdrawn = browser('granted');
    await withdrawn.source.prepare();
    expect(withdrawn.source.known()).toEqual(HERE);
    withdrawn.seen.permission = 'denied';
    await withdrawn.source.prepare();
    expect(withdrawn.source.known()).toBeNull();
    for (const end of [(vault: Bench['vault']) => vault.setAlertPosition(false), (vault: Bench['vault']) => vault.leave(), (vault: Bench['vault']) => vault.retire()]) {
      const { source } = browser('granted');
      const bench = await vaultOf(true, source);
      await bench.vault.unlock(CODE);
      await source.prepare();
      await end(bench.vault);
      expect(source.known()).toBeNull();
    }
  });

  test('une mesure en route quand on l’oublie ne revient pas', async () => {
    const { source } = browser('granted');
    const measuring = source.prepare();
    source.forget();
    await measuring;
    expect(source.known()).toBeNull();
  });

  test('une position accordée mais introuvable à l’instant n’est pas un refus', async () => {
    const { source } = browser('granted', { fix: null });
    expect([await source.authorize(), source.known(), await source.isRefused(), await browser('denied').source.isRefused()]).toEqual([true, null, false, true]);
  });
});
