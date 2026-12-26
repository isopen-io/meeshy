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

test('sorti du Kernel pendant que le fichier suivant se lit, ce qui y était ne se dit plus de mémoire (#26489)', async () => {
  let arrive = (): void => undefined;
  const second = new Promise<void>((resolve) => (arrive = resolve));
  const s = await opened(async (file) => (file.name === 'dune.txt' ? second : undefined));
  let answered = 0;
  const stop = s.session.adding.store.subscribe((now, before) => {
    if (now.length < before.length) answered += 1;
  });
  await s.choose([new File(['port'], 'copie.pdf', { type: 'application/pdf' }), new File(['dune'], 'dune.txt', { type: 'text/plain' })]);
  await s.until('le premier fini', () => answered === 1);
  stop();
  await act(async () => s.vault.lock());
  s.gateway.items.clear();
  await act(async () => void (await s.vault.unlock(CODE)));
  arrive();
  await s.until('le second gardé', () => s.gateway.items.size === 1 && s.session.adding.store.getState().length === 0);
  await act(() => settle(50));
  expect(said()).toBeUndefined();
});
