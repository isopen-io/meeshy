/**
 * LE PARTAGE TEMPORAIRE EN COURS d'un compte (#14109, #16980) — COMPLET, scellé au repos.
 *
 * Décision du porteur (2026-11-07) : le serveur garde la position entière et la liste
 * des destinataires avec leur précision, pour qu'une remontée de lien fasse revenir la
 * dernière position sans nouvel envoi, et il tronque au service. Ce qui est rangé dans
 * le cache partagé est SCELLÉ par `secret-at-rest` (AES-256-GCM), lié au compte comme
 * données authentifiées : une valeur recopiée sous la clé d'un autre ne s'ouvre pas.
 * Jamais de coordonnée ni de destinataire en clair, en cache ou en journal.
 *
 * Rien n'est gardé au-delà du terme du partage : la durée de vie de la clé EST le
 * temps restant, et `location:share-stop` l'efface. Aucun historique. Une valeur
 * illisible ou échue vaut « rien ».
 */
import {
  SHARED_LOCATION_ARRIVAL_DISTANCE_MAX_METERS,
  SHARED_LOCATION_ARRIVAL_ETA_MAX_SECONDS,
  SHARED_LOCATION_MOTIONS,
  SHARED_LOCATION_PRECISIONS,
  type SharedLocationMotion,
  type SharedLocationPosition,
  type SharedLocationPrecision,
} from '@meeshy/shared/types/shared-location';

type SharedLocationArrival = NonNullable<SharedLocationPosition['arrival']>;
import { createHmac } from 'node:crypto';
import { RETIRING_TTL_SECONDS, type SharedLocationKv } from './sharedLocationKv';
import { readerKeySecret } from '../posts/readerKey';
import { noteSharedLocationHeld } from './sharedLocationForget';
import { hasValidSecretsKey, isSealedSecret, openSecret, sealSecret } from '../../utils/secret-at-rest';

/** Le centre de la maille que le lecteur flouté voit : retenu tant que l'émetteur ne s'en éloigne pas d'une marge. */
export type SharedLocationCell = { readonly latitude: number; readonly longitude: number };

/** `expiresAt` : l'échéance de CETTE personne, plus proche que le terme du partage (#18205) ; absente, le terme vaut. */
export type SharedLocationRecipient = {
  readonly userId: string;
  readonly precision: SharedLocationPrecision;
  readonly cell?: SharedLocationCell;
  readonly expiresAt?: string;
};

export type SharedLocationState = {
  /** Le partage auquel cet état appartient : chaque `start` en ouvre un nouveau, que seul le pointeur rend courant. */
  readonly sessionId: string;
  readonly recipients: readonly SharedLocationRecipient[];
  readonly position: SharedLocationPosition;
  readonly updatedAt: string;
  readonly expiresAt: string;
  /** Le début du partage (#19458) ; absent d'un état rangé avant lui. */
  readonly startedAt?: string;
  /**
   * La sortie du fantôme global (#19203) : une position antérieure ne se sert plus, seule la
   * suivante repart. Absente (tout partage rangé avant), tout se sert.
   */
  readonly servableFrom?: string;
  /**
   * « Partager aussi ma batterie — pendant le partage seulement » (#19204) : l'accord vit et meurt
   * avec CE partage. Absent (tout partage rangé avant, ou sans la bascule) : rien n'est accordé.
   */
  readonly shareBattery?: true;
  /**
   * Le point est CHOISI à la main (#19557) : fixe, jamais remplacé par une mise à jour d'appareil (#20087). Absent
   * (tout partage rangé avant, ou parti d'un relevé) : la position est celle d'un appareil.
   */
  readonly source?: 'manual';
};

export type SharedLocationCache = SharedLocationKv;

const tagOf = (userId: string): string => `{${userId.toLowerCase()}}`;
const keyOf = (userId: string, sessionId: string): string => `shared-location:${tagOf(userId)}:${sessionId}`;
const pointerKeyOf = (userId: string): string => `shared-location-current:${tagOf(userId)}`;
/** Sans durée de vie tant que le compte vit : une génération ne revient jamais en arrière (une par compte). */
const generationKeyOf = (userId: string): string => `shared-location-gen:${tagOf(userId)}`;
const retiringKeyOf = (userId: string): string => `shared-location-retiring:${tagOf(userId)}`;
const seenKeyOf = (userId: string, sessionId: string): string => `shared-location-seen:${tagOf(userId)}:${sessionId}`;
/** Ceux à qui une session a EFFECTIVEMENT émis un point (#19288) : noté après la relecture du pointeur, jamais avant. */
const deliveredKeyOf = (userId: string, sessionId: string): string => `shared-location-seen:${tagOf(userId)}:delivered:${sessionId}`;
const pointerKeys = (userId: string) => ({ generation: generationKeyOf(userId), pointer: pointerKeyOf(userId), retiring: retiringKeyOf(userId) });

/**
 * L'empreinte d'un lecteur dans l'ensemble des servis d'UNE session : HMAC à clé secrète,
 * salée par la session — aucun identifiant en clair, et deux sessions ne se relient pas.
 */
const seenMemberOf = (sessionId: string, readerId: string): string =>
  createHmac('sha256', readerKeySecret()).update(`shared-location-seen:${sessionId}:${readerId.toLowerCase()}`).digest('hex');
const SESSION_ID = /^[0-9a-f-]{36}$/;
const validSession = (value: string | null): string | null => (value !== null && SESSION_ID.test(value) ? value : null);
const contextOf = (userId: string): string => `SharedLocation.state:${userId.toLowerCase()}`;

const isPrecision = (value: unknown): value is SharedLocationPrecision =>
  typeof value === 'string' && (SHARED_LOCATION_PRECISIONS as readonly string[]).includes(value);

const isCoordinate = (value: unknown, bound: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= bound;

function parseCell(value: unknown): SharedLocationCell | null {
  const position = parsePosition(value);
  return position ? { latitude: position.latitude, longitude: position.longitude } : null;
}

function parseRecipient(value: unknown): SharedLocationRecipient | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.userId !== 'string' || !isPrecision(row.precision)) return null;
  const cell = parseCell(row.cell);
  if (row.expiresAt !== undefined && (typeof row.expiresAt !== 'string' || Number.isNaN(Date.parse(row.expiresAt)))) return null;
  const expiresAt = typeof row.expiresAt === 'string' ? { expiresAt: row.expiresAt } : {};
  return { userId: row.userId, precision: row.precision, ...(cell ? { cell } : {}), ...expiresAt };
}

const isCount = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;

/** L'arrivée rangée (#24706) : illisible, elle vaut « aucune », et la position reste servie. */
function parseArrival(value: unknown): SharedLocationArrival | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  return isCount(row.etaSeconds, SHARED_LOCATION_ARRIVAL_ETA_MAX_SECONDS) && isCount(row.remainingMeters, SHARED_LOCATION_ARRIVAL_DISTANCE_MAX_METERS)
    ? { etaSeconds: row.etaSeconds, remainingMeters: row.remainingMeters }
    : null;
}

function parsePosition(value: unknown): SharedLocationPosition | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (!isCoordinate(row.latitude, 90) || !isCoordinate(row.longitude, 180)) return null;
  const accuracy = typeof row.accuracy === 'number' && Number.isFinite(row.accuracy) && row.accuracy >= 0 ? row.accuracy : undefined;
  const motion = (SHARED_LOCATION_MOTIONS as readonly unknown[]).includes(row.motion) ? { motion: row.motion as SharedLocationMotion } : {};
  const arrival = parseArrival(row.arrival);
  return { latitude: row.latitude, longitude: row.longitude, ...(accuracy === undefined ? {} : { accuracy }), ...motion, ...(arrival ? { arrival } : {}) };
}

function parseState(raw: string): SharedLocationState | null {
  const value: unknown = JSON.parse(raw);
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  const position = parsePosition(row.position);
  if (!position || !Array.isArray(row.recipients) || typeof row.sessionId !== 'string') return null;
  if (typeof row.updatedAt !== 'string' || typeof row.expiresAt !== 'string') return null;
  const recipients = row.recipients.map(parseRecipient);
  if (recipients.some((recipient) => recipient === null)) return null;
  const startedAt = typeof row.startedAt === 'string' && !Number.isNaN(Date.parse(row.startedAt)) ? { startedAt: row.startedAt } : {};
  const servableFrom = typeof row.servableFrom === 'string' && !Number.isNaN(Date.parse(row.servableFrom)) ? { servableFrom: row.servableFrom } : {};
  const shareBattery = row.shareBattery === true ? { shareBattery: true as const } : {};
  const source = row.source === 'manual' ? { source: 'manual' as const } : {};
  return { sessionId: row.sessionId, recipients: recipients as SharedLocationRecipient[], position, updatedAt: row.updatedAt, expiresAt: row.expiresAt, ...startedAt, ...servableFrom, ...shareBattery, ...source };
}

const ttlOf = (state: Pick<SharedLocationState, 'expiresAt'>, now: number): number =>
  Math.max(1, Math.ceil((Date.parse(state.expiresAt) - now) / 1000));

const sealed = (userId: string, state: SharedLocationState): string => sealSecret(JSON.stringify(state), contextOf(userId));

/** La génération courante : un arrêt l'avance, et un démarrage ne prend le pointeur que dans celle qu'il a lue. */
export async function sharedLocationGeneration(cache: SharedLocationCache, userId: string): Promise<string> {
  return (await cache.get(generationKeyOf(userId))) ?? '0';
}

/**
 * Range le partage COMPLET, scellé, jusqu'à son terme, sous la clé de SA session, AVANT de le
 * rendre courant. Sans clé de scellement dans un environnement servi, LÈVE : rien n'est rangé en clair.
 */
export async function storeSharedLocation(cache: SharedLocationCache, userId: string, state: SharedLocationState, now: number): Promise<void> {
  await cache.set(keyOf(userId, state.sessionId), sealed(userId, state), ttlOf(state, now));
}

/**
 * Rend `state` courant si la génération est encore `generation` — et, avec `expected`, si le pointeur désigne encore
 * cette session (`null` : aucune) ; rend la session REMPLACÉE (atomique). `moved` : seul le pointeur avait bougé.
 * Avec `expectedSealed` (#19288), l'état rangé de `expected` doit aussi être celui qui a été lu, octet pour octet :
 * une position écrite sur la session lue avant la prise rend `moved`.
 */
export async function claimSharedLocation(
  cache: SharedLocationCache,
  userId: string,
  generation: string,
  state: SharedLocationState,
  now: number,
  expected?: string | null,
  expectedSealed?: string,
): Promise<{ readonly claimed: boolean; readonly displaced: string | null; readonly moved: boolean }> {
  const expectedState = typeof expected === 'string' && expectedSealed !== undefined ? { expectedState: { key: keyOf(userId, expected), value: expectedSealed } } : {};
  const result = await cache.claim(
    pointerKeys(userId),
    { generation, session: state.sessionId, ttlSeconds: ttlOf(state, now), ...(expected === undefined ? {} : { expected }), ...expectedState },
  );
  return { claimed: result.claimed, displaced: validSession(result.displaced), moved: result.moved === true };
}

/** Une nouvelle position, écrite SEULEMENT si sa session est encore courante (atomique). */
export async function storeSharedLocationIfCurrent(cache: SharedLocationCache, userId: string, state: SharedLocationState, now: number): Promise<boolean> {
  return cache.setIfCurrent(
    { pointer: pointerKeyOf(userId), state: keyOf(userId, state.sessionId) },
    { session: state.sessionId, value: sealed(userId, state), ttlSeconds: ttlOf(state, now) },
  );
}

/** Arrête : la génération avance, le pointeur part, et la session qu'il désignait est rendue (atomique). */
export async function advanceSharedLocationGeneration(cache: SharedLocationCache, userId: string): Promise<string | null> {
  return validSession(await cache.advance(pointerKeys(userId)));
}

/** Les sessions remplacées ou arrêtées dont le retrait n'est pas encore fait. */
export async function retiringSharedLocationSessions(cache: SharedLocationCache, userId: string): Promise<readonly string[]> {
  return (await cache.retiring(retiringKeyOf(userId))).filter((session) => validSession(session) !== null);
}

/** Efface une session retirée : son état, ses servis, et sa place dans l'ensemble « à retirer » (en dernier). */
export async function forgetRetiredSharedLocationSession(cache: SharedLocationCache, userId: string, sessionId: string): Promise<void> {
  await cache.del(keyOf(userId, sessionId));
  await cache.del(seenKeyOf(userId, sessionId));
  await cache.del(deliveredKeyOf(userId, sessionId));
  await cache.retired(retiringKeyOf(userId), sessionId);
}

/** Note, AVANT de les servir, ceux qu'une session sert ; l'ensemble vit jusqu'au terme du partage. */
export async function markSharedLocationSeen(cache: SharedLocationCache, userId: string, state: SharedLocationState, readerIds: readonly string[], now: number): Promise<void> {
  await cache.markSeen(seenKeyOf(userId, state.sessionId), readerIds.map((id) => seenMemberOf(state.sessionId, id)), ttlOf(state, now));
  await noteSharedLocationHeld(cache, userId, readerIds, now);
}

/** Parmi `readerIds`, ceux que la session `sessionId` a servis (et à qui la fin n'est pas encore partie). */
export async function sharedLocationSeenAmong(cache: SharedLocationCache, userId: string, sessionId: string, readerIds: readonly string[]): Promise<readonly string[]> {
  const flags = await cache.seenAmong(seenKeyOf(userId, sessionId), readerIds.map((id) => seenMemberOf(sessionId, id)));
  return readerIds.filter((_, index) => flags[index] === true);
}

/**
 * Note ceux à qui la session ÉMET un point, une fois le pointeur relu (#19288). « Servi » est noté AVANT la relecture,
 * pour qu'un arrêt concurrent trouve le lecteur ; il ne dit donc pas qu'un point est parti. Celui-ci, si.
 */
export async function markSharedLocationDelivered(cache: SharedLocationCache, userId: string, state: SharedLocationState, readerIds: readonly string[], now: number): Promise<void> {
  await cache.markSeen(deliveredKeyOf(userId, state.sessionId), readerIds.map((id) => seenMemberOf(state.sessionId, id)), ttlOf(state, now));
}

/** Parmi `readerIds`, ceux à qui la session `sessionId` a déjà émis au moins un point. */
export async function sharedLocationDeliveredAmong(cache: SharedLocationCache, userId: string, sessionId: string, readerIds: readonly string[]): Promise<readonly string[]> {
  const flags = await cache.seenAmong(deliveredKeyOf(userId, sessionId), readerIds.map((id) => seenMemberOf(sessionId, id)));
  return readerIds.filter((_, index) => flags[index] === true);
}

/** Ceux à qui la fin vient de partir ne sont plus des servis de la session. */
export async function unmarkSharedLocationSeen(cache: SharedLocationCache, userId: string, sessionId: string, readerIds: readonly string[]): Promise<void> {
  await cache.unmarkSeen(seenKeyOf(userId, sessionId), readerIds.map((id) => seenMemberOf(sessionId, id)));
}

/**
 * La purge d'un compte : son ensemble « à retirer » part, et sa génération reçoit un terme
 * au lieu d'être effacée. Effacée, elle se relirait « 0 » : un démarrage en vol qui a lu
 * « 0 » avant l'arrêt reprendrait le pointeur (ABA). Elle vit donc encore le plus long
 * partage, puis disparaît.
 */
export async function purgeSharedLocationKeys(cache: SharedLocationCache, userId: string): Promise<void> {
  await cache.expire(generationKeyOf(userId), RETIRING_TTL_SECONDS);
  await cache.del(retiringKeyOf(userId));
}

/** La session courante, ou `null`. */
export async function currentSharedLocationSession(cache: SharedLocationCache, userId: string): Promise<string | null> {
  return validSession(await cache.get(pointerKeyOf(userId)));
}

/** Ouvre une valeur rangée : `null` si absente, échue, illisible, en clair sous une clé de scellement, ou scellée pour un autre compte. */
function openStored(userId: string, sessionId: string, stored: string | null, now: number): SharedLocationState | null {
  if (stored === null) return null;
  if (hasValidSecretsKey() && !isSealedSecret(stored)) return null;
  try {
    const state = parseState(openSecret(stored, contextOf(userId)));
    return state && state.sessionId === sessionId && Date.parse(state.expiresAt) > now ? state : null;
  } catch {
    return null;
  }
}

/** L'état rangé de la session `sessionId`, courante ou non, ou `null` (absent, échu, illisible, scellé pour un autre compte). */
export async function readSharedLocationSession(cache: SharedLocationCache, userId: string, sessionId: string, now: number): Promise<SharedLocationState | null> {
  return openStored(userId, sessionId, await cache.get(keyOf(userId, sessionId)), now);
}

/**
 * La session courante, son état ET sa valeur scellée telle que rangée (#19288) : la valeur sert à prendre le pointeur
 * à condition que rien n'ait été écrit sur cette session depuis la lecture. `null` : rien de lisible.
 */
export async function readCurrentSharedLocationSealed(
  cache: SharedLocationCache,
  userId: string,
  now: number,
): Promise<{ readonly state: SharedLocationState; readonly sealed: string } | null> {
  const sessionId = await currentSharedLocationSession(cache, userId);
  if (sessionId === null) return null;
  const sealed = await cache.get(keyOf(userId, sessionId));
  const state = openStored(userId, sessionId, sealed, now);
  return state && sealed !== null ? { state, sealed } : null;
}

/** La session courante de chacun, en UNE lecture groupée. */
export async function currentSharedLocationSessions(cache: SharedLocationCache, userIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (userIds.length === 0) return new Map();
  const pointers = await cache.mget(userIds.map(pointerKeyOf));
  return new Map(userIds.flatMap((id, index) => {
    const session = validSession(pointers[index] ?? null);
    return session === null ? [] : [[id, session] as const];
  }));
}

/** Les partages en cours de `userIds`, en DEUX lectures groupées (pointeurs, puis états), jamais une par compte. */
export async function readSharedLocations(cache: SharedLocationCache, userIds: readonly string[], now: number): Promise<ReadonlyMap<string, SharedLocationState>> {
  const sessions = [...(await currentSharedLocationSessions(cache, userIds))];
  if (sessions.length === 0) return new Map();
  const stored = await cache.mget(sessions.map(([id, session]) => keyOf(id, session)));
  return new Map(sessions.flatMap(([id, session], index) => {
    const state = openStored(id, session, stored[index] ?? null, now);
    return state ? [[id, state] as const] : [];
  }));
}

/** Le partage en cours, ou `null` (absent, arrêté, échu, illisible, scellé pour un autre compte). */
export async function readSharedLocation(cache: SharedLocationCache, userId: string, now: number): Promise<SharedLocationState | null> {
  const sessionId = await currentSharedLocationSession(cache, userId);
  return sessionId === null ? null : readSharedLocationSession(cache, userId, sessionId, now);
}

/** Efface l'état d'une session qui ne sera jamais courante (un démarrage perdu). */
export async function dropSharedLocationSession(cache: SharedLocationCache, userId: string, sessionId: string): Promise<void> {
  await cache.del(keyOf(userId, sessionId));
}
