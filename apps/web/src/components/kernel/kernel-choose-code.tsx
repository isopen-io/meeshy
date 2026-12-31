import { useId, useState } from 'react';
import { useStore } from 'zustand/react';

import { codeRejection } from '@/lib/kernel/kernel-code-rules';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import type { KernelCodeFolder, KernelCodeKind } from '@/lib/kernel/kernel-wire';

import { CodeEntry, CodeTitle, SwitchableCodeEntry } from './kernel-code-entry';
import { NewCodeField } from './kernel-new-code';
import { folderName, problemText, TextButton, useKernelText } from './kernel-parts';
import { REJECTIONS } from './kernel-setup';

/** Un nouveau code se tape deux fois ; le coffre l'essaie avant de le poser, et un échec laisse l'ancien. */
export function NewCode({ vault, category, names, onDone }: { readonly vault: KernelVault; readonly category: KernelCodeFolder | null; readonly names: readonly string[]; readonly onDone: () => void }) {
  const text = useKernelText();
  const alertId = useId();
  const isWorking = useStore(vault.store, (state) => state.isWorking);
  const served = useStore(vault.store, (state) => state.status?.codeKind ?? null);
  const [kind, setKind] = useState<KernelCodeKind>(category === null ? (served ?? 'alphanumeric') : 'digits');
  const [first, setFirst] = useState<string | null>(null);
  const [alert, setAlert] = useState<string | null>(null);
  const [refusals, setRefusals] = useState(0);
  const refuse = (why: string): void => {
    setFirst(null);
    setAlert(why);
    setRefusals((count) => count + 1);
  };
  const choose = (code: string, chosen: KernelCodeKind): void => {
    const rejection = codeRejection(code);
    if (rejection !== null) return refuse(text.say(REJECTIONS[rejection]));
    setKind(chosen);
    setAlert(null);
    setFirst(code);
  };
  const confirm = async (code: string): Promise<void> => {
    if (code !== first) return refuse(text.say('kernel.create.mismatch'));
    const problem = category === null ? await vault.changeVaultCode(code, kind) : await vault.setOwnCode(code, category);
    if (problem === null) return onDone();
    refuse(problemText(text, problem));
  };
  const title = first !== null ? text.say('kernel.setup.confirm.title') : category === null ? text.say('kernel.settings.newCode') : text.say('kernel.settings.categoryCode', text.say(folderName(category)));
  const next = text.say('kernel.setup.continue');
  return (
    <div className="mx-auto grid w-full max-w-md gap-4" data-kernel-new-code={first === null ? 'choose' : 'confirm'}>
      <CodeTitle title={title} detail={first === null && category !== null ? text.say('kernel.setup.categoryCode.hint') : undefined} alert={alert} alertId={alertId} />
      {first !== null ? (
        <CodeEntry key="confirm" kind={kind} busy={isWorking} label={title} describedBy={alertId} onSubmit={(code) => void confirm(code)} />
      ) : category !== null ? (
        <SwitchableCodeEntry initial={kind} refusals={refusals} label={title} describedBy={alertId} submitLabel={next} onSubmit={choose} />
      ) : (
        <>
          <NewCodeField key={kind} kind={kind} names={names} submitLabel={next} onSubmit={(code) => choose(code, kind)} />
          <TextButton data="code-kind" onClick={() => setKind(kind === 'digits' ? 'alphanumeric' : 'digits')}>
            {text.say(kind === 'digits' ? 'kernel.pin.useAlphanumeric' : 'kernel.pin.useDigits')}
          </TextButton>
        </>
      )}
    </div>
  );
}
