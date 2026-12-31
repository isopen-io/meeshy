import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { act } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { kernelIncoming } from '@/lib/kernel/kernel-incoming';
import { createKernelSession } from '@/lib/kernel/kernel-session';
import { clearFeedbackPill } from '@/lib/view/feedback-pill';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, FOLDER_CODE, kernelBench, secretFile, settle } from '@/test-support/kernel-bench';

import { KernelScreen } from './kernel-screen';

/**
 * #26812 — CE QU'ON CHOISIT PARAÎT AU MOMENT DU CHOIX, avant que l'appareil
 * l'ait lu : une ligne par fichier et son cercle, puis sa vignette.
 */
const mounter = createActMounter();
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
afterEach(() => {
  clearFeedbackPill();
  return mounter.unmountAll();
});
afterAll(() => releaseHappyDomIfRegistered());

/** Un Kernel ouvert dont chaque lecture attend `finish(nom)` ou `refuse(nom)`. */
async function opened() {
  const bench = await kernelBench();
  await bench.vault.create(CODE, 'alphanumeric');
  const session = createKernelSession({ createVault: () => bench.vault, identity: () => 'u:lea', watchIdentity: () => () => undefined, watchState: () => () => undefined, document, window });
  const reads = new Map<string, { readonly done: () => void; readonly failed: () => void }>();
  const host = await mounter.mount(
    <KernelScreen
      session={session}
      account="u:lea"
      text={kernelTextOf('fr')}
      names={['lea']}
      sendPasswordLink={async () => true}
      onLeave={() => undefined}
      onOpenLink={() => undefined}
      onOpenConversation={() => undefined}
      readFile={async (file) => {
        await new Promise<void>((done, failed) => reads.set(file.name, { done, failed: () => failed(new Error('illisible')) }));
        return kernelIncoming({ source: file, name: file.name, mimeType: file.type });
      }}
    />,
  );
  const until = async (fact: string, holds: () => boolean): Promise<void> => {
    for (let turn = 0; turn < 400 && !holds(); turn += 1) await act(() => settle(5));
    if (!holds()) throw new Error(`jamais vu : ${fact} — ${host.textContent}`);
  };
  await until('l’accueil', () => host.querySelector('[data-kernel-home]') !== null);
  const choose = (names: readonly string[]): Promise<void> => {
    const picker = host.querySelector<HTMLInputElement>('[data-kernel-picker]');
    Object.defineProperty(picker, 'files', { value: names.map((name) => new File([name], name, { type: 'text/plain' })), configurable: true });
    return act(async () => void picker?.dispatchEvent(new Event('change', { bubbles: true })));
  };
  const rows = () => [...host.querySelectorAll('[data-kernel-adding="reading"]')];
  const kept = () => (bench.vault.store.getState().library.entries.DOCUMENT ?? []).map(({ manifest }) => manifest.name);
  return {
    ...bench,
    session,
    host,
    until,
    choose,
    rows,
    kept,
    started: () => [...reads.keys()],
    finish: (name: string) => act(async () => reads.get(name)?.done()),
    refuse: (name: string) => act(async () => reads.get(name)?.failed()),
  };
}

test('chaque fichier choisi a sa ligne et son cercle aussitôt ; trois se lisent à la fois', async () => {
  const s = await opened();
  await s.choose(['a.txt', 'b.txt', 'c.txt', 'd.txt']);
  expect(s.rows().map((row) => row.textContent)).toEqual(['a.txt', 'b.txt', 'c.txt', 'd.txt'].map((name) => `${name}Préparation`));
  expect(s.rows().every((row) => row.querySelector('[data-kit-progress-ring][data-form="indeterminate"]') !== null)).toBe(true);
  expect(s.host.querySelector('[data-kernel-home]')?.getAttribute('data-kernel-home')).toBe('DOCUMENT');
  expect(s.started()).toEqual(['a.txt', 'b.txt', 'c.txt']);
  await s.finish('b.txt');
  expect(s.started()).toEqual(['a.txt', 'b.txt', 'c.txt', 'd.txt']);
});

test('lus dans le désordre, ils se rangent dans l’ordre du choix, et leurs lignes d’attente s’en vont', async () => {
  const s = await opened();
  const order: string[] = [];
  const stop = s.session.adding.store.subscribe((list) => list.forEach(({ incoming }) => order.includes(incoming.name) || order.push(incoming.name)));
  await s.choose(['a.txt', 'b.txt', 'c.txt']);
  await s.finish('c.txt');
  await s.finish('b.txt');
  await s.finish('a.txt');
  await s.until('tout rangé', () => s.kept().length === 3);
  stop();
  expect(order).toEqual(['a.txt', 'b.txt', 'c.txt']);
  expect(s.rows()).toEqual([]);
});

test('un fichier que l’appareil ne rend pas le dit, et les autres se rangent', async () => {
  const s = await opened();
  await s.choose(['a.txt', 'b.txt']);
  await s.refuse('a.txt');
  await s.finish('b.txt');
  await s.until('le second rangé', () => s.kept().length === 1);
  expect(s.kept()).toEqual(['b.txt']);
  expect(s.rows()).toEqual([]);
  expect(s.host.querySelector('[role="alert"]')?.textContent).toBe('Une erreur est survenue. Réessaie.');
});

test('le Kernel refermé pendant la lecture compte déjà ce qu’on vient de choisir', async () => {
  const s = await opened();
  await s.choose(['a.txt', 'b.txt']);
  await act(async () => s.vault.lock());
  await s.until('le compte', () => (s.host.textContent ?? '').replaceAll('\u00a0', ' ').includes('2 fichiers à ranger dès l’ouverture.'));
  expect(s.host.textContent).not.toContain('a.txt');
});

test('ce qui attend son dossier montre sa vignette', async () => {
  const s = await opened();
  await act(async () => {
    await s.vault.setOwnCode(FOLDER_CODE, 'VIDEO');
    await s.vault.lock();
    await s.vault.unlock(CODE);
  });
  await act(async () => s.session.adding.add([secretFile({ name: 'plage.mov', mimeType: 'video/quicktime' })], 'u:lea'));
  await s.until('en attente', () => s.host.querySelector('[data-kernel-adding="waiting"]') !== null);
  expect(s.host.querySelector('[data-kernel-adding="waiting"] img')?.getAttribute('src')).toMatch(/^blob:/);
});

test('l’écran quitté, ce qui n’était pas commencé ne se lit plus', async () => {
  const s = await opened();
  await s.choose(['a.txt', 'b.txt', 'c.txt', 'd.txt']);
  await mounter.unmountAll();
  await s.finish('a.txt');
  expect(s.started()).toEqual(['a.txt', 'b.txt', 'c.txt']);
  expect(s.session.adding.store.getState()).toEqual([]);
});
