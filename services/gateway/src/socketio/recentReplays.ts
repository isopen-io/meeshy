/** La temporisation de reconnexion d'une app monte à 16 s, plus ou moins la moitié. */
export const SIBLING_SOCKET_WINDOW_MS = 30_000;

type RecentReplay = { readonly emittedAt: number; readonly conversationIds: readonly string[] };

/**
 * Les fils dont un compte vient de recevoir la file hors ligne (#26458).
 *
 * L'app iOS ouvre deux sockets, et celle du fil social n'écoute pas les
 * messages. Admise la première, elle reçoit la file et en prouve la réception ;
 * l'autre arrive et ne trouve plus rien. On lui nomme donc les fils à relire.
 * Des identifiants, jamais les charges : un message modifié ou détruit
 * entre-temps se relit tel qu'il est.
 */
export class RecentReplays {
  private readonly byReader = new Map<string, readonly RecentReplay[]>();

  note(readerKey: string, replay: RecentReplay): void {
    const replays = [...this.fresh(readerKey), replay];
    // Retiré puis reposé : la carte reste rangée du compte le plus ancien au plus récent.
    this.byReader.delete(readerKey);
    this.byReader.set(readerKey, replays);
    this.dropExpired();
  }

  /** Les fils livrés AVANT cette arrivée : une socket déjà dans le salon a tout reçu. */
  missedBy(readerKey: string, arrivedAt: number): string[] {
    const missed = this.fresh(readerKey).filter(({ emittedAt }) => emittedAt <= arrivedAt);
    return [...new Set(missed.flatMap(({ conversationIds }) => conversationIds))];
  }

  private fresh(readerKey: string): readonly RecentReplay[] {
    return (this.byReader.get(readerKey) ?? []).filter(isFresh);
  }

  private dropExpired(): void {
    for (const [readerKey, replays] of this.byReader) {
      if (replays.some(isFresh)) return;
      this.byReader.delete(readerKey);
    }
  }
}

function isFresh({ emittedAt }: RecentReplay): boolean {
  return performance.now() - emittedAt <= SIBLING_SOCKET_WINDOW_MS;
}
