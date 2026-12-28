import { withTimeout } from '../utils/with-timeout';

/** Sous le délai d'une étape de fermeture (`SHUTDOWN_STEP_DEADLINE_MS`). */
const STOP_WAIT_MS = 4_000;

const running = new Set<Promise<void>>();
let stopping = false;

/** La passerelle s'arrête : un envoi finit le destinataire ou la page en cours, et n'en commence pas d'autre. */
export const broadcastsStopping = (): boolean => stopping;

export const allowBroadcasts = (): void => {
  stopping = false;
};

export function followBroadcast(send: Promise<void>): Promise<void> {
  running.add(send);
  return send.finally(() => running.delete(send));
}

/** Laisse chaque envoi finir ce qu'il a commencé, et l'écrire : la passerelle suivante reprend là (#26478). */
export async function stopBroadcasts(): Promise<void> {
  stopping = true;
  if (running.size === 0) return;
  await withTimeout(Promise.allSettled([...running]), STOP_WAIT_MS).catch(() => undefined);
}
