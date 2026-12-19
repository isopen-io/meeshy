/**
 * L'OUBLI d'une position connue (#24979, décision du porteur sur la PR #24974).
 *
 * Un lecteur garde sur sa carte la dernière position d'un partage arrêté, sept jours (#24976), et la
 * réponse « Tu es où ? » (#23174). Trois gestes la lui retirent, AVANT tout nouveau service :
 * - l'émetteur entre en fantôme : chacun de ses amis oublie, et la sortie ne rend rien — seul un
 *   partage servi après fait revenir une position ;
 * - un blocage, dans un sens ou dans l'autre : les deux oublient ;
 * - une baisse de cercle : les deux oublient, puis le serveur ressert ce que le nouveau niveau permet.
 *
 * L'oubli se range chez le lecteur, sept jours — la durée de ce que l'appareil garde —, et se lit au
 * rattrapage (`GET /relations/locations?include=forgotten`). Il ne part EN DIRECT
 * (`location:share-forgotten`, `{ userId, at }`) que vers l'AUTEUR du geste, pour ses autres
 * appareils : la baisse et le blocage sont silencieux pour l'autre (RG-07), et l'entrée en fantôme
 * ne se distingue pas d'un arrêt (#13937) — aucun événement ne part donc vers qui le subit. Rien
 * d'autre que qui et quand : aucune position, aucune raison. Une panne du rangement est rapportée,
 * elle n'arrête jamais le geste qui l'appelle.
 */
import {
  SHARED_LOCATION_LAST_SEEN_KEPT_SECONDS,
  type SharedLocationForgottenEventData,
} from '@meeshy/shared/types/shared-location';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { SharedLocationIo } from './sharedLocationRelay';

export type SharedLocationForgetStore = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
};

export type SharedLocationForgetDeps = {
  readonly store: SharedLocationForgetStore;
  readonly io: SharedLocationIo | undefined;
  readonly now: () => number;
  readonly report: (error: unknown) => void;
};

type Forgotten = Readonly<Record<string, string>>;

const KEPT_MS = SHARED_LOCATION_LAST_SEEN_KEPT_SECONDS * 1000;
const keyOf = (readerId: string): string => `shared-location-forgotten:{${readerId.toLowerCase()}}`;

function parse(raw: string | null): Forgotten {
  if (raw === null) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch {
    return {};
  }
}

const living = (forgotten: Forgotten, now: number): Forgotten =>
  Object.fromEntries(Object.entries(forgotten).filter(([, at]) => {
    const time = Date.parse(at);
    return Number.isFinite(time) && now - time < KEPT_MS;
  }));

async function remember(deps: SharedLocationForgetDeps, readerId: string, emitterId: string, at: string): Promise<void> {
  const now = deps.now();
  const kept = living(parse(await deps.store.get(keyOf(readerId))), now);
  await deps.store.set(keyOf(readerId), JSON.stringify({ ...kept, [emitterId.toLowerCase()]: at }), SHARED_LOCATION_LAST_SEEN_KEPT_SECONDS);
}

const tell = (io: SharedLocationIo | undefined, readerId: string, data: SharedLocationForgottenEventData): void => {
  try {
    io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.SHARED_LOCATION_FORGOTTEN, data);
  } catch {
    /* rien : l'oubli est rangé, le rattrapage le dira */
  }
};

/**
 * Chaque lecteur oublie ce qu'il tient de `emitterId` jusqu'à maintenant. `live` : le lecteur est
 * l'auteur du geste, et ses appareils l'apprennent en direct. Ne lève jamais.
 */
export async function forgetSharedLocationFor(
  deps: SharedLocationForgetDeps,
  params: { readonly emitterId: string; readonly readerIds: readonly string[]; readonly live?: boolean },
): Promise<void> {
  const at = new Date(deps.now()).toISOString();
  const readers = [...new Set(params.readerIds.map((id) => id.toLowerCase()))].filter((id) => id !== params.emitterId.toLowerCase());
  await Promise.all(
    readers.map(async (readerId) => {
      try {
        await remember(deps, readerId, params.emitterId, at);
      } catch (error) {
        deps.report(error);
      }
      if (params.live) tell(deps.io, readerId, { userId: params.emitterId, at });
    }),
  );
}

/** Le blocage et la baisse : chacun des deux oublie l'autre ; l'auteur l'apprend en direct, l'autre au rattrapage. */
export async function forgetSharedLocationBetween(deps: SharedLocationForgetDeps, pair: { readonly actorId: string; readonly otherId: string }): Promise<void> {
  await forgetSharedLocationFor(deps, { emitterId: pair.actorId, readerIds: [pair.otherId] });
  await forgetSharedLocationFor(deps, { emitterId: pair.otherId, readerIds: [pair.actorId], live: true });
}

/** Les oublis rangés chez `readerId`, ceux des sept derniers jours, triés par émetteur. */
export async function sharedLocationForgottenFor(deps: Pick<SharedLocationForgetDeps, 'store' | 'now'>, readerId: string): Promise<readonly SharedLocationForgottenEventData[]> {
  const kept = living(parse(await deps.store.get(keyOf(readerId))), deps.now());
  return Object.entries(kept)
    .map(([userId, at]) => ({ userId, at }))
    .sort((a, b) => a.userId.localeCompare(b.userId));
}
