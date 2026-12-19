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
 * QUI oublie : seulement qui détient une trace. Chaque partage qui sert un lecteur le note parmi les
 * détenteurs de l'émetteur (sept jours, empreintes HMAC, jamais d'identifiant en clair) ; l'oubli le
 * retire de cet ensemble. Un ami qui ne tenait rien n'apprend donc rien, et un fantôme répété ne se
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

export type SharedLocationForgetStore = Pick<SharedLocationKv, 'markSeen' | 'seenAmong' | 'unmarkSeen' | 'members'>;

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
const heldKeyOf = (emitterId: string): string => `shared-location-held:{${lower(emitterId)}}`;
const heldMemberOf = (emitterId: string, readerId: string): string =>
  createHmac('sha256', readerKeySecret()).update(`shared-location-held:${lower(emitterId)}:${lower(readerId)}`).digest('hex');

/** Un partage a servi `readerIds` : ils détiennent désormais une trace de `emitterId`, sept jours. */
export async function noteSharedLocationHeld(store: Pick<SharedLocationKv, 'markSeen'>, emitterId: string, readerIds: readonly string[]): Promise<void> {
  const readers = [...new Set(readerIds.map(lower))].filter((id) => id !== lower(emitterId));
  if (readers.length === 0) return;
  await store.markSeen(heldKeyOf(emitterId), readers.map((readerId) => heldMemberOf(emitterId, readerId)), SHARED_LOCATION_LAST_SEEN_KEPT_SECONDS);
}

/** La purge du compte : ceux qui détenaient sa trace et les oublis rangés chez lui partent avec lui. */
export async function purgeSharedLocationForgetKeys(store: Pick<SharedLocationKv, 'del'>, accountId: string): Promise<void> {
  await store.del(heldKeyOf(accountId));
  await store.del(forgottenKeyOf(accountId));
}

/** Parmi `candidates`, ceux qui détiennent une trace de `emitterId`. */
async function holdersAmong(store: SharedLocationForgetStore, emitterId: string, candidates: readonly string[]): Promise<readonly string[]> {
  if (candidates.length === 0) return [];
  const flags = await store.seenAmong(heldKeyOf(emitterId), candidates.map((readerId) => heldMemberOf(emitterId, readerId)));
  return candidates.filter((_, index) => flags[index] === true);
}

async function remember(deps: SharedLocationForgetDeps, readerId: string, data: Forgotten): Promise<void> {
  await deps.store.markSeen(forgottenKeyOf(readerId), [sealSecret(JSON.stringify(data), forgottenContextOf(readerId))], SHARED_LOCATION_LAST_SEEN_KEPT_SECONDS);
  await deps.store.unmarkSeen(heldKeyOf(data.userId), [heldMemberOf(data.userId, readerId)]);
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

async function readersToForget(deps: SharedLocationForgetDeps, params: ForgetParams): Promise<readonly string[]> {
  const named = [...new Set(params.readerIds.map(lower))].filter((id) => id !== lower(params.emitterId));
  if (params.live) return named;
  try {
    return await holdersAmong(deps.store, params.emitterId, named);
  } catch (error) {
    deps.report(error);
    return [];
  }
}

/**
 * Chaque lecteur nommé qui détient une trace de `emitterId` l'oublie jusqu'à maintenant ; avec `live`,
 * chaque lecteur nommé (l'auteur du geste) oublie et l'apprend en direct. Ne lève jamais.
 */
export async function forgetSharedLocationFor(deps: SharedLocationForgetDeps, params: ForgetParams): Promise<void> {
  const data: Forgotten = { userId: params.emitterId, at: new Date(deps.now()).toISOString() };
  const readers = await readersToForget(deps, params);
  await Promise.all(
    readers.map(async (readerId) => {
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
