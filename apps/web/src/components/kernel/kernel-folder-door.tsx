import { useEffect, useId, useState } from 'react';
import { useStore } from 'zustand/react';

import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import type { KernelCodeFolder } from '@/lib/kernel/kernel-wire';
import { ActionButton, LinkAlert } from '@/routes/link-page-parts';

import { NewCode } from './kernel-choose-code';
import { CodeTitle, SwitchableCodeEntry } from './kernel-code-entry';
import { outcomeText, useLastTry, useUnlock } from './kernel-gate';
import { folderName, KernelNoticeView, problemText, TextButton, useKernelText } from './kernel-parts';
import { KernelVaultDoor } from './kernel-vault-door';

type Folder = { readonly vault: KernelVault; readonly category: KernelCodeFolder };

/** Ce que la passerelle dit de la reprise de ce dossier ; `null` : elle ne la connaît pas, rien ne s'offre. */
const useRecoverable = ({ vault, category }: Folder) => useStore(vault.store, () => vault.recoverable(category));

/**
 * La porte d'un dossier qui a son propre code. Un code faux ne se compte pas et n'efface rien (#26902) : elle dit seulement qu'il
 * est faux. Devant une passerelle plus ancienne, qui le compte encore, l'avertissement du dernier essai reste.
 */
export function KernelFolderDoor({ vault, category, onForgot }: Folder & { /** Sinon, la reprise se fait ici même. */ readonly onForgot?: () => void }) {
  const text = useKernelText();
  const alertId = useId();
  const recoverable = useRecoverable({ vault, category });
  const isLast = useStore(vault.store, (state) => state.status?.nextFailureDestroys ?? false) && recoverable === null;
  const attempt = useUnlock(vault, category);
  const { warning, send } = useLastTry(isLast, attempt.submit);
  const [hasForgotten, setHasForgotten] = useState(false);
  if (hasForgotten) return <KernelFolderReset vault={vault} category={category} onDone={() => undefined} onCancel={() => setHasForgotten(false)} />;
  if (warning !== null) return warning;
  const title = text.say('kernel.unlock.category', text.say(folderName(category)));
  return (
    <section className="kernel-gate mx-auto grid w-full max-w-md justify-items-center gap-4">
      <KernelVaultDoor checking={attempt.trying} refusals={attempt.refusals} />
      <CodeTitle title={title} alert={outcomeText(text, attempt, attempt.info)} alertId={alertId} />
      <SwitchableCodeEntry initial="digits" busy={attempt.trying} closed={attempt.wait !== null} refusals={attempt.refusals} label={title} describedBy={alertId} onSubmit={(code) => void send(code)} />
      {recoverable === null ? null : (
        <TextButton data="folder-forgot" disabled={attempt.trying} onClick={onForgot ?? (() => setHasForgotten(true))}>
          {text.say('kernel.forgot.action')}
        </TextButton>
      )}
    </section>
  );
}

/** Le code du Kernel, tapé pour ce dossier : un essai réel, qui se compte et avertit comme à l'entrée. */
function KernelCodeForFolder({ vault, category, onOpened, onCancel }: Folder & { readonly onOpened: () => void; readonly onCancel: () => void }) {
  const text = useKernelText();
  const alertId = useId();
  const kind = useStore(vault.store, (state) => state.status?.codeKind ?? null);
  const isLast = useStore(vault.store, (state) => state.status?.nextFailureDestroys ?? false);
  const attempt = useUnlock(vault, category, true);
  const { warning, send } = useLastTry(isLast, async (code, lastTryAccepted) => {
    const outcome = await attempt.submit(code, lastTryAccepted);
    if (outcome.kind === 'opened') onOpened();
    return outcome;
  });
  if (warning !== null) return warning;
  const title = text.say('kernel.unlock.prompt');
  return (
    <section className="kernel-gate mx-auto grid w-full max-w-md justify-items-center gap-4" data-kernel-reset="code">
      <KernelVaultDoor checking={attempt.trying} refusals={attempt.refusals} />
      <CodeTitle title={title} detail={text.say('kernel.forgot.detail', text.say(folderName(category)))} alert={outcomeText(text, attempt, attempt.info)} alertId={alertId} />
      <SwitchableCodeEntry initial={kind ?? 'digits'} canSwitch={kind === null} busy={attempt.trying} closed={attempt.wait !== null} refusals={attempt.refusals} label={title} describedBy={alertId} onSubmit={(code) => void send(code)} />
      <TextButton data="reset-cancel" disabled={attempt.trying} onClick={onCancel}>
        {text.say('kernel.final.cancel')}
      </TextButton>
    </section>
  );
}

/** Code de dossier oublié (#26902) : le code du Kernel, puis un nouveau code, ou plus de code du tout. Quitter avant laisse l'ancien. */
export function KernelFolderReset({ vault, category, onDone, onCancel }: Folder & { readonly onDone: () => void; readonly onCancel: () => void }) {
  const text = useKernelText();
  const recoverable = useRecoverable({ vault, category });
  const isWorking = useStore(vault.store, (state) => state.isWorking);
  const [stage, setStage] = useState<'code' | 'choose' | 'new'>('code');
  const [problem, setProblem] = useState<KernelProblem | null>(null);
  useEffect(() => () => vault.endRecovery(), [vault, category]);
  if (stage === 'new') return <NewCode vault={vault} category={category} names={[]} onDone={onDone} />;
  if (stage === 'choose') {
    const remove = async (): Promise<void> => {
      setProblem(null);
      const refused = await vault.removeOwnCode(category);
      if (refused === null) onDone();
      else setProblem(refused);
    };
    return (
      <div data-kernel-reset="choose">
        <KernelNoticeView glyph={KERNEL_GLYPHS.checkCircle} title={text.say('kernel.settings.categoryCode', text.say(folderName(category)))}>
          <ActionButton disabled={isWorking} onClick={() => setStage('new')} data={{ 'data-kernel-action': 'reset-new' }}>
            {text.say('kernel.settings.newCode')}
          </ActionButton>
          <ActionButton tone="secondary" busy={isWorking} disabled={isWorking} onClick={() => void remove()} data={{ 'data-kernel-action': 'reset-none' }}>
            {text.say('kernel.forgot.none')}
          </ActionButton>
          {problem === null ? null : <LinkAlert>{problemText(text, problem)}</LinkAlert>}
        </KernelNoticeView>
      </div>
    );
  }
  if (recoverable === false)
    return (
      <div data-kernel-reset="unavailable">
        <KernelNoticeView glyph={KERNEL_GLYPHS.hourglass} title={text.say('kernel.forgot.unavailable')}>
          <ActionButton tone="secondary" onClick={onCancel} data={{ 'data-kernel-action': 'reset-cancel' }}>
            {text.say('kernel.close')}
          </ActionButton>
        </KernelNoticeView>
      </div>
    );
  return <KernelCodeForFolder vault={vault} category={category} onOpened={() => setStage('choose')} onCancel={onCancel} />;
}
