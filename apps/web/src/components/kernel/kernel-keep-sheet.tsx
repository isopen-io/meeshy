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

export type KernelKeepItem = {
  readonly id: string;
  readonly name: string;
  /** Le signal s'éteint à la fermeture : un média qui descend encore s'arrête. */
  readonly read: (signal: AbortSignal) => Promise<KernelIncoming | KernelProblem>;
};

export type KernelKeepSheetProps = {
  readonly session: KernelSession;
  /** Le compte du geste : un autre ferme la feuille, et rien ne se range. */
  readonly owner: string;
  readonly items: readonly KernelKeepItem[];
  /** Le média touché, quand il y en a plusieurs : on demande d'abord « la publication ou ce média ». */
  readonly shown?: number;
  readonly text: KernelText;
  readonly names: readonly string[];
  readonly sendPasswordLink: () => Promise<boolean>;
  readonly onClose: () => void;
  readonly onOpenKernel: () => void;
};

/** « Ajouter au Kernel » (#22603, G6) : le code pendant que le média descend, puis il se range selon son type, sans question. */
export function KernelKeepSheet(props: KernelKeepSheetProps) {
  const [vault, setVault] = useState<KernelVault | null>(null);
  const { session, owner, text, onClose, items, shown } = props;
  const touched = shown === undefined ? undefined : items[shown];
  const [chosen, setChosen] = useState<readonly KernelKeepItem[] | null>(items.length > 1 && touched !== undefined ? null : items);
  useEffect(() => {
    if (session.account() !== owner) return onClose();
    const entered = session.enter();
    setVault(entered.vault);
    return entered.exit;
  }, [session, owner, onClose]);
  return (
    <KernelTextProvider value={text}>
      <Sheet title={text.say('kernel.keep.action')} closeLabel={text.say('kernel.close')} presentation="centered" bodyAs="div" onClose={onClose}>
        {chosen === null && touched !== undefined ? <Choice items={items} touched={touched} onChoose={setChosen} /> : vault === null || chosen === null ? null : <KeepingAll {...props} items={chosen} vault={vault} />}
      </Sheet>
    </KernelTextProvider>
  );
}

type Reading = { readonly kind: 'reading' } | { readonly kind: 'unread'; readonly problem: KernelProblem } | { readonly kind: 'read'; readonly incoming: KernelIncoming };

/** Lit le média une fois ; ce qui arrive après le départ se jette, et ce qui n'est pas confirmé s'oublie en partant. */
function useReading({ read, session }: Pick<KernelKeepItem, 'read'> & Pick<KernelKeepSheetProps, 'session'>) {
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

function Choice({ items, touched, onChoose }: { readonly items: readonly KernelKeepItem[]; readonly touched: KernelKeepItem; readonly onChoose: (items: readonly KernelKeepItem[]) => void }) {
  const text = useKernelText();
  return (
    <div className="px-4 pb-4">
      <KernelNoticeView glyph={GLYPHS.lock} title={text.say('kernel.keep.choice.title')}>
        <ActionButton onClick={() => onChoose(items)} data={{ 'data-kernel-action': 'keep-whole' }}>
          {text.say('kernel.keep.choice.whole', items.length)}
        </ActionButton>
        <TextButton onClick={() => onChoose([touched])} data="keep-shown">
          {text.say('kernel.keep.choice.shown', items.indexOf(touched) + 1, items.length)}
        </TextButton>
      </KernelNoticeView>
    </div>
  );
}

function Kept({ items, category, onClose, onOpenKernel }: Pick<KernelKeepSheetProps, 'items' | 'onClose' | 'onOpenKernel'> & { readonly category: KernelIncoming['category'] }) {
  const text = useKernelText();
  const isMany = items.length > 1;
  return (
    <div role="status" className="px-4 pb-4">
      <KernelNoticeView glyph={KERNEL_GLYPHS.checkCircle} title={isMany ? text.say('kernel.web.keep.doneMany', items.length) : text.say('kernel.keep.done', text.say(TAB_NAMES[category]))} body={isMany ? undefined : items[0]?.name}>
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

/** Un média après l'autre : un seul est en clair à la fois, un échec arrête là et se reprend, et la fin ne se dit qu'une fois. */
function KeepingAll({ vault, ...props }: KernelKeepSheetProps & { readonly vault: KernelVault }) {
  const { items, onClose, onOpenKernel } = props;
  const text = useKernelText();
  const [kept, setKept] = useState<readonly KernelIncoming['category'][]>([]);
  const item = items[kept.length];
  const last = kept.at(-1);
  if (item === undefined) return last === undefined ? null : <Kept items={items} category={last} onClose={onClose} onOpenKernel={onOpenKernel} />;
  return (
    <>
      {kept.length === 0 ? null : (
        <p role="status" className="text-center text-caption" style={INK_2}>
          {text.say('kernel.keep.partial', kept.length, items.length)}
        </p>
      )}
      <Keeping key={item.id} {...props} {...item} vault={vault} onKept={(category) => setKept((list) => [...list, category])} />
    </>
  );
}

type KeepingProps = Pick<KernelKeepSheetProps, 'session' | 'owner' | 'names' | 'sendPasswordLink' | 'onClose'> & Pick<KernelKeepItem, 'name' | 'read'> & { readonly vault: KernelVault; readonly onKept: (category: KernelIncoming['category']) => void };

function Keeping({ session, owner, name, read, names, sendPasswordLink, onClose, vault, onKept }: KeepingProps) {
  const text = useKernelText();
  const threshold = useKernelThreshold(vault);
  const { reading, start } = useReading({ read, session });
  const incoming = reading.kind === 'read' ? reading.incoming : null;
  const { adding, isReadable, isKept } = useKeeping({ session, owner, vault, incoming, isOpen: threshold.isOpen, onClose });
  const said = useRef(onKept);
  said.current = onKept;
  const category = incoming?.category;
  useEffect(() => {
    if (isKept && category !== undefined) said.current(category);
  }, [isKept, category]);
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
