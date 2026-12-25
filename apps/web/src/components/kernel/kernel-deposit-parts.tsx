import { useState, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import { GlyphSvg } from '@/components/glyph';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import type { KernelDepositRing } from '@/lib/kernel/kernel-deposit-ring';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import type { KernelCategory, KernelItemRow } from '@/lib/kernel/kernel-wire';
import { LinkAlert } from '@/routes/link-page-parts';

import { CARD, FOCUS, INK, INK_2, problemText, TextButton, useKernelText } from './kernel-parts';

/** La passerelle annonce-t-elle l'ajout sans code ? Fermé, rien de ce fichier ne se montre, hors ce qui est déjà gardé. */
const useOffer = (vault: KernelVault): boolean => useStore(vault.store, ({ status }) => vault.deposits !== null && status?.deposit?.available === true);

const useAsksCode = (vault: KernelVault): boolean => useStore(vault.store, () => vault.asksCodeOnAdd());

/** Le seul code que ce navigateur demandera pour ajouter : l'ouverture lui donne ses clés. */
export function KernelCodeOnce({ vault, category }: { readonly vault: KernelVault; readonly category: KernelCategory }) {
  const text = useKernelText();
  const isOffered = useOffer(vault);
  const isShut = useStore(vault.store, ({ phase }) => phase.kind === 'locked');
  const asksCode = useAsksCode(vault);
  if (!isOffered || !isShut || asksCode || vault.deposits?.lacksKey(category) !== true) return null;
  return (
    <p className="text-center text-caption" style={INK_2} data-kernel-code-once>
      {text.say('kernel.keep.codeOnce')}
    </p>
  );
}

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
    <section className="grid gap-2">
      <button type="button" role="switch" aria-checked={isOn} aria-describedby="kernel-code-on-add" disabled={isWorking || !canChangeSetting} data-kernel-setting="code-on-add" onClick={() => void flip()} className={`btn-press-fade flex w-full items-center justify-between gap-3 rounded-card px-4 text-start text-body disabled:opacity-60 ${FOCUS}`} style={{ minHeight: 52, ...CARD, ...INK }}>
        {text.say('kernel.settings.codeOnAdd')}
        <span style={isOn ? { color: 'var(--color-ios-brand)' } : INK_2}>
          <GlyphSvg glyph={isOn ? KERNEL_GLYPHS.checkCircle : KERNEL_GLYPHS.circle} size={20} />
        </span>
      </button>
      <p id="kernel-code-on-add" className="px-4 text-caption" style={INK_2}>
        {text.say('kernel.settings.codeOnAdd.footer')}
      </p>
      {problem === null ? null : <LinkAlert>{problemText(text, problem)}</LinkAlert>}
    </section>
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
