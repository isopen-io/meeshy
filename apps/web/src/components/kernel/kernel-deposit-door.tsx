import { createRoot } from 'react-dom/client';

import { Sheet } from '@/components/sheet';
import type { KernelText } from '@/lib/i18n-kernel';
import { depositObstacleOf } from '@/lib/kernel/kernel-deposit-sender';
import type { KernelDepositor } from '@/lib/kernel/kernel-depositor';
import { isHeld, type KernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelKeepEnd, KernelKeepItem } from '@/lib/kernel/kernel-keep-run';
import { problemOf } from '@/lib/kernel/kernel-laws';
import type { KernelSession } from '@/lib/kernel/kernel-session';
import type { KernelCategory } from '@/lib/kernel/kernel-wire';

import { Choice } from './kernel-keep-sheet';
import { KernelTextProvider } from './kernel-parts';

export type KernelDepositLot = {
  readonly session: Pick<KernelSession, 'account' | 'watchAccount' | 'leftover'>;
  readonly depositor: KernelDepositor;
  /** Le compte du geste : un autre arrête tout, sans un mot. */
  readonly owner: string;
  readonly items: readonly KernelKeepItem[];
  /** Un média touché dans une publication : on demande d'abord quoi garder. `null` rendu : renoncé. */
  readonly choose: (() => Promise<readonly KernelKeepItem[] | null>) | null;
  readonly onEnd: (end: KernelKeepEnd) => void;
  /** Un refus : la feuille du code reprend ce qui reste, sans message d'erreur ; elle sait ce qui est déjà gardé. */
  readonly onCode: (rest: readonly KernelKeepItem[], kept: readonly KernelCategory[]) => void;
};

/** Le MÊME élément pour l'essai suivant ; relâché entre-temps, il se relit, et c'en est un autre. */
const holding = (item: KernelKeepItem, incoming: KernelIncoming): KernelKeepItem => ({
  ...item,
  category: incoming.category,
  held: { incoming, item: item.held?.item ?? item },
  read: (signal) => (isHeld(incoming) ? Promise.resolve(incoming) : item.read(signal)),
});

/**
 * L'ajout sans code (#25160), sans feuille. `true` : le lot est pris, il n'y a rien à montrer. `false` : le code. Il ne tient
 * aucune clé du coffre : masquer l'onglet ou verrouiller le Kernel ne l'arrêtent pas, seul le compte qui sort l'arrête.
 * Fermer l'onglet le perd : le reprendre demanderait de garder du clair.
 */
export async function keepWithoutCode(lot: KernelDepositLot): Promise<boolean> {
  const { session, depositor, owner, items, choose } = lot;
  const folders = [...new Set(items.map(({ category }) => category))];
  const started = items.flatMap(({ held }) => (held !== undefined && isHeld(held.incoming) ? [held.incoming.provenance.current()] : []));
  const decision = await depositor.decide(folders, started);
  if (session.account() !== owner) return true;
  if (decision.kind === 'code') return false;
  const chosen = choose === null ? items : await choose();
  if (chosen !== null && session.account() === owner) void depositAll(lot, chosen, decision.pin);
  return true;
}

async function depositAll({ session, depositor, owner, onEnd, onCode }: KernelDepositLot, items: readonly KernelKeepItem[], pin: Parameters<KernelDepositor['deposit']>[1]): Promise<void> {
  const life = new AbortController();
  const stopWatching = session.watchAccount((account) => (account === owner ? undefined : life.abort()));
  const kept: KernelCategory[] = [];
  const finish = (reason: KernelKeepEnd['reason'], rest: readonly KernelKeepItem[]): void => {
    session.leftover.put(rest);
    onEnd({ reason, kept, rest });
  };
  const askCode = (rest: readonly KernelKeepItem[]): void => {
    if (kept.length > 0) session.leftover.put(rest);
    onCode(rest, kept);
  };
  try {
    for (const [at, item] of items.entries()) {
      const read = await item.read(life.signal).catch(() => 'generic' as const);
      if (life.signal.aborted) return typeof read === 'string' ? undefined : read.release();
      if (typeof read === 'string') return finish(read, items.slice(at));
      const rest = [holding(item, read), ...items.slice(at + 1)];
      if (pin.keys[read.category] === undefined) return askCode(rest);
      try {
        await depositor.deposit(read, pin, life.signal);
      } catch (error) {
        if (life.signal.aborted) return read.release();
        const obstacle = depositObstacleOf(error);
        return obstacle === 'needs-code' || obstacle === 'code-required' ? askCode(rest) : finish(problemOf(error), rest);
      }
      if (life.signal.aborted) return;
      session.leftover.settle(item.id);
      kept.push(read.category);
    }
    finish('kept', []);
  } finally {
    stopWatching();
  }
}

/** « La publication ou ce média » : la même question que la feuille du code, posée seule. */
export function chooseWhatToKeep(items: readonly KernelKeepItem[], shown: number, text: KernelText): Promise<readonly KernelKeepItem[] | null> {
  const touched = items[shown];
  if (touched === undefined) return Promise.resolve(items);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  return new Promise((done) => {
    const answer = (chosen: readonly KernelKeepItem[] | null): void => {
      done(chosen);
      queueMicrotask(() => {
        root.unmount();
        container.remove();
      });
    };
    root.render(
      <KernelTextProvider value={text}>
        <Sheet title={text.say('kernel.keep.action')} closeLabel={text.say('kernel.close')} presentation="centered" bodyAs="div" onClose={() => answer(null)}>
          <Choice items={items} touched={touched} onChoose={answer} />
        </Sheet>
      </KernelTextProvider>,
    );
  });
}
