import { depositObstacleOf } from '@/lib/kernel/kernel-deposit-sender';
import type { KernelDepositor } from '@/lib/kernel/kernel-depositor';
import { contentDigestOf, isHeld, type KernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelKeepEnd, KernelKeepItem } from '@/lib/kernel/kernel-keep-run';
import { isFinalProblem, problemOf, type KernelKeepLoss } from '@/lib/kernel/kernel-laws';
import { holding, type KernelKeepClaim } from '@/lib/kernel/kernel-leftover';
import { mayHaveBeenApplied } from '@/lib/kernel/kernel-refusal';
import type { KernelSession } from '@/lib/kernel/kernel-session';
import type { KernelFolder } from '@/lib/kernel/kernel-wire';

export type KernelDepositLot = {
  readonly session: Pick<KernelSession, 'account' | 'watchAccount' | 'leftover' | 'refreshOpen'>;
  readonly depositor: KernelDepositor;
  /** Le compte du geste : un autre arrête tout, sans un mot. */
  readonly owner: string;
  readonly items: readonly KernelKeepItem[];
  readonly onEnd: (end: KernelKeepEnd) => void;
  /** Un autre lot envoie déjà tout ceci. */
  readonly onBusy: () => void;
  /** Un refus : la feuille du code reprend ce qui reste, sans message d'erreur ; elle sait ce qui est déjà gardé, et si c'est un message. */
  readonly onCode: (rest: readonly KernelKeepItem[], kept: readonly KernelFolder[], isMessage: boolean) => void;
};

/** Sans ce qu'on a écarté depuis. */
const stillWanted = (claim: KernelKeepClaim, items: readonly KernelKeepItem[]): readonly KernelKeepItem[] => items.filter(({ id }) => !claim.signal(id).aborted);

/**
 * L'ajout sans code (#25160), sans feuille. `true` : le lot est pris, il n'y a rien à montrer. `false` : le code. Il ne tient
 * aucune clé du coffre : masquer l'onglet ou verrouiller le Kernel ne l'arrêtent pas, seul le compte qui sort l'arrête.
 * Fermer l'onglet le perd : le reprendre demanderait de garder du clair.
 */
export async function keepWithoutCode(lot: KernelDepositLot): Promise<boolean> {
  const { session, depositor, owner, onBusy, onCode } = lot;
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
    if (decision.kind === 'code') {
      claim.end();
      if (wanted.length === items.length) return false;
      onCode(wanted, [], false);
      return true;
    }
    claim.end(items.filter((item) => !wanted.includes(item)).map(({ id }) => id));
    void depositAll(lot, claim, wanted, decision.pin);
    return true;
  } catch (error) {
    claim.end();
    throw error;
  }
}

/** Le contenu et le dossier d'un média ; `null` pour ce qui n'a pas de jumeau à écarter. */
const contentOf = async ({ category, source }: KernelIncoming, signal: AbortSignal): Promise<string | null> => {
  // Le contenu d'un lien, ou d'un message sans pièce, n'est qu'un palier de zéros : tous se ressemblent.
  if (category === 'KEPT') return null;
  return contentDigestOf(source, () => signal.throwIfAborted()).then((digest) => `${category}:${digest}`).catch(() => null);
};

/** Le même contenu deux fois dans le lot n'y part qu'une. S'il est déjà dans le Kernel, seul le code le dirait : rien ne le cherche (#26489). */
async function depositAll({ session, depositor, owner, onEnd, onCode }: KernelDepositLot, claim: KernelKeepClaim, items: readonly KernelKeepItem[], pin: Parameters<KernelDepositor['deposit']>[1]): Promise<void> {
  const stopWatching = session.watchAccount((account) => (account === owner ? undefined : claim.stop()));
  const kept: KernelFolder[] = [];
  const sent = new Set<string>();
  let isMessage = false;
  let isPieceOnly = false;
  let loss: KernelKeepLoss | null = null;
  const finish = (reason: KernelKeepEnd['reason'], left: readonly KernelKeepItem[]): void => {
    const wanted = stillWanted(claim, left);
    loss = session.leftover.put(wanted) ?? loss;
    const rest = session.leftover.among(wanted.map(({ id }) => id));
    claim.end();
    if (kept.length + rest.length > 0 || loss !== null) onEnd({ reason: rest.length === 0 ? 'kept' : reason, kept, rest, ...(isMessage ? { isMessage } : {}), ...(isPieceOnly ? { pieceOnly: true } : {}), ...(loss === null ? {} : { loss }) });
  };
  /** `isDoubtful` : la passerelle l'a peut-être gardé. Le reliquat le tient, feuille du code fermée ou non. */
  const askCode = (left: readonly KernelKeepItem[], isDoubtful: boolean): void => {
    const rest = stillWanted(claim, left);
    if (kept.length > 0 || isDoubtful) session.leftover.put(rest);
    claim.end();
    onCode(rest, kept, isMessage);
  };
  try {
    for (const [at, item] of items.entries()) {
      const signal = claim.signal(item.id);
      const others = items.slice(at + 1);
      if (signal.aborted) continue;
      const read = await item.read(signal).catch(() => 'generic' as const);
      const content = typeof read === 'string' || items.length === 1 ? null : await contentOf(read, signal);
      if (signal.aborted) {
        if (typeof read !== 'string') read.release();
        continue;
      }
      if (typeof read === 'string' && isFinalProblem(read)) {
        loss = read;
        continue;
      }
      if (typeof read === 'string') return finish(read, [item, ...others]);
      if (content !== null && sent.has(content)) {
        read.release();
        claim.end([item.id]);
        session.leftover.settle(item.id);
        continue;
      }
      const rest = [holding(item, read), ...others];
      if (pin.keys[read.category] === undefined) return askCode(rest, false);
      try {
        await depositor.deposit(read, pin, signal);
      } catch (error) {
        if (signal.aborted) {
          read.release();
          continue;
        }
        const problem = problemOf(error);
        if (isFinalProblem(problem)) {
          session.leftover.settle(item.id);
          read.release();
          loss = problem;
          continue;
        }
        const obstacle = depositObstacleOf(error);
        return obstacle === 'needs-code' || obstacle === 'code-required' ? askCode(rest, mayHaveBeenApplied(error)) : finish(problem, rest);
      }
      // Validé avant qu'on l'écarte, il est gardé, et se dit gardé.
      claim.end([item.id]);
      session.leftover.settle(item.id);
      kept.push(read.category);
      isMessage = read.message !== undefined;
      isPieceOnly ||= item.pieceOnly === true;
      if (content !== null) sent.add(content);
    }
    if (session.account() === owner) finish('kept', []);
  } finally {
    claim.end();
    stopWatching();
    if (kept.length > 0 && session.account() === owner) void session.refreshOpen();
  }
}
