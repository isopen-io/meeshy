/** Réessayer seul alors que l'appareil se croit en ligne : à délai croissant, plafonné. */
export const SEND_RETRY_DELAYS_MS: readonly number[] = [5_000, 15_000, 60_000, 300_000];

export type Schedule = (work: () => void, ms: number) => void;

const defaultSchedule: Schedule = (work, ms) => {
  const handle: unknown = setTimeout(work, ms);
  if (typeof handle === 'object' && handle !== null && 'unref' in handle && typeof handle.unref === 'function') handle.unref();
};

export type RetryLater = {
  /** Une seule relance armée à la fois ; chacune attend plus que la précédente, sans dépasser `atMost`. */
  readonly arm: (atMost?: number) => void;
  /** Plus rien n'attend : la prochaine relance repart du délai le plus court. */
  readonly calm: () => void;
};

export function retryLater(work: () => void, schedule: Schedule = defaultSchedule): RetryLater {
  let attempt = 0;
  let armed = false;
  return {
    arm: (atMost = Number.POSITIVE_INFINITY) => {
      if (armed) return;
      const delay = Math.min(atMost, SEND_RETRY_DELAYS_MS[Math.min(attempt, SEND_RETRY_DELAYS_MS.length - 1)] ?? 300_000);
      attempt += 1;
      armed = true;
      schedule(() => {
        armed = false;
        work();
      }, delay);
    },
    calm: () => {
      if (!armed) attempt = 0;
    },
  };
}
