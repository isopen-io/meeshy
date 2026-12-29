import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { act } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { kernelIncoming } from '@/lib/kernel/kernel-incoming';
import { createKernelSession } from '@/lib/kernel/kernel-session';
import { clearFeedbackPill, feedbackPillStore } from '@/lib/view/feedback-pill';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, kernelBench, secretFile, settle } from '@/test-support/kernel-bench';

import { KernelScreen } from './kernel-screen';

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

/** L'écran ouvert sur un Kernel qui tient déjà « port » ; `readFile` : la lecture d'un fichier choisi. */
async function opened(readFile: (file: File) => Promise<unknown>) {
  const bench = await kernelBench();
  await bench.vault.create(CODE, 'alphanumeric');
  await bench.vault.library.add(secretFile({ text: 'port' }));
  const session = createKernelSession({ createVault: () => bench.vault, identity: () => 'u:lea', watchIdentity: () => () => undefined, watchState: () => () => undefined, document, window });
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
        await readFile(file);
        return kernelIncoming({ source: file, name: file.name, mimeType: file.type });
      }}
    />,
  );
  const until = async (fact: string, holds: () => boolean): Promise<void> => {
    for (let turn = 0; turn < 400 && !holds(); turn += 1) await act(() => settle(5));
    if (!holds()) throw new Error(`jamais vu : ${fact} — ${host.textContent}`);
  };
  const choose = (files: readonly File[]): Promise<void> => {
    const picker = host.querySelector<HTMLInputElement>('[data-kernel-picker]');
    Object.defineProperty(picker, 'files', { value: files, configurable: true });
    return act(async () => void picker?.dispatchEvent(new Event('change', { bubbles: true })));
  };
  return { ...bench, session, until, choose };
}

const said = (): string | undefined => feedbackPillStore.getState().current?.message;

/** Deux fichiers choisis : « copie.pdf » est trouvé déjà là, « dune.txt » se lit jusqu'à `arrive`. `isSlow` : relu, le premier n'arrive qu'après le second. */
async function foundThenReading(isSlow = false) {
  let arrive = (): void => undefined;
  let reread = (): void => undefined;
  const second = new Promise<void>((resolve) => (arrive = resolve));
  const again = new Promise<void>((resolve) => (reread = resolve));
  let copies = 0;
  const s = await opened(async (file) => {
    if (file.name === 'dune.txt') return second;
    copies += 1;
    return isSlow && copies === 2 ? again : undefined;
  });
  let answered = 0;
  const stop = s.session.adding.store.subscribe((now, before) => {
    if (now.length < before.length) answered += 1;
  });
  await s.choose([new File(['port'], 'copie.pdf', { type: 'application/pdf' }), new File(['dune'], 'dune.txt', { type: 'text/plain' })]);
  await s.until('le premier fini', () => answered === 1);
  stop();
  const waiting = (): readonly string[] => s.session.adding.store.getState().map(({ incoming }) => incoming.name);
  const finish = async (): Promise<void> => {
    await act(async () => void (await s.vault.unlock(CODE)));
    arrive();
    if (isSlow) await s.until('le second rangé', () => s.gateway.items.size === 2 && waiting().length === 0);
    await act(() => settle(20));
    reread();
    await act(() => settle(20));
    await s.until('tout rangé', () => s.gateway.items.size === 2 && waiting().length === 0);
    await act(() => settle(50));
  };
  return { ...s, waiting, finish };
}

test('sorti du Kernel, un fichier trouvé là retourne dans la file ; retiré ailleurs depuis, il se garde (#26489)', async () => {
  const s = await foundThenReading();
  await act(async () => s.vault.lock());
  await s.until('redonné', () => s.waiting().length > 0);
  expect(s.waiting()).toEqual(['copie.pdf']);
  s.gateway.items.clear();
  await s.finish();
  expect((s.vault.store.getState().library.entries.DOCUMENT ?? []).map(({ manifest }) => manifest.name).toSorted()).toEqual(['copie.pdf', 'dune.txt']);
  expect(said()).toBeUndefined();
});

test('plusieurs fichiers choisis d’un geste : leur dossier ne se lit qu’une fois (#26631)', async () => {
  const s = await opened(async () => undefined);
  const listings = () => s.gateway.paths().filter((path) => path.startsWith('GET /items?')).length;
  await s.until('le dossier affiché', () => (s.vault.store.getState().library.entries.DOCUMENT?.length ?? 0) === 1 && s.vault.store.getState().library.listing.length === 0);
  const before = listings();
  await s.choose(['a', 'port', 'b', 'c'].map((text) => new File([text], `${text}.pdf`, { type: 'application/pdf' })));
  await s.until('les trois neufs rangés', () => s.gateway.items.size === 4 && s.session.adding.store.getState().length === 0);
  expect(listings() - before).toBe(1);
});

test('sorti du Kernel, un fichier trouvé là et resté là se redit, une fois cherché de nouveau (#26489)', async () => {
  const s = await foundThenReading(true);
  await act(async () => s.vault.lock());
  await act(() => settle(20));
  expect(said()).toBeUndefined();
  await s.finish();
  await s.until('dit', () => said() !== undefined);
  expect(said()).toBe('Gardé dans Documents · Déjà dans ton Kernel : 1');
});

test('sorti entre la réponse et son compte, le fichier retourne aussi dans la file (#26489)', async () => {
  const s = await opened(async () => undefined);
  const { library } = s.vault;
  const { add } = library;
  let exits = 0;
  Object.assign(library, {
    add: async (...asked: Parameters<typeof add>) => {
      const outcome = await add(...asked);
      if (exits > 0) return outcome;
      exits += 1;
      s.gateway.items.clear();
      s.vault.lock();
      return outcome;
    },
  });
  await s.choose([new File(['port'], 'copie.pdf', { type: 'application/pdf' })]);
  await s.until('redonné', () => exits === 1 && s.session.adding.store.getState().length === 1);
  await act(async () => void (await s.vault.unlock(CODE)));
  await s.until('gardé', () => s.gateway.items.size === 1 && s.session.adding.store.getState().length === 0);
  await act(() => settle(50));
  expect(said()).toBeUndefined();
});

test('l’écran quitté, un fichier trouvé là et jamais annoncé reste dans la file (#26489)', async () => {
  const s = await foundThenReading();
  await mounter.unmountAll();
  await settle(20);
  expect([s.waiting(), said()]).toEqual([['copie.pdf'], undefined]);
});
