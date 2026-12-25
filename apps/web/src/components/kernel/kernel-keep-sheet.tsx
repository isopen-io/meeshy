import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand/react';

import { GLYPHS } from '@/components/glyphs';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { Sheet } from '@/components/sheet';
import type { KernelText } from '@/lib/i18n-kernel';
import type { KernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import type { KernelSession } from '@/lib/kernel/kernel-session';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import { ActionButton } from '@/routes/link-page-parts';

import { KernelFolderDoor } from './kernel-gate';
import { INK, INK_2, KernelNoticeView, KernelTextProvider, problemText, TAB_NAMES, TextButton, useKernelText } from './kernel-parts';
import { KernelThreshold, useKernelThreshold } from './kernel-threshold';

export type KernelKeepSheetProps = {
  readonly session: KernelSession;
  /** Le compte du geste : un autre ferme la feuille, et rien ne se range. */
  readonly owner: string;
  readonly name: string;
  /** Le signal s'éteint à la fermeture : un média qui descend encore s'arrête. */
  readonly read: (signal: AbortSignal) => Promise<KernelIncoming | KernelProblem>;
  readonly text: KernelText;
  readonly names: readonly string[];
  readonly sendPasswordLink: () => Promise<boolean>;
  readonly onClose: () => void;
  readonly onOpenKernel: () => void;
};

/** « Ajouter au Kernel » (#22603, G6) : le code pendant que le média descend, puis il se range selon son type, sans question. */
export function KernelKeepSheet(props: KernelKeepSheetProps) {
  const [vault, setVault] = useState<KernelVault | null>(null);
  const { session, owner, text, onClose } = props;
  useEffect(() => {
    if (session.account() !== owner) return onClose();
    const entered = session.enter();
    setVault(entered.vault);
    return entered.exit;
  }, [session, owner, onClose]);
  return (
    <KernelTextProvider value={text}>
      <Sheet title={text.say('kernel.keep.action')} closeLabel={text.say('kernel.close')} presentation="centered" bodyAs="div" onClose={onClose}>
        {vault === null ? null : <Keeping {...props} vault={vault} />}
      </Sheet>
    </KernelTextProvider>
  );
}

type Reading = { readonly kind: 'reading' } | { readonly kind: 'unread'; readonly problem: KernelProblem } | { readonly kind: 'read'; readonly incoming: KernelIncoming };

/** Lit le média une fois ; ce qui arrive après le départ se jette, et ce qui n'est pas confirmé s'oublie en partant. */
function useReading({ read, session }: Pick<KernelKeepSheetProps, 'read' | 'session'>) {
  const [reading, setReading] = useState<Reading>({ kind: 'reading' });
  const latest = useRef(read);
  latest.current = read;
  const held = useRef<KernelIncoming | null>(null);
  const isHere = useRef(true);
  const download = useRef<AbortController | null>(null);
  const start = useCallback((): void => {
    download.current?.abort();
    const { signal } = (download.current = new AbortController());
    setReading({ kind: 'reading' });
    void latest
      .current(signal)
      .catch((): KernelProblem => 'generic')
      .then((result) => {
        if (typeof result === 'string') return isHere.current ? setReading({ kind: 'unread', problem: result }) : undefined;
        if (!isHere.current) return result.release();
        held.current = result;
        return setReading({ kind: 'read', incoming: result });
      });
  }, []);
  useEffect(() => {
    isHere.current = true;
    start();
    return () => {
      isHere.current = false;
      download.current?.abort();
      if (held.current === null) return;
      session.adding.discard(held.current.clientItemId);
      held.current.release();
    };
  }, [session, start]);
  return { reading, start };
}

/** Remis à la file une seule fois, le coffre ouvert et son dossier lisible ; gardé dès que la file l'a confirmé. */
function useKeeping({ session, owner, vault, incoming, isOpen, onClose }: Pick<KernelKeepSheetProps, 'session' | 'owner' | 'onClose'> & { readonly vault: KernelVault; readonly incoming: KernelIncoming | null; readonly isOpen: boolean }) {
  const [step, setStep] = useState<'waiting' | 'handed' | 'kept'>('waiting');
  const adding = useStore(session.adding.store, (list) => list.find((entry) => entry.incoming === incoming) ?? null);
  const isReadable = useStore(vault.store, ({ readable }) => incoming !== null && readable.includes(incoming.category));
  useEffect(() => session.watchAccount((account) => (account === owner ? undefined : onClose())), [session, owner, onClose]);
  useEffect(() => {
    if (incoming === null || step !== 'waiting' || !isOpen || !isReadable) return;
    session.adding.add([incoming], owner);
    setStep('handed');
  }, [incoming, step, isOpen, isReadable, session, owner]);
  useEffect(() => {
    if (step === 'handed' && adding === null && session.account() === owner) setStep('kept');
  }, [step, adding, session, owner]);
  return { adding, isReadable, isKept: step === 'kept' };
}

function Kept({ name, incoming, onClose, onOpenKernel }: Pick<KernelKeepSheetProps, 'name' | 'onClose' | 'onOpenKernel'> & { readonly incoming: KernelIncoming }) {
  const text = useKernelText();
  return (
    <div role="status" className="px-4 pb-4">
      <KernelNoticeView glyph={KERNEL_GLYPHS.checkCircle} title={text.say('kernel.keep.done', text.say(TAB_NAMES[incoming.category]))} body={name}>
        <ActionButton onClick={onClose} data={{ 'data-kernel-action': 'keep-close' }}>
          {text.say('kernel.close')}
        </ActionButton>
        <TextButton onClick={onOpenKernel} data="keep-open">
          {text.say('kernel.keep.open')}
        </TextButton>
      </KernelNoticeView>
    </div>
  );
}

function Keeping({ session, owner, name, read, names, sendPasswordLink, onClose, onOpenKernel, vault }: KernelKeepSheetProps & { readonly vault: KernelVault }) {
  const text = useKernelText();
  const threshold = useKernelThreshold(vault);
  const { reading, start } = useReading({ read, session });
  const incoming = reading.kind === 'read' ? reading.incoming : null;
  const { adding, isReadable, isKept } = useKeeping({ session, owner, vault, incoming, isOpen: threshold.isOpen, onClose });
  if (isKept && incoming !== null) return <Kept name={name} incoming={incoming} onClose={onClose} onOpenKernel={onOpenKernel} />;
  const problem = reading.kind === 'unread' ? reading.problem : adding?.state.kind === 'failed' ? adding.state.problem : null;
  const retry = (): void => (adding === null ? start() : session.adding.retry(adding.incoming.clientItemId));
  return (
    <div className="grid gap-2 overflow-y-auto px-4 pb-4">
      <p className="truncate text-center text-body font-medium" style={INK}>
        {name}
      </p>
      {incoming === null ? null : (
        <p className="text-center text-caption" style={INK_2}>
          {text.say('kernel.keep.filedIn', text.say(TAB_NAMES[incoming.category]))}
        </p>
      )}
      <KernelThreshold state={threshold} waiting={0} names={names} sendPasswordLink={sendPasswordLink} onLeave={onClose}>
        {() => {
          if (problem !== null)
            return (
              <KernelNoticeView glyph={GLYPHS.warningCircle} title={problemText(text, problem)}>
                <ActionButton onClick={retry} data={{ 'data-kernel-action': 'keep-retry' }}>
                  {text.say('kernel.retry')}
                </ActionButton>
              </KernelNoticeView>
            );
          if (incoming !== null && !isReadable) return <KernelFolderDoor vault={vault} category={incoming.category} onCancel={onClose} />;
          return (
            <div className="grid justify-items-center gap-3 py-12">
              <MeeshyProgressRing label={text.say('kernel.web.sending')} diameter={48} tint={{ solid: 'var(--color-ios-brand)' }} />
              <span className="text-body" style={INK_2}>
                {text.say('kernel.web.sending')}
              </span>
            </div>
          );
        }}
      </KernelThreshold>
    </div>
  );
}
