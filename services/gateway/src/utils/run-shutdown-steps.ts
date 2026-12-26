import { withTimeout } from './with-timeout';

export type ShutdownStep = {
  readonly name: string;
  /** Rien à fermer si le service n'a jamais été monté : `undefined` suffit. */
  readonly stop: () => unknown;
  readonly deadlineMs?: number;
};

type ShutdownLogger = { info(message: string): void; error(message: string, error?: unknown): void };

/** Docker tue la passerelle 45 s après l'ordre, dont 20 s de vidange : une fermeture qui pend ne prend pas tout le reste. */
export const SHUTDOWN_STEP_DEADLINE_MS = 5_000;

/**
 * Ferme tout, dans l'ordre donné (#26468) : une étape qui échoue ou qui ne
 * revient pas ne prive aucune des suivantes de sa fermeture. Rejette à la fin en
 * nommant celles qui n'ont pas abouti, pour garder le code de sortie d'erreur.
 */
export async function runShutdownSteps(steps: readonly ShutdownStep[], logger: ShutdownLogger): Promise<void> {
  const failures: string[] = [];
  for (const { name, stop, deadlineMs = SHUTDOWN_STEP_DEADLINE_MS } of steps) {
    try {
      await withTimeout(Promise.resolve().then(stop), deadlineMs, `no end after ${deadlineMs} ms`);
      logger.info(`✓ ${name} stopped`);
    } catch (error) {
      failures.push(name);
      logger.error(`❌ ${name} did not stop properly`, error);
    }
  }
  if (failures.length > 0) throw new Error(`Incomplete shutdown: ${failures.join(', ')}`);
}
