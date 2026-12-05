/**
 * LE SOS d'une personne, au repos (#14148, #21115) : l'épisode (position, batterie, accusés,
 * escalade), SCELLÉ par `secret-at-rest` et lié au compte, avec les lecteurs servis (et par quel
 * chemin) et ceux qui ont VRAIMENT reçu l'alerte. Vit jusqu'à l'expiration, plus le délai qu'il faut
 * au balayage pour annoncer l'expiration (`SOS_EXPIRY_GRACE_SEC`) : AUCUN historique. Un ENSEMBLE Redis
 * tient les SOS en cours pour le balayage (jamais `KEYS`) ; ses membres, comme toutes les clés, sont des
 * pseudonymes (HMAC) : rien dans Redis ne dit en clair QUI est en SOS. Le balayage retrouve le compte
 * par une clé `who` scellée.
 */
import { SOS_ACK_KINDS, SOS_CONFIG, SOS_VIAS, type SosAck, type SosBattery, type SosPosition, type SosVia } from '@meeshy/shared/types/sos';
import { sosExpiresAt, type SosRecord } from '@meeshy/shared/utils/sos';
import { openSecret, sealedPseudonym, sealSecret } from '../../utils/secret-at-rest';
import type { BatteryCache } from '../battery/batteryStore';
import { ReachabilityBusyError, withCacheLock } from '../phoneReachability/phoneReachabilityStore';

export type SosCache = BatteryCache;

export type SosReader = { readonly userId: string; readonly via: SosVia };

export type StoredSos = SosRecord & {
  /** Les lecteurs à qui le SOS est servi, et par quel chemin : eux seuls reçoivent sa fin. */
  readonly servedTo: readonly SosReader[];
  /** Ceux à qui l'alerte a VRAIMENT été livrée par push : eux seuls reçoivent le push de fin. */
  readonly deliveredTo: readonly string[];
};

const id = (userId: string): string => userId.toLowerCase();
const nameOf = (userId: string): string => sealedPseudonym('sos.key', userId);
const stateKey = (userId: string): string => `sos:state:${nameOf(userId)}`;
const lockKey = (userId: string): string => `sos:lock:${nameOf(userId)}`;
const whoKey = (name: string): string => `sos:who:${name}`;
const contextOf = (userId: string): string => `Sos.state:${id(userId)}`;
const WHO_CONTEXT = 'Sos.who';
/** L'ensemble des SOS en cours : le membre est le PSEUDONYME du compte, jamais son identifiant. */
export const SOS_ACTIVE_SET = 'sos:active';
/** Ce que l'épisode survit à son expiration : deux passes de balayage (15 s), large, pour annoncer la fin. */
export const SOS_EXPIRY_GRACE_SEC = 120;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const text = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);
const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

function parsePosition(value: unknown): SosPosition | null {
  if (!isRecord(value)) return null;
  const latitude = number(value.latitude);
  const longitude = number(value.longitude);
  const recordedAt = text(value.recordedAt);
  if (latitude === null || longitude === null || recordedAt === null) return null;
  const accuracy = number(value.accuracy);
  return { latitude, longitude, ...(accuracy === null ? {} : { accuracy }), recordedAt };
}

function parseBattery(value: unknown): SosBattery | null {
  if (!isRecord(value)) return null;
  const level = number(value.level);
  return level === null || typeof value.charging !== 'boolean' ? null : { level, charging: value.charging };
}

function parseAck(value: unknown): SosAck | null {
  if (!isRecord(value)) return null;
  const userId = text(value.userId);
  const at = text(value.at);
  const kind = SOS_ACK_KINDS.find((k) => k === value.kind);
  return userId && at && kind ? { userId, kind, at } : null;
}

function parseReader(value: unknown): SosReader | null {
  if (!isRecord(value)) return null;
  const userId = text(value.userId);
  const via = SOS_VIAS.find((v) => v === value.via);
  return userId && via ? { userId, via } : null;
}

const listOf = <T>(value: unknown, parse: (entry: unknown) => T | null): readonly T[] =>
  Array.isArray(value) ? value.map(parse).filter((entry): entry is T => entry !== null) : [];

function parse(raw: string): StoredSos | null {
  const value: unknown = JSON.parse(raw);
  if (!isRecord(value)) return null;
  const startedAt = text(value.startedAt);
  if (startedAt === null) return null;
  return {
    startedAt,
    discreet: value.discreet === true,
    position: parsePosition(value.position),
    battery: parseBattery(value.battery),
    acks: listOf(value.acks, parseAck),
    escalatedAt: text(value.escalatedAt),
    emergencyNumberAnnouncedAt: text(value.emergencyNumberAnnouncedAt),
    servedTo: listOf(value.servedTo, parseReader),
    deliveredTo: listOf(value.deliveredTo, text),
  };
}

const ttlSeconds = (record: SosRecord, now: number): number =>
  Math.max(1, Math.min(SOS_CONFIG.liveMinutes * 60, Math.ceil((Date.parse(sosExpiresAt(record)) - now) / 1000))) + SOS_EXPIRY_GRACE_SEC;

/** Sans clé de scellement dans un environnement servi, LÈVE : rien n'est rangé en clair. */
export async function storeSos(cache: SosCache, userId: string, record: StoredSos, now: number): Promise<void> {
  const ttl = ttlSeconds(record, now);
  await cache.set(stateKey(userId), sealSecret(JSON.stringify(record), contextOf(userId)), ttl);
  await cache.set(whoKey(nameOf(userId)), sealSecret(id(userId), WHO_CONTEXT), ttl);
  await cache.addMember(SOS_ACTIVE_SET, nameOf(userId));
}

/** Le SOS rangé, ou `null` (absent, expiré, illisible, scellé pour un autre compte). */
export async function readSos(cache: SosCache, userId: string): Promise<StoredSos | null> {
  const stored = await cache.get(stateKey(userId));
  if (stored === null) return null;
  try {
    return parse(openSecret(stored, contextOf(userId)));
  } catch {
    return null;
  }
}

export async function clearSos(cache: SosCache, userId: string): Promise<void> {
  await cache.del(stateKey(userId));
  await cache.del(whoKey(nameOf(userId)));
  await cache.removeMember(SOS_ACTIVE_SET, nameOf(userId));
}

async function emitterOf(cache: SosCache, name: string): Promise<string | null> {
  const sealed = await cache.get(whoKey(name));
  if (sealed === null) return null;
  try {
    return openSecret(sealed, WHO_CONTEXT);
  } catch {
    return null;
  }
}

/** Les comptes dont un SOS est (peut-être) en cours : le balayage relit chacun sous son verrou. Un pseudonyme orphelin sort de l'ensemble. */
export async function activeSosEmitters(cache: SosCache): Promise<readonly string[]> {
  const names = await cache.members(SOS_ACTIVE_SET);
  const resolved = await Promise.all(names.map(async (name) => ({ name, userId: await emitterOf(cache, name) })));
  await Promise.all(resolved.filter((entry) => entry.userId === null).map((entry) => cache.removeMember(SOS_ACTIVE_SET, entry.name)));
  return resolved.flatMap((entry) => (entry.userId === null ? [] : [entry.userId]));
}

/** Parmi `userIds`, ceux dont un SOS est (peut-être) en cours — sans ouvrir un seul épisode. */
export async function amongActiveSos(cache: SosCache, userIds: readonly string[]): Promise<readonly string[]> {
  const active = new Set(await cache.members(SOS_ACTIVE_SET));
  return userIds.filter((userId) => active.has(nameOf(userId)));
}

/** Le verrou d'un émetteur est resté pris malgré les reprises : rien n'a été fait. */
export const isSosLockBusy = (error: unknown): boolean => error instanceof ReachabilityBusyError;

export function withSosLock<T>(cache: SosCache, userId: string, run: () => Promise<T>): Promise<T> {
  return withCacheLock(cache, lockKey(userId), run);
}
