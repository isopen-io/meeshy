import { KernelRefused } from './kernel-refusal';

const TIMES = 3;
/** Au-delà, la porte aurait l'air bloquée : on dit que le serveur ne répond pas. */
const LONGEST_WAIT_MS = 10_000;

export const waitFor = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * La base a manqué pendant qu'un code se vérifie (#26665) : la MÊME demande, donc le même essai, se refait quand la
 * passerelle le dit, trois fois au plus. Si elle a rendu la place entre-temps, rien n'est compté : `attempt-lost`.
 */
export async function askAgain<T>(ask: () => Promise<T>, wait: (ms: number) => Promise<void>, left = TIMES): Promise<T> {
  try {
    return await ask();
  } catch (error) {
    const refusal = error instanceof KernelRefused ? error.refusal : null;
    if (refusal?.kind === 'no-attempt' && left < TIMES) throw new KernelRefused({ kind: 'attempt-lost' });
    const after = refusal?.kind === 'unavailable' ? refusal.retryAfterMs : undefined;
    if (left === 0 || after === undefined || after > LONGEST_WAIT_MS) throw error;
    await wait(after);
  }
  return askAgain(ask, wait, left - 1);
}
