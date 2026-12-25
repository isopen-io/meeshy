import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { useStore } from 'zustand/react';

import { GLYPHS } from '@/components/glyphs';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { Sheet } from '@/components/sheet';
import type { KernelText } from '@/lib/i18n-kernel';
import { createKernelKeepRun, type KernelKeepEnd, type KernelKeepItem, type KernelKeepRun } from '@/lib/kernel/kernel-keep-run';
import type { KernelSession } from '@/lib/kernel/kernel-session';
import type { KernelCategory } from '@/lib/kernel/kernel-wire';
import { ActionButton } from '@/routes/link-page-parts';

import { KernelFolderDoor } from './kernel-gate';
import { KernelKeepList } from './kernel-keep-list';
import { INK_2, KernelNoticeView, KernelTextProvider, problemText, TAB_NAMES, TextButton, useKernelText } from './kernel-parts';
import { KernelThreshold, useKernelThreshold } from './kernel-threshold';
import { KernelVaultAjar } from './kernel-vault-door';

export type KernelKeepSheetProps = {
  readonly session: KernelSession;
  /** Le compte du geste : un autre ferme la feuille, et rien ne se range. */
  readonly owner: string;
  readonly items: readonly KernelKeepItem[];
  /** Le média touché, quand il y en a plusieurs : on demande d'abord « la publication ou ce média ». */
  readonly shown?: number;
  /** Ce que ce lot a déjà gardé sans code, avant que le code soit demandé (#25160). */
  readonly keptBefore?: readonly KernelCategory[];
  readonly text: KernelText;
  readonly names: readonly string[];
  readonly sendPasswordLink: () => Promise<boolean>;
  readonly onClose: () => void;
  readonly onOpenKernel: () => void;
  /** Ce que le lot dit quand il finit, ou s'arrête, après la fermeture de sa feuille. */
  readonly onEnd: (end: KernelKeepEnd) => void;
};

/** « Ajouter au Kernel » (#22603, G6) : le code pendant que le média descend, puis il se range selon son type, sans question. */
export function KernelKeepSheet(props: KernelKeepSheetProps) {
  const { session, owner, text, onClose, items, shown } = props;
  const touched = shown === undefined ? undefined : items[shown];
  const summaryId = useId();
  const [chosen, setChosen] = useState<readonly KernelKeepItem[] | null>(items.length > 1 && touched !== undefined ? null : items);
  useEffect(() => {
    if (session.account() !== owner) return onClose();
    return session.watchAccount((account) => (account === owner ? undefined : onClose()));
  }, [session, owner, onClose]);
  return (
    <KernelTextProvider value={text}>
      <Sheet title={text.say('kernel.keep.action')} closeLabel={text.say('kernel.close')} presentation="centered" bodyAs="div" describedBy={summaryId} onClose={onClose}>
        {chosen === null && touched !== undefined ? <Choice items={items} touched={touched} onChoose={setChosen} /> : chosen === null || session.account() !== owner ? null : <KeepingAll {...props} items={chosen} summaryId={summaryId} />}
      </Sheet>
    </KernelTextProvider>
  );
}

export function Choice({ items, touched, onChoose }: { readonly items: readonly KernelKeepItem[]; readonly touched: KernelKeepItem; readonly onChoose: (items: readonly KernelKeepItem[]) => void }) {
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

function Kept({ total, name, category, onClose, onOpenKernel }: Pick<KernelKeepSheetProps, 'onClose' | 'onOpenKernel'> & { readonly total: number; readonly name: string | undefined; readonly category: KernelCategory }) {
  const text = useKernelText();
  const isMany = total > 1;
  return (
    <div role="status" className="px-4 pb-4">
      <KernelNoticeView glyph={KERNEL_GLYPHS.checkCircle} title={isMany ? text.count('kernel.web.keep.doneMany', total) : text.say('kernel.keep.done', text.say(TAB_NAMES[category]))} body={isMany ? undefined : name}>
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

const NONE: readonly KernelCategory[] = [];
type KeepingProps = KernelKeepSheetProps & { readonly summaryId: string };

/** Le lot vit hors de la feuille : la fermer le laisse finir tant que le coffre est ouvert. */
function KeepingAll(props: KeepingProps) {
  const { session, owner, items, keptBefore = NONE, onEnd } = props;
  const [run, setRun] = useState<KernelKeepRun | null>(null);
  const told = useRef(onEnd);
  told.current = onEnd;
  useEffect(() => {
    const started = createKernelKeepRun({ session, owner, items, keptBefore, onEnd: (end) => told.current(end) });
    setRun(started);
    return started.detach;
  }, [session, owner, items, keptBefore]);
  return run === null ? null : <Keeping {...props} run={run} />;
}

function Keeping({ run, items, summaryId, names, sendPasswordLink, onClose, onOpenKernel }: KeepingProps & { readonly run: KernelKeepRun }) {
  const text = useKernelText();
  const { vault } = run;
  const threshold = useKernelThreshold(vault);
  const { kept, incoming, problem } = useStore(run.store);
  const isReadable = useStore(vault.store, ({ readable }) => incoming !== null && readable.includes(incoming.category));
  useEffect(() => run.allow(threshold.isOpen), [run, threshold.isOpen]);
  const left = run.left();
  const total = kept.length + left.length;
  const last = kept.at(-1);
  // Un autre lot envoie déjà tout ceci, ou l'a gardé : rien à montrer deux fois.
  const isEmpty = left.length === 0 && last === undefined;
  useEffect(() => (isEmpty ? onClose() : undefined), [isEmpty, onClose]);
  if (left.length === 0) return last === undefined ? null : <Kept total={total} name={items[0]?.name} category={last} onClose={onClose} onOpenKernel={onOpenKernel} />;
  return (
    <div className="kernel-keep px-4 pb-2" style={{ '--lines': left.length } as CSSProperties}>
      <div className="kernel-keep-stage">
        <KernelThreshold state={threshold} waiting={0} names={names} sendPasswordLink={sendPasswordLink} onLeave={onClose}>
          {() => {
            if (problem !== null)
              return (
                <KernelNoticeView glyph={GLYPHS.warningCircle} title={problemText(text, problem)}>
                  <ActionButton onClick={run.retry} data={{ 'data-kernel-action': 'keep-retry' }}>
                    {text.say('kernel.retry')}
                  </ActionButton>
                </KernelNoticeView>
              );
            if (incoming !== null && !isReadable) return <KernelFolderDoor vault={vault} category={incoming.category} />;
            return (
              <div className="grid justify-items-center gap-5 py-6">
                <KernelVaultAjar />
                <MeeshyProgressRing label={text.say('kernel.web.sending')} diameter={48} tint={{ solid: 'var(--color-ios-brand)' }} />
                <span className="text-body" style={INK_2}>
                  {text.say('kernel.web.sending')}
                </span>
              </div>
            );
          }}
        </KernelThreshold>
      </div>
      <KernelKeepList items={left} incoming={incoming} kept={kept.length} summaryId={summaryId} />
    </div>
  );
}
