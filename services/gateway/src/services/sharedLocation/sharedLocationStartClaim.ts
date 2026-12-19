/**
 * LA PRISE DU POINTEUR au démarrage d'un partage temporaire de position (#16980, #19284, #19288),
 * sortie du relais : un démarrage AVEC position, ou une LISTE SEULE qui ne fait que retirer.
 * Ce module range et prend ; il n'émet rien — l'éventail reste au relais.
 */
import { randomUUID } from 'node:crypto';
import { SHARED_LOCATION_PRECISIONS, type SharedLocationPrecision } from '@meeshy/shared/types/shared-location';
import {
  claimSharedLocation,
  currentSharedLocationSession,
  dropSharedLocationSession,
  readCurrentSharedLocationSealed,
  readSharedLocationSession,
  storeSharedLocation,
  storeSharedLocationIfCurrent,
  type SharedLocationCache,
  type SharedLocationState,
} from './sharedLocationStore';
import { isNamedStart, startedAfter } from './sharedLocationStartName';
import { deadlineOf, liveRecipients } from './sharedLocationRecipients';

type StartClaimDeps = { readonly cache: SharedLocationCache };

/** Pourquoi une prise n'a pas eu lieu ; le relais en fait l'accusé. `nobody-left` : la liste seule ne sert plus personne. */
export type StartRefusal = 'started-elsewhere' | 'fixed-point' | 'stopped' | 'unavailable' | 'not-sharing' | 'nobody-left';

const coarser = (a: SharedLocationPrecision, b: SharedLocationPrecision): SharedLocationPrecision =>
  SHARED_LOCATION_PRECISIONS.indexOf(a) >= SHARED_LOCATION_PRECISIONS.indexOf(b) ? a : b;

const earlier = (a: string, b: string): string => (Date.parse(a) <= Date.parse(b) ? a : b);

/**
 * La LISTE SEULE (#19284, #18580) appliquée au partage `current` : elle ne fait que RETIRER.
 * Une personne que `current` ne sert plus (jamais choisie, retirée ailleurs, échue) est
 * ignorée — une liste périmée ne la fait pas revenir ; la précision ne peut que baisser ; le
 * terme et chaque échéance ne peuvent que se rapprocher. La position, son heure et la maille
 * retenue de qui garde sa précision viennent de `current` : le point n'est pas rafraîchi. Le
 * seuil de sortie du fantôme (`servableFrom`) suit le point qu'il garde ; la batterie ne peut
 * que se retirer (`shareBattery: false`), jamais s'ajouter.
 * `null` : personne ne reste.
 */
export function listOnlyState(
  current: SharedLocationState,
  wanted: { readonly recipients: SharedLocationState['recipients']; readonly shareBattery: boolean | undefined },
  term: string,
  now: number,
): Omit<SharedLocationState, 'sessionId'> | null {
  const live = new Map(liveRecipients(current, now).map((recipient) => [recipient.userId.toLowerCase(), recipient]));
  const expiresAt = earlier(term, current.expiresAt);
  const recipients = wanted.recipients.flatMap((recipient) => {
    const kept = live.get(recipient.userId);
    if (!kept) return [];
    const precision = coarser(recipient.precision, kept.precision);
    const deadline = earlier(earlier(recipient.expiresAt ?? expiresAt, deadlineOf(current, kept.userId)), expiresAt);
    return [{
      userId: recipient.userId,
      precision,
      ...(kept.cell !== undefined && kept.precision === precision ? { cell: kept.cell } : {}),
      ...(Date.parse(deadline) < Date.parse(expiresAt) ? { expiresAt: deadline } : {}),
    }];
  });
  if (recipients.length === 0) return null;
  const servableFrom = current.servableFrom === undefined ? {} : { servableFrom: current.servableFrom };
  const shareBattery = current.shareBattery === true && wanted.shareBattery !== false ? { shareBattery: true as const } : {};
  const startedAt = current.startedAt === undefined ? {} : { startedAt: current.startedAt };
  const source = current.source === 'manual' ? { source: 'manual' as const } : {};
  return { recipients, position: current.position, updatedAt: current.updatedAt, expiresAt, ...startedAt, ...servableFrom, ...shareBattery, ...source };
}

/** Un démarrage sans source dont le pointeur bouge sous lui relit et retente, au plus autant de fois. */
const START_CLAIM_ATTEMPTS = 3;

/** Une liste seule RETIRE des personnes : elle relit plus longtemps qu'un démarrage avant de rendre `UNAVAILABLE`. */
const LIST_ONLY_CLAIM_ATTEMPTS = 6;

export type ListOnlyRequest = {
  readonly generation: string;
  readonly recipients: SharedLocationState['recipients'];
  readonly shareBattery: boolean | undefined;
  readonly term: string;
  readonly expected: string | undefined;
  readonly now: number;
};

/**
 * La LISTE SEULE prend le pointeur avec son état DÉFINITIF (#19288) : la prise est conditionnée
 * à la session lue ET à son état rangé, octet pour octet. Une position, un retrait ou une sortie
 * de fantôme écrits par un autre appareil entre la lecture et la prise font relire et recommencer ;
 * une fois la prise faite, plus rien ne réécrit la nouvelle session, donc une position qu'un autre
 * appareil y pose ensuite n'est jamais remplacée par un point plus ancien.
 */
export async function claimListOnly(
  deps: StartClaimDeps,
  emitterId: string,
  request: ListOnlyRequest,
): Promise<{ readonly state: SharedLocationState; readonly replaced: SharedLocationState } | { readonly refused: StartRefusal }> {
  const sessionId = randomUUID();
  const refuse = async (refused: StartRefusal) => {
    await dropSharedLocationSession(deps.cache, emitterId, sessionId);
    return { refused };
  };
  for (let attempt = 0; attempt < LIST_ONLY_CLAIM_ATTEMPTS; attempt += 1) {
    const read = await readCurrentSharedLocationSealed(deps.cache, emitterId, request.now);
    if (!isNamedStart(request.expected, read?.state ?? null)) return refuse('started-elsewhere');
    if (!read) return refuse('not-sharing');
    const listed = listOnlyState(read.state, { recipients: request.recipients, shareBattery: request.shareBattery }, request.term, request.now);
    if (!listed) return refuse('nobody-left');
    const state: SharedLocationState = { sessionId, ...listed };
    await storeSharedLocation(deps.cache, emitterId, state, request.now);
    const claim = await claimSharedLocation(deps.cache, emitterId, request.generation, state, request.now, read.state.sessionId, read.sealed);
    if (claim.claimed) return { state, replaced: read.state };
    if (!claim.moved) return refuse('stopped');
  }
  return refuse('unavailable');
}

export type PositionStartRequest = ListOnlyRequest & {
  readonly position: SharedLocationState['position'];
  readonly manual: boolean;
  readonly guarded: boolean;
};

/**
 * Un démarrage AVEC position prend le pointeur. Sans source (client d'avant #20087), ou avec
 * `expectedStartedAt` (#20249), la prise est conditionnée au pointeur lu, et relit si elle a bougé.
 */
export async function claimPositionStart(
  deps: StartClaimDeps,
  emitterId: string,
  request: PositionStartRequest,
): Promise<{ readonly state: SharedLocationState; readonly previous: SharedLocationState | null } | { readonly refused: StartRefusal }> {
  let pointer = await currentSharedLocationSession(deps.cache, emitterId);
  let previous = pointer === null ? null : await readSharedLocationSession(deps.cache, emitterId, pointer, request.now);
  if (!isNamedStart(request.expected, previous)) return { refused: 'started-elsewhere' };
  if (request.guarded && previous?.source === 'manual') return { refused: 'fixed-point' };
  const sessionId = randomUUID();
  const basis = previous;
  let state: SharedLocationState = {
    sessionId, recipients: request.recipients, position: request.position, updatedAt: new Date(request.now).toISOString(), expiresAt: request.term, startedAt: startedAfter(request.now, previous),
    ...(request.shareBattery === true ? { shareBattery: true as const } : {}),
    ...(request.manual ? { source: 'manual' as const } : {}),
  };
  await storeSharedLocation(deps.cache, emitterId, state, request.now);
  let claim = await claimSharedLocation(deps.cache, emitterId, request.generation, state, request.now, request.guarded || request.expected !== undefined ? pointer : undefined);
  for (let attempt = 1; claim.moved && attempt < START_CLAIM_ATTEMPTS; attempt += 1) {
    pointer = await currentSharedLocationSession(deps.cache, emitterId);
    previous = pointer === null ? null : await readSharedLocationSession(deps.cache, emitterId, pointer, request.now);
    if (!isNamedStart(request.expected, previous)) {
      await dropSharedLocationSession(deps.cache, emitterId, state.sessionId);
      return { refused: 'started-elsewhere' };
    }
    if (request.guarded && previous?.source === 'manual') {
      await dropSharedLocationSession(deps.cache, emitterId, state.sessionId);
      return { refused: 'fixed-point' };
    }
    claim = await claimSharedLocation(deps.cache, emitterId, request.generation, state, request.now, pointer);
  }
  if (!claim.claimed) {
    await dropSharedLocationSession(deps.cache, emitterId, state.sessionId);
    return { refused: claim.moved ? 'unavailable' : 'stopped' };
  }
  if (claim.displaced !== null && claim.displaced !== basis?.sessionId) {
    const displaced = await readSharedLocationSession(deps.cache, emitterId, claim.displaced, request.now);
    const startedAt = startedAfter(Date.parse(state.startedAt ?? new Date(request.now).toISOString()), displaced);
    if (startedAt !== state.startedAt) {
      state = { ...state, startedAt };
      if (!(await storeSharedLocationIfCurrent(deps.cache, emitterId, state, request.now))) return { refused: 'stopped' };
    }
  }
  return { state, previous };
}
