import { useStore } from 'zustand/react';

import type { KernelSession } from '@/lib/kernel/kernel-session';

import { CARD, INK, TextButton, useKernelText } from './kernel-parts';

const resumeInSheet = (): Promise<void> => import('./kernel-keep-door').then(({ resumeKernelKeep }) => resumeKernelKeep());

/** Coffre ouvert, ce qu'un lot arrêté n'a pas gardé se reprend ou s'écarte. Un nombre, jamais un nom. */
export function KernelLeftoverNotice({ session, onResume = resumeInSheet }: { readonly session: KernelSession; readonly onResume?: () => Promise<void> }) {
  const text = useKernelText();
  const items = useStore(session.leftover.store);
  const underWay = useStore(session.leftover.underWay);
  const count = items.length;
  const isGoing = items.every(({ id }) => underWay.has(id));
  if (count === 0) return null;
  return (
    <div role="status" data-kernel-leftover={count} className="flex flex-wrap items-center gap-x-2 rounded-card px-4 py-2" style={CARD}>
      <span className="basis-full text-body" style={INK}>
        {isGoing ? text.say('kernel.web.sending') : text.count('kernel.web.keep.missing', count)}
      </span>
      <TextButton data="leftover-retry" disabled={isGoing} onClick={() => void onResume()}>
        {text.say('kernel.retry')}
      </TextButton>
      <TextButton data="leftover-discard" onClick={session.leftover.clear}>
        {text.say('kernel.web.discard')}
      </TextButton>
    </div>
  );
}
