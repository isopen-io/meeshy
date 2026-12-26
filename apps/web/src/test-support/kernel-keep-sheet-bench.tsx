import { act } from 'react';

import { KernelKeepSheet } from '@/components/kernel/kernel-keep-sheet';
import { kernelTextOf } from '@/lib/i18n-kernel';
import type { KernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelKeepEnd, KernelKeepItem } from '@/lib/kernel/kernel-keep-run';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import { createKernelSession, type KernelSession } from '@/lib/kernel/kernel-session';
import type { KernelFolder } from '@/lib/kernel/kernel-wire';

import type { createActMounter } from './act-mount';
import { CODE, kernelBench, settle } from './kernel-bench';

type ActMounter = ReturnType<typeof createActMounter>;
export type KeepRead = (signal: AbortSignal) => Promise<KernelIncoming | KernelProblem>;

/** « Ajouter au Kernel » montée devant un coffre réel et une passerelle en mémoire. */
export const keepSheetBench = (mounter: ActMounter) => async function sheet(read: KeepRead, prepare: (bench: Awaited<ReturnType<typeof kernelBench>>, session: Pick<KernelSession, 'leftover'>) => Promise<unknown> = async ({ another }) => {
  const maker = another();
  await maker.create(CODE, 'alphanumeric');
  await maker.leave();
}, initially = 'u:lea', more: readonly KernelKeepItem[] = [], language: 'fr' | 'ar' = 'fr', keptBefore: readonly KernelFolder[] = [], only?: KernelKeepItem) {
  const bench = await kernelBench();
  let who = initially;
  let heard = (): void => undefined;
  const session = createKernelSession({
    createVault: () => bench.vault,
    identity: () => who,
    watchIdentity: (listener) => {
      heard = listener;
      return () => undefined;
    },
    watchState: () => () => undefined,
    document,
    window,
  });
  await prepare(bench, session);
  const seen = { closed: 0, opened: 0, ends: [] as KernelKeepEnd[] };
  const items = only === undefined ? [{ id: 'm1', name: 'plage.jpg', category: 'IMAGE' as const, read }, ...more] : [only];
  const host = await mounter.mount(
    <KernelKeepSheet
      session={session}
      owner="u:lea"
      items={items}
      onEnd={(end) => void seen.ends.push(end)}
      keptBefore={keptBefore}
      text={kernelTextOf(language)}
      names={['lea']}
      sendPasswordLink={async () => true}
      onClose={() => {
        seen.closed += 1;
      }}
      onOpenKernel={() => {
        seen.opened += 1;
      }}
    />,
  );
  const until = async (fact: string, holds: () => boolean): Promise<void> => {
    for (let turn = 0; turn < 400 && !holds(); turn += 1) await act(() => settle(5));
    if (!holds()) throw new Error(`jamais vu : ${fact} — ${host.textContent}`);
  };
  const shows = (selector: string): Promise<void> => until(selector, () => host.querySelector(selector) !== null);
  const says = (words: string): Promise<void> => until(words, () => host.textContent?.includes(words) === true);
  const press = async (selector: string): Promise<void> => {
    await shows(selector);
    await act(async () => host.querySelector<HTMLElement>(selector)?.click());
  };
  const typeCode = async (code: string): Promise<void> => {
    await shows('[data-kernel-code-form] input');
    mounter.type(host, '[data-kernel-code-form] input', code);
    await act(async () => host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  };
  const become = (next: string): Promise<void> =>
    act(async () => {
      who = next;
      heard();
    });
  return { bench, host, session, seen, until, shows, says, press, typeCode, become };
};
