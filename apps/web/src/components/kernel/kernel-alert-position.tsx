import { useEffect, useState } from 'react';
import { useStore } from 'zustand/react';

import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import { LinkAlert } from '@/routes/link-page-parts';

import { problemText, SettingSwitch, useKernelText } from './kernel-parts';

/** « Position dans les alertes », éteinte par défaut. Une passerelle qui ne la sert pas : rien ne se montre. */
export function KernelAlertPosition({ vault }: { readonly vault: KernelVault }) {
  const text = useKernelText();
  const served = useStore(vault.store, ({ status }) => status?.alertPosition ?? null);
  const isWorking = useStore(vault.store, (state) => state.isWorking);
  const [pending, setPending] = useState<boolean | null>(null);
  const [problem, setProblem] = useState<KernelProblem | null>(null);
  useEffect(() => {
    let isHere = true;
    if (served === true) void vault.refusesPosition().then((isRefused) => (isHere && isRefused ? setProblem('position-refused') : undefined));
    return () => {
      isHere = false;
    };
  }, [vault, served]);
  if (served === null) return null;
  const isOn = pending ?? served;
  const flip = async (): Promise<void> => {
    setProblem(null);
    setPending(!isOn);
    setProblem(await vault.setAlertPosition(!isOn));
    setPending(null);
  };
  return (
    <SettingSwitch data="alert-position" label={text.say('kernel.settings.alertPosition')} detail={text.say('kernel.settings.alertPosition.footer')} isOn={isOn} disabled={isWorking || pending !== null} onFlip={() => void flip()}>
      {problem === null ? null : <LinkAlert>{problemText(text, problem)}</LinkAlert>}
    </SettingSwitch>
  );
}
