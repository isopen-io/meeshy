/**
 * La TRACE d'un arrêt du destinataire (#26042), gardée le temps d'une sonnerie : sa réponse HTTP a pu se perdre,
 * et l'app le rejoue. Elle s'écrit avant que l'état du Bring ne s'efface (#14470) : un effacement qui échoue, ou
 * dont la réponse se perd, laisse toujours au rejeu l'état ou la trace.
 */
import { BRING_RING_WINDOW_MS, type BringStopReply } from '@meeshy/shared/types/bring';
import type { CacheStore } from '../CacheStore';
import { NOT_FOUND, UNAVAILABLE, type BringRefusal } from './bringLaw';

type TraceDeps = {
  readonly cache: Pick<CacheStore, 'getStrict' | 'setStrict'>;
  readonly report: (message: string, error: unknown) => void;
};

type StoppedTrace = { readonly toUserId: string; readonly reply?: BringStopReply };

type ReplayedStop = { readonly ok: true; readonly status: number; readonly data: { readonly bringId: string; readonly stopped: true; readonly reply?: BringStopReply } };

const TRACE_SECONDS = Math.ceil(BRING_RING_WINDOW_MS / 1000);
const endedKey = (bringId: string) => `bring:ended:${bringId}`;

export async function rememberStop(
  deps: TraceDeps,
  { bringId, toUserId }: { readonly bringId: string; readonly toUserId: string },
  kept: { readonly reply?: BringStopReply },
): Promise<void> {
  const trace: StoppedTrace = { toUserId, ...kept };
  await deps.cache.setStrict(endedKey(bringId), JSON.stringify(trace), TRACE_SECONDS).catch((error: unknown) => deps.report('Bring stop not remembered', error));
}

/** Le même succès au même destinataire, sans rien écrire ni annoncer une seconde fois ; à tout autre, 404. */
export async function replayedStop(deps: TraceDeps, actorId: string, bringId: string): Promise<ReplayedStop | BringRefusal> {
  let raw: string | null;
  try {
    raw = await deps.cache.getStrict(endedKey(bringId));
  } catch {
    return UNAVAILABLE;
  }
  const trace = raw === null ? null : (JSON.parse(raw) as StoppedTrace);
  if (trace?.toUserId !== actorId) return NOT_FOUND;
  return { ok: true, status: 200, data: { bringId, stopped: true, ...(trace.reply ? { reply: trace.reply } : {}) } };
}

/** L'échec d'un geste, gardé pour plus tard au lieu d'interrompre la suite de l'arrêt. */
export async function failureOf(work: () => Promise<void>): Promise<{ readonly error: unknown } | null> {
  try {
    await work();
    return null;
  } catch (error) {
    return { error };
  }
}
