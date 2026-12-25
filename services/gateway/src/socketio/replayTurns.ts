import { guardedTimeout } from '../utils/guarded-timer.js';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { RecentReplays } from './recentReplays';

const logger = enhancedLogger.child({ module: 'ReplayTurns' });

/** Le temps laissé à un rejeu sans réponse quand une autre connexion du même compte attend. */
export const REPLAY_TAKEOVER_MS = 3_000;

/** Ce qu'un tour remet à son rejeu : quand céder la main, et ce que le compte a reçu juste avant. */
export type ReplayTurn = {
  readonly giveUp: AbortSignal;
  readonly arrivedAt: number;
  readonly recent: RecentReplays;
};

type Turn = {
  readonly started: Promise<void>;
  readonly done: Promise<void>;
  readonly giveUp: AbortController;
};

/**
 * Un rejeu à la fois par compte (#26458).
 *
 * Une file en cours de rejeu n'est plus dans Redis : une seconde connexion la
 * trouverait vide et croirait n'avoir rien à recevoir. Elle attend donc le sort
 * du rejeu précédent. Reçu, elle ne trouve rien ; perdu, elle rejoue ce qui est
 * revenu. Et un téléphone qui sort d'un tunnel n'attend pas que le serveur
 * constate la mort de son ancienne socket (45 s au pire) : passé
 * `REPLAY_TAKEOVER_MS`, le rejeu muet rend la file à la connexion qui attend.
 * Un appareil vivant mais plus lent que cela peut recevoir la file deux fois ;
 * les trois clients dédoublonnent par identifiant de message.
 */
export class ReplayTurns {
  private readonly lastTurn = new Map<string, Turn>();
  private readonly recent = new RecentReplays();

  async take(readerKey: string, replay: (turn: ReplayTurn) => Promise<void>): Promise<void> {
    const arrivedAt = performance.now();
    const previous = this.lastTurn.get(readerKey);
    const giveUp = new AbortController();
    const started = previous ? endOf(previous) : Promise.resolve();
    const done = started.then(() => replay({ giveUp: giveUp.signal, arrivedAt, recent: this.recent }));
    const turn: Turn = { started, done, giveUp };
    this.lastTurn.set(readerKey, turn);
    try {
      await done;
    } finally {
      if (this.lastTurn.get(readerKey) === turn) this.lastTurn.delete(readerKey);
    }
  }
}

/** L'attente ne court qu'à partir du début du tour : un rejeu ne paie pas celui qui le précède. */
async function endOf(turn: Turn): Promise<void> {
  await turn.started;
  const takeover = guardedTimeout({
    name: 'offline-replay-takeover',
    afterMs: REPLAY_TAKEOVER_MS,
    logger,
    run: () => turn.giveUp.abort(),
  });
  await turn.done.catch(() => undefined);
  clearTimeout(takeover);
}
