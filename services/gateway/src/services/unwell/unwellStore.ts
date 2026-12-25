/**
 * L'ÉTAT « JE NE ME SENS PAS BIEN » d'une personne, au repos (#18749) : l'instant de la déclaration,
 * SCELLÉ par `secret-at-rest` et lié au compte, avec les Sangs à qui il est servi et ceux qui en ont reçu
 * le push. Vit au plus `UNWELL_CONFIG.stateTtlMinutes` (12 h) : AUCUN historique des malaises.
 *
 * À côté, les OUVERTURES poussées des dernières 24 h (le plafond anti-abus), scellées elles aussi. Toutes
 * les clés sont NOMMÉES par un pseudonyme (HMAC) : aucune ne porte l'identifiant du compte.
 */
import { UNWELL_CONFIG } from '@meeshy/shared/types/unwell';
import { unwellEndsAt, type UnwellRecord } from '@meeshy/shared/utils/unwell';
import { openSecret, sealedPseudonym, sealSecret } from '../../utils/secret-at-rest';
import { withCacheLock, type ReachabilityCache } from '../phoneReachability/phoneReachabilityStore';
import { parseOwed, type OwedAlert } from '../relations/alertResend';
import { sealedRegister } from '../relations/sealedRegister';

export type UnwellCache = ReachabilityCache;

export type StoredUnwell = UnwellRecord & {
  /** Les lecteurs à qui l'état est servi : eux seuls reçoivent son effacement. */
  readonly servedTo: readonly string[];
  /** Ceux parmi `servedTo` à qui le push a VRAIMENT été émis : eux seuls reçoivent la levée de la bannière. */
  readonly pushedTo: readonly string[];
  /** Ceux prévenus à la déclaration à qui le push reste dû ; vide au-delà du plafond quotidien, où rien n'est poussé. */
  readonly owed: readonly OwedAlert[];
};

/** Les comptes dont une déclaration reste due à quelqu'un : ce que le balayage relit. */
export const owedUnwells = sealedRegister({ setKey: 'unwell:owed', whoPrefix: 'unwell:owed-who:', whoContext: 'Unwell.owed', purpose: 'unwell.owed' });

const id = (userId: string): string => userId.toLowerCase();
const nameOf = (userId: string): string => sealedPseudonym('unwell.key', userId);
const stateKey = (userId: string): string => `unwell:state:${nameOf(userId)}`;
const openingsKey = (userId: string): string => `unwell:pushed:${nameOf(userId)}`;
const lockKey = (userId: string): string => `unwell:lock:${nameOf(userId)}`;
const bannerKey = (emitterId: string, readerId: string): string => `unwell:banner:${nameOf(emitterId)}:${nameOf(readerId)}`;
const bannerContextOf = (emitterId: string, readerId: string): string => `Unwell.banner:${id(emitterId)}:${id(readerId)}`;
const contextOf = (userId: string): string => `Unwell.state:${id(userId)}`;
const openingsContextOf = (userId: string): string => `Unwell.pushed:${id(userId)}`;
const DAY_SECONDS = 24 * 60 * 60;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const text = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);
const ids = (value: unknown): readonly string[] => (Array.isArray(value) ? value.filter((v): v is string => text(v) !== null) : []);

async function readSealed(cache: UnwellCache, key: string, context: string): Promise<unknown> {
  const stored = await cache.get(key);
  if (stored === null) return null;
  try {
    return JSON.parse(openSecret(stored, context));
  } catch {
    return null;
  }
}

const ttlSeconds = (record: UnwellRecord, now: number): number =>
  Math.max(1, Math.min(UNWELL_CONFIG.stateTtlMinutes * 60, Math.ceil((unwellEndsAt(record) - now) / 1000)));

/** Sans clé de scellement dans un environnement servi, LÈVE : rien n'est rangé en clair. */
export async function storeUnwell(cache: UnwellCache, userId: string, record: StoredUnwell, now: number): Promise<void> {
  await cache.set(stateKey(userId), sealSecret(JSON.stringify(record), contextOf(userId)), ttlSeconds(record, now));
}

/** L'état rangé, ou `null` (absent, illisible, scellé pour un autre compte). L'expiration se juge chez l'appelant. */
export async function readUnwell(cache: UnwellCache, userId: string): Promise<StoredUnwell | null> {
  const value = await readSealed(cache, stateKey(userId), contextOf(userId));
  const declaredAt = isRecord(value) ? text(value.declaredAt) : null;
  if (!isRecord(value) || declaredAt === null) return null;
  const owed = Array.isArray(value.owed) ? value.owed.map(parseOwed).filter((entry): entry is OwedAlert => entry !== null) : [];
  return { declaredAt, servedTo: ids(value.servedTo), pushedTo: ids(value.pushedTo), owed };
}

/** L'état s'efface, et le compte sort du suivi des renvois : rien de la déclaration ne reste au repos. */
export async function clearUnwell(cache: UnwellCache, userId: string): Promise<void> {
  await cache.del(stateKey(userId));
  await owedUnwells.remove(cache, userId).catch(() => undefined);
}

/** Les déclarations poussées des dernières 24 h, pour le plafond anti-abus. */
export async function readUnwellOpenings(cache: UnwellCache, userId: string): Promise<readonly string[]> {
  return ids(await readSealed(cache, openingsKey(userId), openingsContextOf(userId)));
}

export async function storeUnwellOpenings(cache: UnwellCache, userId: string, openings: readonly string[]): Promise<void> {
  await cache.set(openingsKey(userId), sealSecret(JSON.stringify(openings), openingsContextOf(userId)), DAY_SECONDS);
}

/**
 * La BANNIÈRE livrée à un lecteur pour une déclaration, rangée SANS verrou juste après le push : la levée
 * la retrouve même quand l'inscription sous verrou n'a pas pu se faire. Scellée, nommée par pseudonymes,
 * elle vit au plus autant que l'état et s'efface avec la levée.
 */
export async function markUnwellBanner(cache: UnwellCache, params: { readonly emitterId: string; readonly readerId: string; readonly record: UnwellRecord; readonly now: number }): Promise<void> {
  const value = sealSecret(params.record.declaredAt, bannerContextOf(params.emitterId, params.readerId));
  await cache.set(bannerKey(params.emitterId, params.readerId), value, ttlSeconds(params.record, params.now));
}

/** La bannière livrée pour CETTE déclaration ? Une marque d'une déclaration antérieure ne compte pas. */
export async function hasUnwellBanner(cache: UnwellCache, params: { readonly emitterId: string; readonly readerId: string; readonly record: UnwellRecord }): Promise<boolean> {
  const stored = await cache.get(bannerKey(params.emitterId, params.readerId));
  if (stored === null) return false;
  try {
    return openSecret(stored, bannerContextOf(params.emitterId, params.readerId)) === params.record.declaredAt;
  } catch {
    return false;
  }
}

export async function forgetUnwellBanner(cache: UnwellCache, emitterId: string, readerId: string): Promise<void> {
  await cache.del(bannerKey(emitterId, readerId));
}

export function withUnwellLock<T>(cache: UnwellCache, userId: string, run: () => Promise<T>): Promise<T> {
  return withCacheLock(cache, lockKey(userId), run);
}
