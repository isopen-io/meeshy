import { createRoot } from 'react-dom/client';

import { Sheet } from '@/components/sheet';
import type { KernelText } from '@/lib/i18n-kernel';
import { depositObstacleOf } from '@/lib/kernel/kernel-deposit-sender';
import type { KernelDepositor } from '@/lib/kernel/kernel-depositor';
import { isHeld } from '@/lib/kernel/kernel-incoming';
import type { KernelKeepEnd, KernelKeepItem } from '@/lib/kernel/kernel-keep-run';
import { problemOf } from '@/lib/kernel/kernel-laws';
import { holding, type KernelKeepClaim } from '@/lib/kernel/kernel-leftover';
import { mayHaveBeenApplied } from '@/lib/kernel/kernel-refusal';
import type { KernelSession } from '@/lib/kernel/kernel-session';
import type { KernelCategory } from '@/lib/kernel/kernel-wire';

import { Choice } from './kernel-keep-sheet';
import { KernelTextProvider } from './kernel-parts';

export type KernelDepositLot = {
  readonly session: Pick<KernelSession, 'account' | 'watchAccount' | 'leftover' | 'refreshOpen'>;
  readonly depositor: KernelDepositor;
  /** Le compte du geste : un autre arrête tout, sans un mot. */
  readonly owner: string;
  readonly items: readonly KernelKeepItem[];
  /** Un média touché dans une publication : on demande d'abord quoi garder. `null` rendu : renoncé. */
  readonly choose: ((items: readonly KernelKeepItem[]) => Promise<readonly KernelKeepItem[] | null>) | null;
  readonly onEnd: (end: KernelKeepEnd) => void;
  /** Un autre lot envoie déjà tout ceci. */
  readonly onBusy: () => void;
  /** Un refus : la feuille du code reprend ce qui reste, sans message d'erreur ; elle sait ce qui est déjà gardé. */
  readonly onCode: (rest: readonly KernelKeepItem[], kept: readonly KernelCategory[]) => void;
};

/** Sans ce qu'on a écarté depuis. */
const stillWanted = (claim: KernelKeepClaim, items: readonly KernelKeepItem[]): readonly KernelKeepItem[] => items.filter(({ id }) => !claim.signal(id).aborted);

/**
 * L'ajout sans code (#25160), sans feuille. `true` : le lot est pris, il n'y a rien à montrer. `false` : le code. Il ne tient
 * aucune clé du coffre : masquer l'onglet ou verrouiller le Kernel ne l'arrêtent pas, seul le compte qui sort l'arrête.
 * Fermer l'onglet le perd : le reprendre demanderait de garder du clair.
 */
export async function keepWithoutCode(lot: KernelDepositLot): Promise<boolean> {
  const { session, depositor, owner, choose, onBusy, onCode } = lot;
  const claim = session.leftover.claim(lot.items);
  if (claim.items.length === 0) {
    if (lot.items.length > 0) onBusy();
    return true;
  }
  try {
    const { items } = claim;
    const folders = [...new Set(items.map(({ category }) => category))];
    const started = items.flatMap(({ held }) => (held !== undefined && isHeld(held.incoming) ? [held.incoming.provenance.current()] : []));
    const decision = await depositor.decide(folders, started);
    if (session.account() !== owner) return true;
    const wanted = stillWanted(claim, items);
    if (wanted.length === 0) {
      claim.end();
      return true;
    }
    if (decision.kind === 'code' && wanted.length === items.length) {
      claim.end();
      return false;
    }
    const chosen = choose === null ? wanted : await choose(wanted);
    if (decision.kind === 'code') {
      const rest = stillWanted(claim, chosen ?? []);
      claim.end();
      if (rest.length > 0 && session.account() === owner) onCode(rest, []);
      return true;
    }
    claim.end(items.filter((item) => chosen?.includes(item) !== true).map(({ id }) => id));
    if (chosen !== null && session.account() === owner) void depositAll(lot, claim, chosen, decision.pin);
    return true;
  } catch (error) {
    claim.end();
    throw error;
  }
}

async function depositAll({ session, depositor, owner, onEnd, onCode }: KernelDepositLot, claim: KernelKeepClaim, items: readonly KernelKeepItem[], pin: Parameters<KernelDepositor['deposit']>[1]): Promise<void> {
  const stopWatching = session.watchAccount((account) => (account === owner ? undefined : claim.stop()));
  const kept: KernelCategory[] = [];
  const finish = (reason: KernelKeepEnd['reason'], left: readonly KernelKeepItem[]): void => {
    const rest = stillWanted(claim, left);
    session.leftover.put(rest);
    claim.end();
    if (kept.length + rest.length > 0) onEnd({ reason: rest.length === 0 ? 'kept' : reason, kept, rest });
  };
  /** `isDoubtful` : la passerelle l'a peut-être gardé. Le reliquat le tient, feuille du code fermée ou non. */
  const askCode = (left: readonly KernelKeepItem[], isDoubtful: boolean): void => {
    const rest = stillWanted(claim, left);
    if (kept.length > 0 || isDoubtful) session.leftover.put(rest);
    claim.end();
    onCode(rest, kept);
  };
  try {
    for (const [at, item] of items.entries()) {
      const signal = claim.signal(item.id);
      const others = items.slice(at + 1);
      if (signal.aborted) continue;
      const read = await item.read(signal).catch(() => 'generic' as const);
      if (signal.aborted) {
        if (typeof read !== 'string') read.release();
        continue;
      }
      if (typeof read === 'string') return finish(read, [item, ...others]);
      const rest = [holding(item, read), ...others];
      if (pin.keys[read.category] === undefined) return askCode(rest, false);
      try {
        await depositor.deposit(read, pin, signal);
      } catch (error) {
        if (signal.aborted) {
          read.release();
          continue;
        }
        const obstacle = depositObstacleOf(error);
        return obstacle === 'needs-code' || obstacle === 'code-required' ? askCode(rest, mayHaveBeenApplied(error)) : finish(problemOf(error), rest);
      }
      // Validé avant qu'on l'écarte, il est gardé, et se dit gardé.
      claim.end([item.id]);
      session.leftover.settle(item.id);
      kept.push(read.category);
    }
    if (session.account() === owner) finish('kept', []);
  } finally {
    claim.end();
    stopWatching();
    if (kept.length > 0 && session.account() === owner) void session.refreshOpen();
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
