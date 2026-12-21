/**
 * LA DERNIÈRE POSITION CONNUE de « Tu es où ? » (#23174) — une position exacte, figée, datée,
 * qu'un ÉMETTEUR a laissée chez UN lecteur : sa réponse « Oui », ou la position jointe à sa demande.
 *
 * - une clé par paire orientée, SCELLÉE (`secret-at-rest`, contexte lié à la paire), SANS TTL :
 *   elle vit jusqu'à la prochaine réponse, qui la remplace ;
 * - deux ENSEMBLES la retrouvent sans jamais balayer Redis : ce que le lecteur connaît
 *   (`index`) et ceux chez qui l'émetteur a laissé une position (`audience`), pour qu'un compte
 *   qui part soit oublié des deux côtés ;
 * - Redis STRICT : sans client, chaque geste LÈVE. Un repli mémoire garderait, au retour de Redis,
 *   une position qu'un retrait n'aurait effacée que dans un seul processus.
 *
 * Ce magasin ne juge rien : la loi de la paire est relue à CHAQUE lecture (`locationFlow.ts`).
 */
import type { LocationAskPosition, LocationKnownItem } from '@meeshy/shared/types/location-ask';
import { openSecret, sealSecret } from '../../utils/secret-at-rest';

export type LocationKnownKv = {
  get(key: string): Promise<string | null>;
  mget(keys: readonly string[]): Promise<readonly (string | null)[]>;
  set(key: string, value: string): Promise<void>;
  del(key: string): Promise<void>;
  addMember(key: string, member: string): Promise<void>;
  removeMember(key: string, member: string): Promise<void>;
  members(key: string): Promise<readonly string[]>;
};

type Pair = { readonly readerId: string; readonly emitterId: string };
type StoredPosition = Omit<LocationKnownItem, 'userId'>;

const id = (userId: string): string => userId.toLowerCase();
export const locationKnownKey = (pair: Pair): string => `location:known:{${id(pair.readerId)}}:${id(pair.emitterId)}`;
export const locationKnownIndexKey = (readerId: string): string => `location:known:index:{${id(readerId)}}`;
export const locationKnownAudienceKey = (emitterId: string): string => `location:known:audience:{${id(emitterId)}}`;
const contextOf = (pair: Pair): string => `LocationKnown:${id(pair.readerId)}:${id(pair.emitterId)}`;

/** Une mesure annoncée dans le futur se ramène à l'instant de réception : l'âge affiché ne ment jamais. */
export function knownPositionOf(position: LocationAskPosition, receivedAt: Date): StoredPosition {
  const measured = Date.parse(position.measuredAt);
  const at = new Date(Number.isFinite(measured) ? Math.min(measured, receivedAt.getTime()) : receivedAt.getTime()).toISOString();
  return {
    latitude: position.latitude,
    longitude: position.longitude,
    ...(position.accuracy === undefined ? {} : { accuracy: position.accuracy }),
    at,
  };
}

function parseStored(raw: string, pair: Pair): StoredPosition | null {
  try {
    const value: unknown = JSON.parse(openSecret(raw, contextOf(pair)));
    if (typeof value !== 'object' || value === null) return null;
    const { latitude, longitude, accuracy, at } = value as Record<string, unknown>;
    if (typeof latitude !== 'number' || typeof longitude !== 'number' || typeof at !== 'string') return null;
    return { latitude, longitude, ...(typeof accuracy === 'number' ? { accuracy } : {}), at };
  } catch {
    return null;
  }
}

/** Les index d'abord, la valeur ensuite : une écriture interrompue ne laisse jamais une position que nul effacement ne retrouve. */
export async function rememberKnownPosition(kv: LocationKnownKv, pair: Pair & { readonly position: StoredPosition }): Promise<void> {
  const sealed = sealSecret(JSON.stringify(pair.position), contextOf(pair));
  await kv.addMember(locationKnownIndexKey(pair.readerId), id(pair.emitterId));
  await kv.addMember(locationKnownAudienceKey(pair.emitterId), id(pair.readerId));
  await kv.set(locationKnownKey(pair), sealed);
}

export async function forgetKnownPosition(kv: LocationKnownKv, pair: Pair): Promise<void> {
  await kv.del(locationKnownKey(pair));
  await kv.removeMember(locationKnownIndexKey(pair.readerId), id(pair.emitterId));
  await kv.removeMember(locationKnownAudienceKey(pair.emitterId), id(pair.readerId));
}

/** Ce que le lecteur connaît, SANS jugement ; une valeur illisible ou disparue s'oublie. */
export async function knownPositionsOf(kv: LocationKnownKv, readerId: string): Promise<readonly LocationKnownItem[]> {
  const emitters = [...new Set((await kv.members(locationKnownIndexKey(readerId))).map(id))];
  if (emitters.length === 0) return [];
  const raws = await kv.mget(emitters.map((emitterId) => locationKnownKey({ readerId, emitterId })));
  const read = emitters.map((emitterId, index) => {
    const raw = raws[index] ?? null;
    const position = raw === null ? null : parseStored(raw, { readerId, emitterId });
    return { emitterId, position };
  });
  await Promise.all(read.filter((entry) => entry.position === null).map((entry) => forgetKnownPosition(kv, { readerId, emitterId: entry.emitterId })));
  return read.flatMap(({ emitterId, position }) => (position === null ? [] : [{ userId: emitterId, ...position }]));
}

/** Un compte qui part : ce qu'il connaissait, et ce qu'il a laissé chez les autres. */
export async function forgetKnownPositionsOf(kv: LocationKnownKv, userId: string): Promise<void> {
  const [known, audience] = await Promise.all([kv.members(locationKnownIndexKey(userId)), kv.members(locationKnownAudienceKey(userId))]);
  await Promise.all([
    ...known.map((emitterId) => forgetKnownPosition(kv, { readerId: userId, emitterId })),
    ...audience.map((readerId) => forgetKnownPosition(kv, { readerId, emitterId: userId })),
  ]);
}

/** Ce qu'un émetteur a laissé chez les autres (son entrée en fantôme), sauf chez `except` ; ce qu'il connaît, lui, reste. */
export async function forgetKnownPositionsGivenBy(kv: LocationKnownKv, emitterId: string, options: { readonly except?: ReadonlySet<string> } = {}): Promise<void> {
  const kept = new Set([...(options.except ?? [])].map(id));
  const audience = await kv.members(locationKnownAudienceKey(emitterId));
  await Promise.all(audience.filter((readerId) => !kept.has(id(readerId))).map((readerId) => forgetKnownPosition(kv, { readerId, emitterId })));
}
