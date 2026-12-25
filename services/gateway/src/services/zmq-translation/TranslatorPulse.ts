/**
 * Le pouls du traducteur : quand a-t-il donné signe de vie pour la dernière fois ?
 *
 * Il ne dit rien au repos, il répond seulement aux pings. Le client lui en
 * envoie donc un régulièrement, et tout message reçu compte comme un signe.
 */
import { enhancedLogger } from '../../utils/logger-enhanced';
import { guardedInterval } from '../../utils/guarded-timer';

const logger = enhancedLogger.child({ module: 'TranslatorPulse' });

const PING_EVERY_MS = 15_000;
const MIN_SILENCE_MS = 60_000;

export class TranslatorPulse {
  private readonly silentAfterMs: number;
  private lastHeardAt = Date.now();
  private timer: NodeJS.Timeout | null = null;

  /** Le premier essai d'une demande doit expirer AVANT que le silence soit déclaré. */
  constructor(requestTimeoutMs: number) {
    this.silentAfterMs = Math.max(MIN_SILENCE_MS, requestTimeoutMs + 2 * PING_EVERY_MS);
  }

  /** La connexion ouvre un délai de grâce : le traducteur n'a pas encore pu répondre. */
  start(ping: () => Promise<void>): void {
    this.stop();
    this.heard();
    this.timer = guardedInterval({ name: 'zmq-translator-pulse', everyMs: PING_EVERY_MS, logger, run: ping });
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  heard(): void {
    this.lastHeardAt = Date.now();
  }

  isSilent(): boolean {
    return Date.now() - this.lastHeardAt >= this.silentAfterMs;
  }
}
