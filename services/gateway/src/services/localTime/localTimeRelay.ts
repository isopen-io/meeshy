/**
 * LE RELAIS DE L'HEURE LOCALE (#18739, TEL-03) — sur le modèle d'« en appel » (#18753), en plus simple :
 * le fuseau est un état DURABLE de l'appareil (`User.deviceTimeZone`), pas un épisode.
 *
 * - l'appareil rapporte son fuseau ; s'il change, chaque lecteur autorisé (`localTimeAccess.ts`) reçoit
 *   `local-time:updated` dans `user:<lecteur>` — l'annonce SEULEMENT quand il est en conversation avec
 *   l'émetteur (la SyncPill). AUCUN push : un fuseau n'est pas une alerte ;
 * - le registre « servi à » (`ltime:served:<émetteur>`, un ensemble Redis) dit qui l'a reçu : un lecteur
 *   y est rangé AVANT que la loi soit jugée pour lui, si bien qu'un retrait écrit après ce jugement le
 *   trouve dans le registre et lui envoie `local-time:cleared` ;
 * - l'EFFACEMENT ne part que vers un lecteur du registre : celui qui n'a jamais vu l'heure n'apprend
 *   rien, pas même qu'un lien vient de changer.
 *
 * JAMAIS un message de conversation.
 */
import { BATTERY_CONFIG } from '@meeshy/shared/types/battery';
import type { LocalTimeAnnouncement, LocalTimeSnapshot, LocalTimeState } from '@meeshy/shared/types/local-time';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { batteryReaderInConversation } from '@meeshy/shared/utils/battery-episode';
import { canonicalTimeZone } from '@meeshy/shared/utils/local-time';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import type { BatteryContextReader, BatteryReaderContext } from '../battery/batteryRelay';
import type { BatteryCache } from '../battery/batteryStore';
import { ACCOUNT_STATE_SELECT, isUsableAccount, type AccountState } from '../relations/usableAccount';
import { localTimeAllowedAmong, localTimeCandidatesOf, localTimeFormerPeersOf, type LocalTimeDb } from './localTimeAccess';

export type LocalTimeCache = Pick<BatteryCache, 'addMember' | 'removeMember' | 'members'>;

export type LocalTimeRelayDeps = {
  readonly prisma: LocalTimeDb;
  readonly cache: LocalTimeCache;
  readonly io: ServerEmitIO | undefined;
  readonly now: () => number;
  readonly context: BatteryContextReader;
};

const servedKey = (emitterId: string): string => `ltime:served:${emitterId.toLowerCase()}`;

const safely = (send: () => void): void => {
  try {
    send();
  } catch {
    /* rien : l'état est déjà rangé */
  }
};

const emitUpdated = (deps: LocalTimeRelayDeps, readerId: string, state: LocalTimeState, announcement?: LocalTimeAnnouncement): void =>
  safely(() => deps.io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.LOCAL_TIME_UPDATED, { userId: state.userId, state, ...(announcement ? { announcement } : {}) }));

const emitCleared = (deps: LocalTimeRelayDeps, readerId: string, emitterId: string): void =>
  safely(() => deps.io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.LOCAL_TIME_CLEARED, { userId: emitterId }));

const nowDate = (deps: LocalTimeRelayDeps): Date => new Date(deps.now());

type EmitterRow = AccountState & { readonly deviceTimeZone?: string | null; readonly localTimeSharingDisabledAt?: Date | null };

async function emitterRow(deps: LocalTimeRelayDeps, emitterId: string): Promise<EmitterRow | null> {
  return (await deps.prisma.user.findUnique({
    where: { id: emitterId },
    select: { deviceTimeZone: true, localTimeSharingDisabledAt: true, ...ACCOUNT_STATE_SELECT },
  })) as EmitterRow | null;
}

/** Le fuseau SERVI d'un émetteur, ou `null` : coupé, inutilisable, jamais rapporté ou illisible. */
const servedZone = (row: EmitterRow | null): string | null =>
  row !== null && isUsableAccount(row) && (row.localTimeSharingDisabledAt ?? null) === null && row.deviceTimeZone ? canonicalTimeZone(row.deviceTimeZone) : null;

async function inConversation(deps: LocalTimeRelayDeps, emitterId: string, readerIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (readerIds.length === 0) return new Set();
  const now = nowDate(deps).toISOString();
  const contexts = await deps.context({ emitterId, readerIds, now: nowDate(deps) }).catch(() => new Map<string, BatteryReaderContext>());
  return new Set(readerIds.filter((id) => {
    const context = contexts.get(id);
    return batteryReaderInConversation({ now, roomOpen: context?.roomOpen ?? false, lastExchangeAt: context?.lastExchangeAt ?? null, awaitingReply: context?.awaitingReply ?? false }, BATTERY_CONFIG);
  }));
}

/**
 * Sert l'état à `readerIds` : chacun est RANGÉ dans le registre, puis jugé — qui la loi refuse en est
 * retiré sans rien recevoir. Rend les lecteurs servis.
 */
async function serveTo(deps: LocalTimeRelayDeps, emitterId: string, readerIds: readonly string[], announce: boolean): Promise<readonly string[]> {
  if (readerIds.length === 0) return [];
  await Promise.all(readerIds.map((id) => deps.cache.addMember(servedKey(emitterId), id)));
  const [row, allowed] = await Promise.all([
    emitterRow(deps, emitterId),
    localTimeAllowedAmong(deps.prisma, { subjectId: emitterId, otherIds: readerIds, subjectIs: 'target', now: nowDate(deps) }),
  ]);
  const zone = servedZone(row);
  const served = zone === null ? [] : readerIds.filter((id) => allowed.has(id));
  await Promise.all(readerIds.filter((id) => !served.includes(id)).map((id) => deps.cache.removeMember(servedKey(emitterId), id)));
  if (zone === null || served.length === 0) return served;
  const conversing = announce ? await inConversation(deps, emitterId, served) : new Set<string>();
  const announcement: LocalTimeAnnouncement = { kind: 'changed', at: nowDate(deps).toISOString() };
  served.forEach((id) => emitUpdated(deps, id, { userId: emitterId, timeZone: zone }, conversing.has(id) ? announcement : undefined));
  return served;
}

/** Efface chez tout lecteur du registre que la loi ne sert plus (ou chez tous, `everyone`). */
async function clearStale(deps: LocalTimeRelayDeps, emitterId: string, options: { readonly everyone: boolean; readonly only?: readonly string[] }): Promise<void> {
  const registered = await deps.cache.members(servedKey(emitterId));
  const scope = options.only ? registered.filter((id) => options.only?.includes(id)) : registered;
  if (scope.length === 0) return;
  const zone = options.everyone ? null : servedZone(await emitterRow(deps, emitterId));
  const allowed = zone === null ? new Set<string>() : await localTimeAllowedAmong(deps.prisma, { subjectId: emitterId, otherIds: scope, subjectIs: 'target', now: nowDate(deps) });
  const gone = scope.filter((id) => !allowed.has(id));
  await Promise.all(gone.map((id) => deps.cache.removeMember(servedKey(emitterId), id)));
  gone.forEach((id) => emitCleared(deps, id, emitterId));
}

/**
 * Le RAPPORT de l'appareil. Le fuseau est rangé sous sa forme canonique ; s'il CHANGE, il part vers
 * l'audience autorisée avec son annonce. Rend le fuseau rangé, ou `null` s'il est illisible.
 */
export async function reportLocalTime(deps: LocalTimeRelayDeps, params: { readonly userId: string; readonly timeZone: string }): Promise<string | null> {
  const zone = canonicalTimeZone(params.timeZone);
  if (zone === null) return null;
  const before = await emitterRow(deps, params.userId);
  if (before?.deviceTimeZone === zone) return zone;
  await deps.prisma.user.update({ where: { id: params.userId }, data: { deviceTimeZone: zone } });
  if (servedZone({ ...(before ?? {}), deviceTimeZone: zone } as EmitterRow) === null) return zone;
  const audience = await localTimeCandidatesOf(deps.prisma, params.userId);
  await serveTo(deps, params.userId, audience, before?.deviceTimeZone != null);
  return zone;
}

/** Ce que `readerId` voit, à la connexion : chaque émetteur servi le range dans son registre. */
export async function localTimeSnapshotFor(deps: LocalTimeRelayDeps, readerId: string): Promise<LocalTimeSnapshot> {
  const candidates = await localTimeCandidatesOf(deps.prisma, readerId);
  if (candidates.length === 0) return { items: [] };
  const allowed = [...(await localTimeAllowedAmong(deps.prisma, { subjectId: readerId, otherIds: candidates, subjectIs: 'viewer', now: nowDate(deps) }))];
  if (allowed.length === 0) return { items: [] };
  await Promise.all(allowed.map((emitterId) => deps.cache.addMember(servedKey(emitterId), readerId)));
  const rows = (await deps.prisma.user.findMany({
    where: { id: { in: allowed } },
    select: { id: true, deviceTimeZone: true, localTimeSharingDisabledAt: true, ...ACCOUNT_STATE_SELECT },
  })) as unknown as ReadonlyArray<EmitterRow & { readonly id: string }>;
  // Re-jugée APRÈS l'inscription au registre : un retrait écrit entre-temps ferme ici, ou trouve le lecteur inscrit.
  const still = await localTimeAllowedAmong(deps.prisma, { subjectId: readerId, otherIds: allowed, subjectIs: 'viewer', now: nowDate(deps) });
  const items = rows.flatMap((row) => {
    const zone = servedZone(row);
    return zone !== null && still.has(row.id) ? [{ userId: row.id, timeZone: zone }] : [];
  });
  return { items };
}

/** Rejoue une paire dans les DEUX sens après un changement de lien ou de blocage. */
export async function refreshLocalTimeBetween(deps: LocalTimeRelayDeps, params: { readonly userA: string; readonly userB: string }): Promise<void> {
  for (const [emitterId, readerId] of [[params.userA, params.userB], [params.userB, params.userA]] as const) {
    const allowed = await localTimeAllowedAmong(deps.prisma, { subjectId: emitterId, otherIds: [readerId], subjectIs: 'target', now: nowDate(deps) });
    if (allowed.has(readerId)) await serveTo(deps, emitterId, [readerId], false);
    else await clearStale(deps, emitterId, { everyone: false, only: [readerId] });
  }
}

/** Après le réglage global de l'émetteur : coupé, l'heure s'efface chez tous ; rouvert, elle repart vers l'audience. */
export async function refreshLocalTimeAudience(deps: LocalTimeRelayDeps, emitterId: string): Promise<void> {
  const zone = servedZone(await emitterRow(deps, emitterId));
  if (zone === null) return clearStale(deps, emitterId, { everyone: true });
  await serveTo(deps, emitterId, await localTimeCandidatesOf(deps.prisma, emitterId), false);
}

/** Un compte a perdu des accès hors des routes de lien (rôle retiré, compte désactivé ou supprimé), dans les deux rôles. */
export async function reconcileLocalTimeOfAccount(deps: LocalTimeRelayDeps, userId: string): Promise<void> {
  await clearStale(deps, userId, { everyone: false });
  const peers = await localTimeFormerPeersOf(deps.prisma, userId);
  for (const emitterId of peers) {
    const registered = await deps.cache.members(servedKey(emitterId));
    if (registered.includes(userId)) await clearStale(deps, emitterId, { everyone: false, only: [userId] });
  }
}
