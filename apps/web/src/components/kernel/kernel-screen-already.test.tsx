import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { act } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { kernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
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
  let who = 'u:lea';
  let changed = (): void => undefined;
  const session = createKernelSession({ createVault: () => bench.vault, identity: () => who, watchIdentity: (listener) => ((changed = listener), () => undefined), watchState: () => () => undefined, document, window });
  const show = () => mounter.mount(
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
  const host = await show();
  /** L'écran quitté, puis rouvert avec le code. */
  const reopen = async (): Promise<HTMLElement> => {
    await mounter.unmountAll();
    await settle(20);
    const again = await show();
    await act(async () => void (await bench.vault.unlock(CODE)));
    return again;
  };
  const become = (account: string): void => {
    who = account;
    changed();
  };
  const until = async (fact: string, holds: () => boolean): Promise<void> => {
    for (let turn = 0; turn < 400 && !holds(); turn += 1) await act(() => settle(5));
    if (!holds()) throw new Error(`jamais vu : ${fact} — ${host.textContent}`);
  };
  const choose = (files: readonly File[]): Promise<void> => {
    const picker = host.querySelector<HTMLInputElement>('[data-kernel-picker]');
    Object.defineProperty(picker, 'files', { value: files, configurable: true });
    return act(async () => void picker?.dispatchEvent(new Event('change', { bubbles: true })));
  };
  return { ...bench, session, until, choose, host, reopen, become };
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

/** Les fichiers choisis échouent une fois, puis se reprennent un à un. */
async function failedOnce(names: readonly string[], problem: KernelProblem = 'offline', readFile: (file: File) => Promise<unknown> = async () => undefined) {
  const s = await opened(readFile);
  const { library } = s.vault;
  const { add } = library;
  let failures = names.length;
  Object.assign(library, {
    add: async (...asked: Parameters<typeof add>) => {
      if (failures === 0) return add(...asked);
      failures -= 1;
      return { kept: false, problem };
    },
  });
  await s.choose(names.map((name) => new File(['port'], name, { type: 'application/pdf' })));
  const queue = () => s.session.adding.store.getState();
  await s.until('tous en échec', () => queue().length === names.length && queue().every(({ state }) => state.kind === 'failed'));
  await act(() => settle(20));
  const idOf = (name: string): string => queue().find(({ incoming }) => incoming.name === name)?.incoming.clientItemId ?? '';
  const retry = (name: string): Promise<void> => act(async () => s.session.adding.retry(idOf(name)));
  const discard = (name: string): Promise<void> => act(async () => s.session.adding.discard(idOf(name)));
  const actions = (): readonly (string | null)[] => [...s.host.querySelectorAll('[data-kernel-adding] button')].map(({ textContent }) => textContent);
  return { ...s, queue, retry, discard, actions };
}

test('un ajout en échec, repris, est déjà là : il le dit, une fois par reprise (#26489)', async () => {
  const s = await failedOnce(['un.pdf', 'deux.pdf']);
  expect(said()).toBeUndefined();
  await s.retry('un.pdf');
  await s.until('dit', () => said() !== undefined);
  expect([said(), s.queue().length, s.gateway.items.size]).toEqual(['Déjà dans ton Kernel', 1, 1]);
  await act(async () => clearFeedbackPill());
  await s.retry('deux.pdf');
  await s.until('redit', () => said() !== undefined);
  expect([said(), s.queue().length, s.gateway.items.size]).toEqual(['Déjà dans ton Kernel', 0, 1]);
});

test('un fichier changé depuis se dit, et se choisit de nouveau : rien n’offre de réessayer (#26489)', async () => {
  const s = await failedOnce(['un.pdf'], 'file-changed');
  expect(s.host.querySelector('[role="alert"]')?.textContent).toBe('Ce fichier a changé ou ne se lit plus. Choisis-le de nouveau pour le garder.');
  expect(s.actions()).toEqual(['Ne pas garder']);
  const other = await failedOnce(['deux.pdf']);
  expect(other.actions()).toEqual(['Réessayer', 'Ne pas garder']);
});

test('un ajout en échec, écarté ou gardé à la reprise, ne se dit pas « déjà » (#26489)', async () => {
  const s = await failedOnce(['un.pdf', 'deux.pdf']);
  await s.discard('un.pdf');
  s.gateway.items.clear();
  await s.retry('deux.pdf');
  await s.until('gardé', () => s.queue().length === 0);
  await act(() => settle(30));
  expect([said(), s.gateway.items.size]).toEqual([undefined, 1]);
});

test('l’écran quitté avant la reprise ne dit plus rien (#26489)', async () => {
  const s = await failedOnce(['un.pdf']);
  await mounter.unmountAll();
  await settle(20);
  s.session.adding.retry(s.queue()[0]?.incoming.clientItemId ?? '');
  await settle(60);
  expect(said()).toBeUndefined();
});

test('l’écran quitté puis rouvert, la fin d’une reprise se dit, une seule fois (#26489)', async () => {
  const s = await failedOnce(['un.pdf']);
  const heard: string[] = [];
  const stop = feedbackPillStore.subscribe(({ current }) => void (current !== null && heard.push(current.message)));
  const again = await s.reopen();
  expect(s.queue().map(({ state }) => state.kind)).toEqual(['failed']);
  const button = [...again.querySelectorAll<HTMLButtonElement>('[data-kernel-adding] button')].find(({ textContent }) => textContent === 'Réessayer');
  await act(async () => button?.click());
  await s.until('dit', () => said() !== undefined);
  await act(() => settle(50));
  stop();
  expect([heard, s.queue().length, s.gateway.items.size]).toEqual([['Déjà dans ton Kernel'], 0, 1]);
});

test('l’écran quitté pendant qu’un fichier attend, puis rouvert : sa fin se dit aussi (#26489)', async () => {
  const s = await opened(async () => undefined);
  await act(async () => s.vault.lock());
  await s.choose([new File(['port'], 'copie.pdf', { type: 'application/pdf' })]);
  const waiting = () => s.session.adding.store.getState().map(({ state }) => state.kind);
  await s.until('en attente', () => waiting().length === 1);
  expect(waiting()).toEqual(['waiting']);
  await s.reopen();
  await s.until('dit', () => said() !== undefined);
  expect([said(), waiting(), s.gateway.items.size]).toEqual(['Déjà dans ton Kernel', [], 1]);
});

test('le compte changé, la fin d’une reprise ne se dit à personne (#26489)', async () => {
  const s = await failedOnce(['un.pdf']);
  await act(async () => s.become('u:tom'));
  await s.reopen().catch(() => undefined);
  await act(() => settle(50));
  expect([said(), s.queue().length]).toEqual([undefined, 0]);
});

/** Repris hors de l'écran, par une garde qui tient le même coffre, il y est déjà ; elle sort, et sa relecture attend `arrive`. */
async function foundElsewhere() {
  let arrive = (): void => undefined;
  const again = new Promise<void>((resolve) => (arrive = resolve));
  let readings = 0;
  const s = await failedOnce(['un.pdf'], 'offline', async () => ((readings += 1) === 1 ? undefined : again));
  await mounter.unmountAll();
  await settle(20);
  const hold = s.session.keep();
  await s.vault.unlock(CODE);
  s.session.adding.retry(s.queue()[0]?.incoming.clientItemId ?? '');
  await s.until('trouvé', () => s.queue().length === 0);
  await settle(20);
  hold.exit();
  await s.until('relu', () => readings === 2);
  return { ...s, arrive };
}

test('repris hors de l’écran et trouvé là, puis l’écran rouvert avant sa relecture : sa fin se dit (#26489)', async () => {
  const s = await foundElsewhere();
  await s.reopen();
  await act(() => settle(30));
  expect(said()).toBeUndefined();
  s.arrive();
  await s.until('dit', () => said() !== undefined);
  expect([said(), s.queue().length, s.gateway.items.size]).toEqual(['Déjà dans ton Kernel', 0, 1]);
});

test('repris hors de l’écran et trouvé là, puis le compte changé : l’écran suivant n’en dit rien (#26489)', async () => {
  const s = await foundElsewhere();
  await act(async () => s.become('u:tom'));
  await s.reopen().catch(() => undefined);
  s.arrive();
  await act(() => settle(50));
  expect([said(), s.queue().length]).toEqual([undefined, 0]);
});
