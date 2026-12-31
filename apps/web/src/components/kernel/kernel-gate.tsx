import { kernelOffersDestroy } from '@meeshy/shared/utils/kernel-attempt-policy';
import { useEffect, useId, useReducer, useState } from 'react';
import { useStore } from 'zustand/react';

import { GLYPHS } from '@/components/glyphs';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import type { KernelText } from '@/lib/i18n-kernel';
import type { KernelLockInfo, KernelPhase, KernelUnlockOutcome } from '@/lib/kernel/kernel-laws';
import { clockOf, pauseLength, remainingOf, waitLength } from '@/lib/kernel/kernel-screen-laws';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import type { KernelCodeFolder } from '@/lib/kernel/kernel-wire';
import { ActionButton } from '@/routes/link-page-parts';

import { CodeTitle, SwitchableCodeEntry } from './kernel-code-entry';
import { folderName, INK, INK_2, KernelNoticeView, problemText, useKernelText } from './kernel-parts';
import { KernelVaultDoor } from './kernel-vault-door';

const remainingText = (text: KernelText, info: KernelLockInfo): string | null => {
  const remaining = remainingOf(info);
  if (remaining === null) return null;
  return remaining.kind === 'destroy' ? text.count('kernel.unlock.beforeDestroy', remaining.attempts) : text.count('kernel.unlock.beforePause', remaining.attempts, pauseLength(remaining.pauseMs, text.language));
};

const outcomeText = (text: KernelText, { outcome, wait }: Pick<ReturnType<typeof useUnlock>, 'outcome' | 'wait'>, info: KernelLockInfo | null): string | null => {
  if (outcome?.kind === 'waiting' && wait !== null) return text.say(outcome.interrupted ? 'kernel.error.interrupted.wait' : 'kernel.error.attemptPending', waitLength(wait, text.language));
  if (outcome?.kind === 'failed') return problemText(text, outcome.problem);
  const remaining = info === null ? null : remainingText(text, info);
  return outcome?.kind === 'wrong' ? [text.say('kernel.unlock.wrong'), remaining].filter((part) => part !== null).join(' ') : remaining;
};

/** L'heure, relue chaque seconde tant qu'une échéance est à l'écran. */
function useNow(vault: KernelVault, isWaited = true): number {
  const [, again] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (!isWaited) return;
    const timer = setInterval(again, 1000);
    return () => clearInterval(timer);
  }, [isWaited]);
  return vault.now();
}

/** L'essai et ce qu'il a rendu ; l'échec rendu prime sur l'état servi tant qu'aucun état plus récent n'est arrivé. */
function useUnlock(vault: KernelVault, category: KernelCodeFolder | null) {
  const [tried, setTried] = useState<{ readonly outcome: KernelUnlockOutcome; readonly reads: number } | null>(null);
  const [refusals, setRefusals] = useState(0);
  const reads = useStore(vault.store, (state) => state.statusReads);
  const sharesPosition = useStore(vault.store, (state) => state.status?.alertPosition === true);
  useEffect(() => vault.prepareAttempt(), [vault, sharesPosition]);
  const [trying, setTrying] = useState(false);
  const submit = async (code: string, lastTryAccepted: boolean): Promise<KernelUnlockOutcome> => {
    setTrying(true);
    const outcome = await vault.unlock(code, category, { lastTryAccepted });
    setTrying(false);
    if (outcome.kind === 'opened' || outcome.kind === 'last-try') return outcome;
    setTried({ outcome, reads: vault.store.getState().statusReads });
    setRefusals((count) => count + 1);
    return outcome;
  };
  const given = tried?.outcome ?? null;
  const now = useNow(vault, given?.kind === 'waiting' && given.until > vault.now());
  // L'heure venue, il n'y a plus rien à dire : la porte se rend, sans rechargement.
  const outcome = given?.kind === 'waiting' && given.until <= now ? null : given;
  const wait = outcome?.kind === 'waiting' ? outcome.until - now : null;
  return { submit, trying, refusals, outcome, wait, info: outcome?.kind === 'wrong' && tried?.reads === reads ? outcome.info : null };
}

/** Le dernier essai ne part qu'après « Saisir mon code » : « Annuler » rend le pavé, et un code tapé sans cet accord ramène l'avertissement, même si le coffre ne l'apprend qu'en relisant son état. */
function useLastTry(isLast: boolean, submit: (code: string, lastTryAccepted: boolean) => Promise<KernelUnlockOutcome>) {
  const [stage, setStage] = useState<'warning' | 'pad' | 'agreed'>('warning');
  const warning = isLast && stage === 'warning' ? <FinalWarning onContinue={() => setStage('agreed')} onCancel={() => setStage('pad')} /> : null;
  const send = async (code: string): Promise<void> => {
    if (isLast && stage !== 'agreed') return setStage('warning');
    const { kind } = await submit(code, isLast);
    if (kind === 'last-try') setStage('warning');
  };
  return { warning, send };
}

function FinalWarning({ onContinue, onCancel }: { readonly onContinue: () => void; readonly onCancel: () => void }) {
  const text = useKernelText();
  return (
    <KernelNoticeView danger glyph={GLYPHS.warningCircle} title={text.say('kernel.final.title')} body={text.say('kernel.final.body')}>
      <ActionButton tone="danger" onClick={onContinue} data={{ 'data-kernel-action': 'final-continue' }}>
        {text.say('kernel.final.continue')}
      </ActionButton>
      <ActionButton tone="secondary" onClick={onCancel}>
        {text.say('kernel.final.cancel')}
      </ActionButton>
    </KernelNoticeView>
  );
}

export function KernelLocked({ vault, info, waiting }: { readonly vault: KernelVault; readonly info: KernelLockInfo; readonly waiting: number }) {
  const text = useKernelText();
  const alertId = useId();
  const { status, createdWhileLeaving, creationUnconfirmed } = useStore(vault.store);
  const attempt = useUnlock(vault, null);
  const shown = attempt.info ?? info;
  const { warning, send } = useLastTry(shown.nextFailureDestroys, attempt.submit);
  if (warning !== null) return warning;
  const notice = creationUnconfirmed ? text.say('kernel.created.unconfirmed') : createdWhileLeaving ? text.say('kernel.created.locked') : waiting > 0 ? text.count('kernel.web.waitingLocked', waiting) : undefined;
  const kind = status?.codeKind ?? null;
  return (
    <section className="kernel-gate mx-auto grid w-full max-w-md justify-items-center gap-4">
      <KernelVaultDoor checking={attempt.trying} refusals={attempt.refusals} />
      <CodeTitle title={text.say('kernel.unlock.prompt')} detail={notice} alert={outcomeText(text, attempt, shown)} alertId={alertId} />
      <SwitchableCodeEntry key={kind ?? 'unknown'} initial={kind ?? 'digits'} canSwitch={kind === null} busy={attempt.trying} closed={attempt.wait !== null} refusals={attempt.refusals} label={text.say('kernel.unlock.prompt')} describedBy={alertId} onSubmit={(code) => void send(code)} />
    </section>
  );
}

/** La porte d'un dossier qui a son propre code : mêmes échecs, même compteur que le Kernel. */
export function KernelFolderDoor({ vault, category }: { readonly vault: KernelVault; readonly category: KernelCodeFolder }) {
  const text = useKernelText();
  const alertId = useId();
  const isLast = useStore(vault.store, (state) => state.status?.nextFailureDestroys ?? false);
  const attempt = useUnlock(vault, category);
  const { warning, send } = useLastTry(isLast, attempt.submit);
  if (warning !== null) return warning;
  const title = text.say('kernel.unlock.category', text.say(folderName(category)));
  return (
    <section className="kernel-gate mx-auto grid w-full max-w-md justify-items-center gap-4">
      <KernelVaultDoor checking={attempt.trying} refusals={attempt.refusals} />
      <CodeTitle title={title} alert={outcomeText(text, attempt, attempt.info)} alertId={alertId} />
      <SwitchableCodeEntry initial="digits" busy={attempt.trying} closed={attempt.wait !== null} refusals={attempt.refusals} label={title} describedBy={alertId} onSubmit={(code) => void send(code)} />
    </section>
  );
}

export function KernelPaused({ vault, phase, onDestroy }: { readonly vault: KernelVault; readonly phase: Extract<KernelPhase, { readonly kind: 'paused' }>; readonly onDestroy: () => void }) {
  const text = useKernelText();
  const now = useNow(vault);
  const at = new Date(phase.until);
  return (
    <KernelNoticeView glyph={KERNEL_GLYPHS.hourglass} title={text.say('kernel.pause.title')} body={phase.interrupted ? text.say('kernel.pause.interrupted') : text.say('kernel.pause.body', phase.failures)}>
      <div className="grid gap-1 py-2">
        <span className="text-caption" style={INK_2}>
          {text.say('kernel.pause.until')}
        </span>
        <time dateTime={at.toISOString()} className="text-section font-semibold tabular-nums" style={INK} role="timer">
          {clockOf(phase.until - now)}
        </time>
        <span className="text-caption" style={INK_2}>
          {at.toLocaleString(text.language, { dateStyle: 'medium', timeStyle: 'short' })}
        </span>
      </div>
      {!phase.interrupted && kernelOffersDestroy(phase.failures) ? (
        <ActionButton tone="danger" onClick={onDestroy} data={{ 'data-kernel-action': 'not-me' }}>
          {text.say('kernel.pause.notMe')}
        </ActionButton>
      ) : null}
    </KernelNoticeView>
  );
}

export function KernelDestroyed({ phase, failures, onRecreate }: { readonly phase: Extract<KernelPhase, { readonly kind: 'destroyed' }>; readonly failures: number; readonly onRecreate: () => void }) {
  const text = useKernelText();
  const day = phase.at === null ? null : new Date(phase.at).toLocaleDateString(text.language, { dateStyle: 'long' });
  const body = day === null ? undefined : phase.byFailures ? text.say('kernel.destroyed.failures', day, failures) : text.say('kernel.destroyed.request', day);
  return (
    <KernelNoticeView danger glyph={KERNEL_GLYPHS.trash} title={text.say('kernel.destroyed.title')} body={body}>
      <ActionButton onClick={onRecreate} data={{ 'data-kernel-action': 'recreate' }}>
        {text.say('kernel.destroyed.recreate')}
      </ActionButton>
    </KernelNoticeView>
  );
}
