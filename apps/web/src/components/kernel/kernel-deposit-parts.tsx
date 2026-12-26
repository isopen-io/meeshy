import { useState, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import type { KernelDepositRing } from '@/lib/kernel/kernel-deposit-ring';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import type { KernelItemRow } from '@/lib/kernel/kernel-wire';
import { LinkAlert } from '@/routes/link-page-parts';

import { INK_2, problemText, SettingSwitch, TextButton, useKernelText } from './kernel-parts';

/** La passerelle annonce-t-elle l'ajout sans code ? Fermé, rien de ce fichier ne se montre, hors ce qui est déjà gardé. */
const useOffer = (vault: KernelVault): boolean => useStore(vault.store, ({ status }) => vault.deposits !== null && status?.deposit?.available === true);

const useAsksCode = (vault: KernelVault): boolean => useStore(vault.store, () => vault.asksCodeOnAdd());

/** « Demander le code à chaque ajout » : l'interrupteur, pour un coffre ouvert que la passerelle laisse remplir sans code. */
export function KernelCodeOnAdd({ vault }: { readonly vault: KernelVault }) {
  const isOffered = useOffer(vault);
  return isOffered && vault.deposits !== null ? <CodeOnAdd vault={vault} deposits={vault.deposits} /> : null;
}

function CodeOnAdd({ vault, deposits }: { readonly vault: KernelVault; readonly deposits: KernelDepositRing }) {
  const text = useKernelText();
  const isWorking = useStore(vault.store, (state) => state.isWorking);
  const { canChangeSetting } = useStore(deposits.store);
  const asksCode = useAsksCode(vault);
  const [pending, setPending] = useState<boolean | null>(null);
  const [problem, setProblem] = useState<KernelProblem | null>(null);
  const isOn = pending ?? asksCode;
  const flip = async (): Promise<void> => {
    setProblem(null);
    setPending(!isOn);
    setProblem(await vault.setCodeOnAdd(!isOn));
    setPending(null);
  };
  return (
    <SettingSwitch data="code-on-add" label={text.say('kernel.settings.codeOnAdd')} detail={text.say('kernel.settings.codeOnAdd.footer')} isOn={isOn} disabled={isWorking || !canChangeSetting} onFlip={() => void flip()}>
      {problem === null ? null : <LinkAlert>{problemText(text, problem)}</LinkAlert>}
    </SettingSwitch>
  );
}

/** Le détail d'un élément le dit : n'importe qui tenant l'appareil a pu l'y mettre. */
export function KernelAddedWithoutCode({ row }: { readonly row: KernelItemRow }): ReactNode {
  const text = useKernelText();
  return row.isDeposit ? (
    <p className="shrink-0 px-4 pb-4 text-center text-caption" style={INK_2} data-kernel-added-without-code>
      {text.say('kernel.item.addedWithoutCode')}
    </p>
  ) : null;
}

/** Les ajouts qui ne s'ouvrent pas : dits, sans contenu, et retirés d'un geste. */
export function KernelUnreadableDeposits({ vault, onProblem }: { readonly vault: KernelVault; readonly onProblem: (problem: string) => void }) {
  const text = useKernelText();
  const { library, readable, isWorking } = useStore(vault.store);
  const folders = readable.filter((folder) => (library.unreadable[folder]?.length ?? 0) > 0);
  const count = folders.reduce((sum, folder) => sum + (library.unreadable[folder]?.length ?? 0), 0);
  if (count === 0) return null;
  const removable = folders.filter((folder) => vault.library.removableDeposits(folder).length > 0);
  const remove = async (): Promise<void> => {
    for (const folder of removable) {
      const problem = await vault.library.removeUnreadable(folder);
      if (problem !== null) return onProblem(problemText(text, problem));
    }
  };
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 py-2" data-kernel-unreadable={count}>
      <span className="text-body" style={INK_2}>
        {count > 1 ? `${text.say('kernel.item.unreadableDeposit')} · ${count.toLocaleString(text.language)}` : text.say('kernel.item.unreadableDeposit')}
      </span>
      {removable.length === 0 ? null : (
        <TextButton danger data="remove-unreadable" disabled={isWorking} onClick={() => void remove()}>
          {text.say('kernel.deposit.unreadable.remove')}
        </TextButton>
      )}
    </div>
  );
}
