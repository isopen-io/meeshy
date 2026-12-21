/**
 * L'OUBLI d'une position connue (#24979, décision du porteur sur la PR #24974).
 *
 * Un lecteur garde sur sa carte la dernière position d'un partage arrêté, sept jours (#24976), et la
 * réponse « Tu es où ? » (#23174). Trois gestes la lui retirent, AVANT tout nouveau service :
 * - l'émetteur entre en fantôme : chacun de ceux qui la DÉTIENNENT oublie, et la sortie ne rend
 *   rien — seul un partage servi après fait revenir une position ;
 * - un blocage, dans un sens ou dans l'autre : les deux oublient ;
 * - une baisse de cercle : les deux oublient, puis le serveur ressert ce que le nouveau niveau permet.
 *
 * QUI oublie : seulement qui détient une trace. Toute position qui PART vers un lecteur (diffusion,
 * rattrapage, `reconcile`, rejeu d'une paire, réponse à « Tu es où ? ») note ce lecteur parmi les
 * détenteurs de l'émetteur, daté de l'heure qu'il a REÇUE (ensemble trié, empreintes HMAC, jamais
 * d'identifiant en clair) ; un détenteur cesse de l'être sept jours après, comme la trace sur son
 * appareil, et l'oubli le retire de l'ensemble. L'oubli porte pour `at` cette heure reçue : elle couvre
 * ce que le lecteur tient, et ne lui apprend rien qu'il ne sache déjà — ni l'heure du geste, ni une
 * horloge plus fine que la sienne pour un lecteur flouté. Un ami qui ne tenait rien n'apprend donc rien, et un fantôme répété ne se
 * lit qu'une fois par partage servi : l'oubli ne dit à un lecteur que ce que la règle du porteur lui
 * fait déjà voir — une trace qui disparaît (#13937, RG-07 : arbitrage écrit dans #24979).
 *
 * L'oubli se range chez le lecteur, sept jours — la durée de ce que l'appareil garde —, dans un
 * ENSEMBLE Redis (un membre scellé par oubli, `SADD` atomique : deux oublis simultanés ne s'écrasent
 * pas) et STRICT : une panne lève et se rapporte, jamais un repli dans la mémoire d'un processus.
 * Il se lit au rattrapage (`GET /relations/locations?include=forgotten`). Il ne part EN DIRECT
 * (`location:share-forgotten`, `{ userId, at }`) que vers l'AUTEUR du geste, pour ses autres
 * appareils. Rien d'autre que qui et quand : aucune position, aucune raison. Une panne n'arrête
 * jamais le geste qui l'appelle.
 */
import { createHmac } from 'node:crypto';
import {
  SHARED_LOCATION_LAST_SEEN_KEPT_SECONDS,
  type SharedLocationForgottenEventData,
} from '@meeshy/shared/types/shared-location';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { hasValidSecretsKey, isSealedSecret, openSecret, sealSecret } from '../../utils/secret-at-rest';
import { readerKeySecret } from '../posts/readerKey';
import type { SharedLocationKv } from './sharedLocationKv';
import type { SharedLocationIo } from './sharedLocationRelay';

export type SharedLocationForgetStore = Pick<SharedLocationKv, 'markSeen' | 'unmarkSeen' | 'members' | 'heldAt' | 'unhold'>;

export type SharedLocationForgetDeps = {
  readonly store: SharedLocationForgetStore;
  readonly io: SharedLocationIo | undefined;
  readonly now: () => number;
  readonly report: (error: unknown) => void;
};

type Forgotten = SharedLocationForgottenEventData;
type ForgottenMember = { readonly member: string; readonly data: Forgotten };

const KEPT_MS = SHARED_LOCATION_LAST_SEEN_KEPT_SECONDS * 1000;
const lower = (id: string): string => id.toLowerCase();
const forgottenKeyOf = (readerId: string): string => `shared-location-forgotten:{${lower(readerId)}}`;
const forgottenContextOf = (readerId: string): string => `SharedLocation.forgotten:${lower(readerId)}`;
/** Ensemble TRIÉ : le nom diffère de l'ensemble simple de #24979, qu'un ZADD sur la même clé aurait rejeté sans fin (WRONGTYPE). */
const heldKeyOf = (emitterId: string): string => `shared-location-holders:{${lower(emitterId)}}`;
const heldMemberOf = (emitterId: string, readerId: string): string =>
  createHmac('sha256', readerKeySecret()).update(`shared-location-held:${lower(emitterId)}:${lower(readerId)}`).digest('hex');

/** Une position PARTIE vers un lecteur, datée de l'heure que ce lecteur a reçue (arrondie pour un flouté). */
export type SharedLocationHeldTrace = { readonly readerId: string; readonly servedAt: string };

/**
 * Des positions viennent de PARTIR : chaque lecteur détient une trace de `emitterId` datée de l'heure
 * qu'il a reçue — jamais plus fine —, et cesse d'être détenteur sept jours après, comme la trace sur son
 * appareil. Une note ne recule jamais : un service plus ancien ne rajeunit pas la trace.
 */
export async function noteSharedLocationHeld(store: Pick<SharedLocationKv, 'hold'>, emitterId: string, traces: readonly SharedLocationHeldTrace[], now: number): Promise<void> {
  const entries = traces
    .filter((trace) => lower(trace.readerId) !== lower(emitterId) && Number.isFinite(Date.parse(trace.servedAt)))
    .map((trace) => ({ member: heldMemberOf(emitterId, trace.readerId), at: Date.parse(trace.servedAt) }));
  if (entries.length === 0) return;
  await store.hold(heldKeyOf(emitterId), entries, { keptFrom: now - KEPT_MS, ttlSeconds: SHARED_LOCATION_LAST_SEEN_KEPT_SECONDS });
}

/** La purge du compte : ceux qui détenaient sa trace et les oublis rangés chez lui partent avec lui. */
export async function purgeSharedLocationForgetKeys(store: Pick<SharedLocationKv, 'del'>, accountId: string): Promise<void> {
  await store.del(heldKeyOf(accountId));
  await store.del(forgottenKeyOf(accountId));
}

type Holder = { readonly readerId: string; readonly servedAt: number };

/** Parmi `candidates`, ceux qui détiennent une trace de `emitterId` servie dans les sept derniers jours, avec l'instant de ce service. */
async function holdersAmong(store: SharedLocationForgetStore, emitterId: string, candidates: readonly string[], now: number): Promise<readonly Holder[]> {
  if (candidates.length === 0) return [];
  const served = await store.heldAt(heldKeyOf(emitterId), candidates.map((readerId) => heldMemberOf(emitterId, readerId)));
  return candidates.flatMap((readerId, index) => {
    const servedAt = served[index];
    return servedAt !== null && servedAt !== undefined && now - servedAt < KEPT_MS ? [{ readerId, servedAt }] : [];
  });
}

async function remember(deps: SharedLocationForgetDeps, readerId: string, data: Forgotten): Promise<void> {
  await deps.store.markSeen(forgottenKeyOf(readerId), [sealSecret(JSON.stringify(data), forgottenContextOf(readerId))], SHARED_LOCATION_LAST_SEEN_KEPT_SECONDS);
  await deps.store.unhold(heldKeyOf(data.userId), [heldMemberOf(data.userId, readerId)]);
}

const tell = (io: SharedLocationIo | undefined, readerId: string, data: Forgotten): void => {
  try {
    io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.SHARED_LOCATION_FORGOTTEN, data);
  } catch {
    /* rien : l'oubli est rangé, le rattrapage le dira */
  }
};

type ForgetParams = {
  readonly emitterId: string;
  readonly readerIds: readonly string[];
  /** Le lecteur est l'auteur du geste : il oublie, qu'il détienne ou non, et ses appareils l'apprennent en direct. */
  readonly live?: boolean;
};

async function readersToForget(deps: SharedLocationForgetDeps, params: ForgetParams, now: number): Promise<readonly Holder[]> {
  const named = [...new Set(params.readerIds.map(lower))].filter((id) => id !== lower(params.emitterId));
  if (params.live) return named.map((readerId) => ({ readerId, servedAt: now }));
  try {
    return await holdersAmong(deps.store, params.emitterId, named, now);
  } catch (error) {
    deps.report(error);
    return [];
  }
}

/**
 * Chaque lecteur nommé qui détient une trace de `emitterId` l'oublie jusqu'à l'instant de son dernier
 * service — qu'il connaît déjà : l'oubli ne lui apprend pas QUAND le geste a eu lieu (#13937, RG-07).
 * Avec `live`, chaque lecteur nommé (l'auteur du geste) oublie jusqu'à maintenant et l'apprend en
 * direct. Ne lève jamais.
 */
export async function forgetSharedLocationFor(deps: SharedLocationForgetDeps, params: ForgetParams): Promise<void> {
  const readers = await readersToForget(deps, params, deps.now());
  await Promise.all(
    readers.map(async ({ readerId, servedAt }) => {
      const data: Forgotten = { userId: params.emitterId, at: new Date(servedAt).toISOString() };
      try {
        await remember(deps, readerId, data);
      } catch (error) {
        deps.report(error);
      }
      if (params.live) tell(deps.io, readerId, data);
    }),
  );
}

/** Le blocage et la baisse : chacun des deux oublie l'autre ; l'auteur l'apprend en direct, l'autre au rattrapage s'il détenait une trace. */
export async function forgetSharedLocationBetween(deps: SharedLocationForgetDeps, pair: { readonly actorId: string; readonly otherId: string }): Promise<void> {
  await forgetSharedLocationFor(deps, { emitterId: pair.actorId, readerIds: [pair.otherId] });
  await forgetSharedLocationFor(deps, { emitterId: pair.otherId, readerIds: [pair.actorId], live: true });
}

function openForgotten(readerId: string, member: string): Forgotten | null {
  if (hasValidSecretsKey() && !isSealedSecret(member)) return null;
  try {
    const value: unknown = JSON.parse(openSecret(member, forgottenContextOf(readerId)));
    if (typeof value !== 'object' || value === null) return null;
    const { userId, at } = value as Record<string, unknown>;
    if (typeof userId !== 'string' || typeof at !== 'string' || !Number.isFinite(Date.parse(at))) return null;
    return { userId, at };
  } catch {
    return null;
  }
}

const latestByEmitter = (entries: readonly ForgottenMember[]): readonly ForgottenMember[] => [
  ...entries
    .reduce((latest, entry) => {
      const kept = latest.get(lower(entry.data.userId));
      return !kept || Date.parse(entry.data.at) > Date.parse(kept.data.at) ? new Map(latest).set(lower(entry.data.userId), entry) : latest;
    }, new Map<string, ForgottenMember>())
    .values(),
];

/**
 * Les oublis rangés chez `readerId`, ceux des sept derniers jours, le plus récent par émetteur, triés
 * par émetteur. Un membre illisible, échu ou dépassé par un oubli plus récent sort de l'ensemble ; un
 * membre illisible est en plus rapporté. Une lecture ratée LÈVE : le rattrapage la dit indisponible.
 */
export async function sharedLocationForgottenFor(deps: SharedLocationForgetDeps, readerId: string): Promise<readonly Forgotten[]> {
  const now = deps.now();
  const members = await deps.store.members(forgottenKeyOf(readerId));
  const opened = members.map((member) => ({ member, data: openForgotten(readerId, member) }));
  const unreadable = opened.filter((entry) => entry.data === null).length;
  if (unreadable > 0) deps.report(new Error(`shared location forgotten: ${unreadable} unreadable entries`));
  const living = opened.flatMap(({ member, data }) => (data !== null && now - Date.parse(data.at) < KEPT_MS ? [{ member, data }] : []));
  const kept = latestByEmitter(living);
  const keptMembers = new Set(kept.map((entry) => entry.member));
  const dropped = members.filter((member) => !keptMembers.has(member));
  if (dropped.length > 0) await deps.store.unmarkSeen(forgottenKeyOf(readerId), dropped).catch(deps.report);
  return kept.map((entry) => ({ userId: lower(entry.data.userId), at: entry.data.at })).sort((a, b) => a.userId.localeCompare(b.userId));
}
