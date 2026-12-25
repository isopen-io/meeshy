import type { QueuedMessagePayload } from '@meeshy/shared/types/delivery-queue';

type PutBack = (entries: readonly QueuedMessagePayload[]) => Promise<void>;

/**
 * Ce qu'un rejeu a retiré de la file, gardé tant qu'on ignore si l'appareil l'a
 * reçu (#26458).
 *
 * Le retrait reste ATOMIQUE — deux connexions ne rejouent pas la même file —,
 * et c'est ce qui rendait une socket coupée irrattrapable : les entrées
 * n'étaient plus nulle part. Les entrées gardées ici sont les formes STOCKÉES,
 * jamais les formes rouvertes : une entrée scellée le reste, et rendre la prise
 * n'écrit aucun clair de plus que ce que la file portait.
 */
export class ReplayHold {
  private entries: readonly QueuedMessagePayload[] = [];
  private putBack: PutBack | null = null;
  private onSettled: (() => void) | null = null;

  /** Appelé par la file, dans la foulée du retrait. */
  keep(entries: readonly QueuedMessagePayload[], putBack: PutBack, onSettled: () => void): void {
    this.entries = entries;
    this.putBack = putBack;
    this.onSettled = onSettled;
  }

  /** Retire des entrées gardées — un message détruit ne doit pas revenir en file. */
  forget(doomed: (entry: QueuedMessagePayload) => boolean): number {
    const kept = this.entries.filter((entry) => !doomed(entry));
    const forgotten = this.entries.length - kept.length;
    this.entries = kept;
    return forgotten;
  }

  /** L'appareil a reçu : plus rien à garder. */
  confirm(): void {
    this.settle();
  }

  /** L'appareil n'a pas reçu : tout retourne d'où ça vient. Sans effet une fois le sort connu. */
  async returnToQueue(): Promise<void> {
    const { entries, putBack } = this;
    this.settle();
    if (putBack && entries.length > 0) await putBack(entries);
  }

  private settle(): void {
    this.entries = [];
    this.putBack = null;
    this.onSettled?.();
    this.onSettled = null;
  }
}
