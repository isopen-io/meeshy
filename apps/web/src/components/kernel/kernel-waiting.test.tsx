import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import type { KernelCodeKind } from '@/lib/kernel/kernel-wire';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, FOLDER_CODE, kernelBench, settle, type KernelBench } from '@/test-support/kernel-bench';

import { KernelFolderDoor } from './kernel-folder-door';
import { KernelTextProvider } from './kernel-parts';
import { KernelThreshold, useKernelThreshold } from './kernel-threshold';

const STATUS = '/api/v1/me/kernel';
const START = `${STATUS}/unlock/start`;
const DIGITS = '582916';
const CURRENT = 'Une autre ouverture est déjà en cours. Réessaie un peu plus tard.';
const LANGUAGES: readonly InterfaceLanguage[] = ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'];

const mounter = createActMounter();
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await Promise.all(LANGUAGES.map(loadKernelCatalog));
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

function Threshold({ vault }: { readonly vault: KernelVault }) {
  const state = useKernelThreshold(vault);
  return (
    <KernelThreshold state={state} waiting={0} names={['lea']} sendPasswordLink={async () => true} onLeave={() => undefined}>
      {() => <p data-open>ouvert</p>}
    </KernelThreshold>
  );
}

/** Un Kernel fermé, dont la porte est à l'écran ; `folder` : ouvert, devant la porte d'un dossier. */
async function door({ kind = 'alphanumeric', language = 'fr', folder = false }: { readonly kind?: KernelCodeKind; readonly language?: InterfaceLanguage; readonly folder?: boolean } = {}) {
  const bench = await kernelBench();
  const code = kind === 'digits' ? DIGITS : CODE;
  await bench.vault.create(code, kind);
  if (folder) await bench.vault.setOwnCode(FOLDER_CODE, 'VIDEO');
  else await bench.vault.lock();
  const host = await mounter.mount(<KernelTextProvider value={kernelTextOf(language)}>{folder ? <KernelFolderDoor vault={bench.vault} category="VIDEO" /> : <Threshold vault={bench.vault} />}</KernelTextProvider>);
  const until = async (fact: string, holds: () => boolean): Promise<void> => {
    for (let turn = 0; turn < 600 && !holds(); turn += 1) await act(() => settle(5));
    if (!holds()) throw new Error(`jamais vu : ${fact} — ${host.textContent}`);
  };
  const said = (): string => (host.querySelector('[role="alert"]')?.textContent ?? '').replaceAll('\u00a0', ' ');
  const says = (phrase: string): Promise<void> => until(phrase, () => said() === phrase);
  const type = async (typed: string): Promise<void> => {
    await until('le champ du code', () => host.querySelector('[data-kernel-code-form] input') !== null);
    mounter.type(host, '[data-kernel-code-form] input', typed);
    await act(async () => void host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  };
  const starts = (): number => bench.gateway.paths().filter((path) => path === 'POST /unlock/start').length;
  /** La passerelle refuse la prochaine ouverture : la place est prise. */
  const taken = (details: Readonly<Record<string, unknown>>): void =>
    bench.gateway.answer(START, () => {
      bench.gateway.restore();
      return bench.gateway.refuse(409, 'KERNEL_ATTEMPT_IN_PROGRESS', details);
    });
  return { ...bench, host, until, said, says, type, starts, taken };
}

const inMs = ({ now }: Pick<KernelBench, 'now'>, ms: number): string => new Date(now() + ms).toISOString();

describe('une ouverture est déjà en cours : la porte dit dans combien de temps (#26664)', () => {
  test('le temps restant décroît, puis le code se tape de nouveau, sans rechargement', async () => {
    const d = await door();
    d.taken({ retryAt: inMs(d, 90_000) });
    await d.type(CODE);
    await d.says('Une ouverture précédente n’est pas terminée. Réessaie dans 2 minutes.');
    const asked = d.starts();
    await d.type(CODE);
    expect(d.starts()).toBe(asked);
    d.advance(40_000);
    await d.says('Une ouverture précédente n’est pas terminée. Réessaie dans 1 minute.');
    d.advance(50_000);
    await d.says('');
    await d.type(CODE);
    await d.until('le Kernel ouvert', () => d.host.querySelector('[data-open]') !== null);
  });

  for (const [what, details] of [['absent', {}], ['nul', { retryAt: null }], ['illisible', { retryAt: 'bientôt' }], ['passé', { retryAt: '2026-12-24T09:59:59Z' }]] as const) {
    test(`un délai ${what} garde le texte d’avant, et le code se retape aussitôt`, async () => {
      const d = await door();
      d.taken(details);
      await d.type(CODE);
      await d.says(CURRENT);
      await d.type(CODE);
      await d.until('le Kernel ouvert', () => d.host.querySelector('[data-open]') !== null);
    });
  }

  test('au pavé, aucune touche ne compte tant que l’heure n’est pas venue, et le lecteur d’écran ne lit pas « vérification »', async () => {
    const d = await door({ kind: 'digits' });
    const press = (key: string): Promise<void> => mounter.click(d.host.querySelector(`[data-kernel-key="${key}"]`));
    const dots = (): string | undefined => d.host.querySelector<HTMLElement>('[data-kernel-dots]')?.dataset.kernelDots;
    const inert = (): readonly (string | null)[] => [...new Set([...d.host.querySelectorAll('[data-kernel-key]')].map((key) => key.getAttribute('aria-disabled')))];
    await d.until('le pavé', () => d.host.querySelector('[data-kernel-key]') !== null);
    d.taken({ retryAt: inMs(d, 60_000) });
    for (const digit of DIGITS) await press(digit);
    await d.says('Une ouverture précédente n’est pas terminée. Réessaie dans 1 minute.');
    expect(inert()).toEqual(['true']);
    await press('5');
    expect(dots()).toBe('0');
    expect(d.host.querySelector('[role="group"] [role="status"]')?.textContent).toBe(kernelTextOf('fr').count('kernel.pin.count', 0));
    expect(d.host.querySelector('.kernel-wave')).toBeNull();
    d.advance(60_000);
    await d.until('les touches rendues', () => inert()[0] === 'false');
    await press('5');
    expect(dots()).toBe('1');
  });

  /** Ce que l'état dit après le refus : la même heure, ou rien, sa lecture ayant échoué. */
  const STATES = [
    ['servie par l’état', (d: Awaited<ReturnType<typeof door>>, unlockRetryAt: string) => () => {
      const { data } = JSON.parse(new TextDecoder().decode(d.gateway.respond({ method: 'GET', path: STATUS }).body)) as { readonly data: object };
      return d.gateway.ok({ ...data, unlockRetryAt });
    }],
    ['apprise du refus, l’état ne se lisant plus', (d: Awaited<ReturnType<typeof door>>) => () => d.gateway.refuse(500, 'INTERNAL_ERROR')],
  ] as const;
  for (const [what, stateOf] of STATES) test(`après des ouvertures interrompues, la pause s’affiche, ${what}, et la porte revient à l’heure dite`, async () => {
    const d = await door();
    const retryAt = inMs(d, 300_000);
    d.gateway.answer(START, () => {
      d.gateway.restore();
      d.gateway.answer(STATUS, stateOf(d, retryAt));
      return d.gateway.refuse(409, 'KERNEL_ATTEMPT_IN_PROGRESS', { retryAt, reason: 'interrupted' });
    });
    await d.type(CODE);
    await d.until('la pause', () => (d.host.textContent ?? '').includes(kernelTextOf('fr').say('kernel.pause.interrupted')));
    expect(d.host.querySelector('[role="timer"]')?.textContent).toBe('5:00');
    d.gateway.restore();
    d.advance(300_000);
    await d.type(CODE);
    await d.until('le Kernel ouvert', () => d.host.querySelector('[data-open]') !== null);
  });

  test('à la porte d’un dossier, le Kernel reste ouvert et la porte dit pourquoi', async () => {
    const d = await door({ folder: true });
    await d.until('la bascule', () => d.host.querySelector('[data-kernel-action="code-kind"]') !== null);
    await mounter.click(d.host.querySelector('[data-kernel-action="code-kind"]'));
    d.taken({ retryAt: inMs(d, 7_200_000), reason: 'interrupted' });
    await d.type(FOLDER_CODE);
    await d.says('Plusieurs ouvertures ont été interrompues. Réessaie dans 2 heures.');
    expect(d.vault.store.getState().phase.kind).toBe('open');
  });

  test('le champ renvoie à la phrase, dans les sept langues', async () => {
    const said = await LANGUAGES.reduce<Promise<readonly string[]>>(async (before, language) => {
      const found = await before;
      const d = await door({ language });
      d.taken({ retryAt: inMs(d, 90_000) });
      await d.type(CODE);
      await d.until('la phrase', () => /2|٢/.test(d.said()) || d.said().includes('دقيق'));
      const alert = d.host.querySelector('[role="alert"]');
      expect(d.host.querySelector('[data-kernel-code-form] input')?.getAttribute('aria-describedby')).toContain(alert?.id ?? 'sans nom');
      expect(d.said()).not.toMatch(/\{\d\}/);
      return [...found, d.said()];
    }, Promise.resolve([]));
    expect(new Set(said).size).toBe(LANGUAGES.length);
  }, 60_000);
});
