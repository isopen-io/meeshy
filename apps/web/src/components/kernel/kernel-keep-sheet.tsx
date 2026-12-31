import { isKernelCategory } from '@meeshy/shared/types/kernel-kept';
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { useStore } from 'zustand/react';

import { GLYPHS } from '@/components/glyphs';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { Sheet } from '@/components/sheet';
import type { KernelText } from '@/lib/i18n-kernel';
import { isFinalProblem } from '@/lib/kernel/kernel-laws';
import { createKernelKeepRun, type KernelKeepEnd, type KernelKeepItem, type KernelKeepProgress, type KernelKeepRun } from '@/lib/kernel/kernel-keep-run';
import type { KernelSession } from '@/lib/kernel/kernel-session';
import type { KernelFolder } from '@/lib/kernel/kernel-wire';
import { ActionButton } from '@/routes/link-page-parts';

import { KernelFolderDoor } from './kernel-folder-door';
import { KernelKeepList, spokenIds } from './kernel-keep-list';
import { INK_2, KernelNoticeView, KernelTextProvider, keptText, problemText, TextButton, useKernelText } from './kernel-parts';
import { KernelThreshold, useKernelThreshold } from './kernel-threshold';
import { KernelVaultAjar } from './kernel-vault-door';

export type KernelKeepSheetProps = {
  readonly session: KernelSession;
  /** Le compte du geste : un autre ferme la feuille, et rien ne se range. */
  readonly owner: string;
  readonly items: readonly KernelKeepItem[];
  /** Ce que ce lot a déjà gardé sans code, avant que le code soit demandé (#25160). */
  readonly keptBefore?: readonly KernelFolder[];
  /** Le dernier de ceux-là était un message entier. */
  readonly isMessageBefore?: boolean;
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
  const { session, owner, text, onClose } = props;
  const summaryId = useId();
  useEffect(() => {
    if (session.account() !== owner) return onClose();
    return session.watchAccount((account) => (account === owner ? undefined : onClose()));
  }, [session, owner, onClose]);
  return (
    <KernelTextProvider value={text}>
      <Sheet title={text.say('kernel.keep.action')} closeLabel={text.say('kernel.close')} presentation="centered" bodyAs="div" describedBy={spokenIds(summaryId, props.items.length, props.keptBefore?.length ?? 0)} onClose={onClose}>
        {session.account() !== owner ? null : <KeepingAll {...props} summaryId={summaryId} />}
      </Sheet>
    </KernelTextProvider>
  );
}

/** `name` : l'élément gardé ou trouvé, dit s'il est seul. `already` : combien étaient déjà là. */
function Kept({ kept, already, isMessage, name, onClose, onOpenKernel }: Pick<KernelKeepSheetProps, 'onClose' | 'onOpenKernel'> & Pick<KernelKeepProgress, 'kept' | 'already' | 'isMessage'> & { readonly name: string | undefined }) {
  const text = useKernelText();
  const [said, others] = keptText(text, kept, already, isMessage);
  return (
    <div role="status" className="px-4 pb-4">
      <KernelNoticeView glyph={KERNEL_GLYPHS.checkCircle} title={said} body={kept.length + already > 1 ? others : name}>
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

const NONE: readonly KernelFolder[] = [];
type KeepingProps = KernelKeepSheetProps & { readonly summaryId: string };

/** Le lot vit hors de la feuille : la fermer le laisse finir tant que le coffre est ouvert. */
function KeepingAll(props: KeepingProps) {
  const { session, owner, items, keptBefore = NONE, isMessageBefore, onEnd } = props;
  const [run, setRun] = useState<KernelKeepRun | null>(null);
  const told = useRef(onEnd);
  told.current = onEnd;
  useEffect(() => {
    const started = createKernelKeepRun({ session, owner, items, keptBefore, isMessageBefore, onEnd: (end) => told.current(end) });
    setRun(started);
    return started.detach;
  }, [session, owner, items, keptBefore, isMessageBefore]);
  return run === null ? null : <Keeping {...props} run={run} />;
}

function Keeping({ run, summaryId, names, sendPasswordLink, onClose, onOpenKernel }: KeepingProps & { readonly run: KernelKeepRun }) {
  const text = useKernelText();
  const { vault } = run;
  const threshold = useKernelThreshold(vault);
  const { kept, already, isMessage, incoming, problem } = useStore(run.store);
  const isReadable = useStore(vault.store, () => incoming !== null && vault.mayKeep(incoming.category));
  const categories = useStore(vault.store, ({ status }) => status?.categories);
  /** Les messages à part, leur code ouvre aussi leurs pièces : la phrase ne serait plus vraie. */
  const isApart = useStore(vault.store, ({ status }) => status !== null && vault.mode('KEPT_MESSAGE') === 'OWN_CODE');
  const hasOwnCode = ({ message }: KernelKeepItem): boolean => !isApart && categories?.some(({ category, mode }) => mode === 'OWN_CODE' && message?.categories.includes(category)) === true;
  useEffect(() => run.allow(threshold.isOpen), [run, threshold.isOpen]);
  const left = run.left();
  const done = kept.length + already;
  // Un autre lot envoie déjà tout ceci, ou l'a gardé : rien à montrer deux fois.
  const isEmpty = left.length === 0 && done === 0;
  useEffect(() => (isEmpty ? onClose() : undefined), [isEmpty, onClose]);
  if (left.length === 0) return isEmpty ? null : <Kept kept={kept} already={already} isMessage={isMessage} name={run.held()[0]?.name} onClose={onClose} onOpenKernel={onOpenKernel} />;
  return (
    <div className="kernel-keep px-4 pb-2" data-kernel-keep-whole={left.some(({ message }) => message !== undefined) ? (left.some(hasOwnCode) ? 'own-code' : '') : undefined} style={{ '--lines': left.length } as CSSProperties}>
      <div className="kernel-keep-stage">
        <KernelThreshold state={threshold} waiting={0} names={names} sendPasswordLink={sendPasswordLink} onLeave={onClose}>
          {() => {
            if (problem !== null)
              return (
                <KernelNoticeView glyph={GLYPHS.warningCircle} title={problemText(text, problem)}>
                  {isFinalProblem(problem) ? (
                    <ActionButton onClick={onClose} data={{ 'data-kernel-action': 'keep-close' }}>
                      {text.say('kernel.close')}
                    </ActionButton>
                  ) : (
                    <ActionButton onClick={run.retry} data={{ 'data-kernel-action': 'keep-retry' }}>
                      {text.say('kernel.retry')}
                    </ActionButton>
                  )}
                </KernelNoticeView>
              );
            if (incoming !== null && isKernelCategory(incoming.category) && !isReadable) return <KernelFolderDoor vault={vault} category={incoming.category} />;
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
      <KernelKeepList items={left} hasOwnCode={hasOwnCode} incoming={incoming} kept={done} summaryId={summaryId} />
    </div>
  );
}
