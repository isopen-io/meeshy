/**
 * LE RELAIS DE L'HEURE LOCALE (#18739, TEL-03) — sur le modèle d'« en appel » (#18753), en plus simple :
 * le fuseau est un état DURABLE de l'appareil (`User.deviceTimeZone`), pas un épisode.
 *
 * - l'appareil rapporte son fuseau ; s'il change, chaque lecteur autorisé (`localTimeAccess.ts`) reçoit
 *   `local-time:updated` dans `user:<lecteur>` — l'annonce SEULEMENT quand il est en conversation avec
 *   l'émetteur (la SyncPill). AUCUN push : un fuseau n'est pas une alerte ;
 * - le registre « servi à » (`ltime:served:<émetteur>`, un ensemble Redis) dit qui l'a reçu ; tout ce qui
 *   l'écrit ou sert l'état passe sous le verrou de l'émetteur (`ltime:lock:`), si bien qu'un envoi et un
 *   retrait de la même paire ne s'entrelacent jamais ;
 * - une annonce de changement au plus par émetteur et par heure ;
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
import { ReachabilityBusyError, withCacheLock } from '../phoneReachability/phoneReachabilityStore';
import { ACCOUNT_STATE_SELECT, isUsableAccount, type AccountState } from '../relations/usableAccount';
import { sharedReads } from '../relations/sharedReads';
import { localTimeAllowedAmong, localTimeCandidatesOf, localTimeFormerPeersOf, type LocalTimeDb } from './localTimeAccess';

export type LocalTimeCache = Pick<BatteryCache, 'addMember' | 'removeMember' | 'members' | 'get' | 'del' | 'setnx'>;

export type LocalTimeRelayDeps = {
  readonly prisma: LocalTimeDb;
  readonly cache: LocalTimeCache;
  readonly io: ServerEmitIO | undefined;
  readonly now: () => number;
  readonly context: BatteryContextReader;
};

const servedKey = (emitterId: string): string => `ltime:served:${emitterId.toLowerCase()}`;
const lockKey = (emitterId: string): string => `ltime:lock:${emitterId.toLowerCase()}`;
const announcedKey = (emitterId: string): string => `ltime:announced:${emitterId.toLowerCase()}`;
/** Une annonce de changement par émetteur et par heure, au plus : un appareil qui alterne deux fuseaux ne harcèle personne. */
const ANNOUNCE_WINDOW_SECONDS = 3600;

/**
 * Tout ce qui ÉCRIT le registre d'un émetteur ou lui sert son état passe sous SON verrou : un envoi et un
 * retrait de la même paire ne s'entrelacent jamais (audit #18739 : l'effacement partait avant l'état).
 */
const underLock = <T>(deps: LocalTimeRelayDeps, emitterId: string, run: () => Promise<T>): Promise<T> => withCacheLock(deps.cache, lockKey(emitterId), run);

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
 * Sert l'état à `readerIds`, SOUS le verrou de l'émetteur : chacun est jugé ; qui la loi sert est rangé au
 * registre puis reçoit l'état ; qui la loi refuse et figurait au registre en sort avec son effacement.
 */
async function serveTo(deps: LocalTimeRelayDeps, emitterId: string, readerIds: readonly string[], announce: boolean): Promise<void> {
  if (readerIds.length === 0) return;
  await underLock(deps, emitterId, async () => {
    const [row, allowed, registered] = await Promise.all([
      emitterRow(deps, emitterId),
      localTimeAllowedAmong(deps.prisma, { subjectId: emitterId, otherIds: readerIds, subjectIs: 'target', now: nowDate(deps) }),
      deps.cache.members(servedKey(emitterId)),
    ]);
    const zone = servedZone(row);
    const served = zone === null ? [] : readerIds.filter((id) => allowed.has(id));
    const gone = readerIds.filter((id) => !served.includes(id) && registered.includes(id));
    await Promise.all(gone.map((id) => deps.cache.removeMember(servedKey(emitterId), id)));
    gone.forEach((id) => emitCleared(deps, id, emitterId));
    if (zone === null || served.length === 0) return;
    await Promise.all(served.map((id) => deps.cache.addMember(servedKey(emitterId), id)));
    const announcing = announce && (await deps.cache.setnx(announcedKey(emitterId), '1', ANNOUNCE_WINDOW_SECONDS));
    const conversing = announcing ? await inConversation(deps, emitterId, served) : new Set<string>();
    const announcement: LocalTimeAnnouncement = { kind: 'changed', at: nowDate(deps).toISOString() };
    served.forEach((id) => emitUpdated(deps, id, { userId: emitterId, timeZone: zone }, conversing.has(id) ? announcement : undefined));
  });
}

/** Efface, SOUS le verrou de l'émetteur, chez tout lecteur du registre que la loi ne sert plus (ou chez tous, `everyone`). */
async function clearStale(deps: LocalTimeRelayDeps, emitterId: string, options: { readonly everyone: boolean; readonly only?: readonly string[] }): Promise<void> {
  await underLock(deps, emitterId, async () => {
    const registered = await deps.cache.members(servedKey(emitterId));
    const scope = options.only ? registered.filter((id) => options.only?.includes(id)) : registered;
    if (scope.length === 0) return;
    const zone = options.everyone ? null : servedZone(await emitterRow(deps, emitterId));
    const allowed = zone === null ? new Set<string>() : await localTimeAllowedAmong(deps.prisma, { subjectId: emitterId, otherIds: scope, subjectIs: 'target', now: nowDate(deps) });
    const gone = scope.filter((id) => !allowed.has(id));
    await Promise.all(gone.map((id) => deps.cache.removeMember(servedKey(emitterId), id)));
    gone.forEach((id) => emitCleared(deps, id, emitterId));
  });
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

/**
 * Ce que `readerId` voit, à la connexion. Chaque émetteur qui a un fuseau SERVI est relu et rejugé sous son
 * verrou, puis range le lecteur à son registre : un émetteur sans fuseau ne l'inscrit pas (rien vu, rien à
 * effacer), et un verrou resté pris le tait plutôt que de servir à côté du registre.
 */
export async function localTimeSnapshotFor(deps: LocalTimeRelayDeps, readerId: string): Promise<LocalTimeSnapshot> {
  const reads = sharedReads(deps.prisma);
  const candidates = await localTimeCandidatesOf(reads, readerId);
  if (candidates.length === 0) return { items: [] };
  const allowed = [...(await localTimeAllowedAmong(reads, { subjectId: readerId, otherIds: candidates, subjectIs: 'viewer', now: nowDate(deps) }))];
  if (allowed.length === 0) return { items: [] };
  const rows = (await reads.user.findMany({
    where: { id: { in: allowed } },
    select: { id: true, deviceTimeZone: true, localTimeSharingDisabledAt: true, ...ACCOUNT_STATE_SELECT },
  })) as unknown as ReadonlyArray<EmitterRow & { readonly id: string }>;
  const withZone = rows.filter((row) => servedZone(row) !== null).map((row) => row.id);
  const items = await Promise.all(withZone.map(async (emitterId): Promise<LocalTimeState | null> => {
    try {
      return await underLock(deps, emitterId, async () => {
        const [row, still] = await Promise.all([
          emitterRow(deps, emitterId),
          localTimeAllowedAmong(deps.prisma, { subjectId: emitterId, otherIds: [readerId], subjectIs: 'target', now: nowDate(deps) }),
        ]);
        const zone = servedZone(row);
        if (zone === null || !still.has(readerId)) return null;
        await deps.cache.addMember(servedKey(emitterId), readerId);
        return { userId: emitterId, timeZone: zone };
      });
    } catch (error) {
      if (error instanceof ReachabilityBusyError) return null;
      throw error;
    }
  }));
  return { items: items.filter((item): item is LocalTimeState => item !== null) };
}

/** Rejoue une paire dans les DEUX sens après un changement de lien ou de blocage. */
export async function refreshLocalTimeBetween(deps: LocalTimeRelayDeps, params: { readonly userA: string; readonly userB: string }): Promise<void> {
  for (const [emitterId, readerId] of [[params.userA, params.userB], [params.userB, params.userA]] as const) {
    await serveTo(deps, emitterId, [readerId], false);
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
