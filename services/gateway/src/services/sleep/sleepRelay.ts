/**
 * LE RELAIS DU SOMMEIL DÉDUIT (#18740, TEL-04) — sur le modèle d'« en appel » (#18753) et de l'heure
 * locale (#18739).
 *
 * - C'est l'APPAREIL qui déduit (ou que la personne corrige à la main) : le serveur ne lit ni la
 *   batterie ni l'activité, il valide le rapport, le juge (`sleepStep`, partagé) et range le DERNIER
 *   état (`sleepStore.ts`, scellé, 16 h au plus, aucun historique) ;
 * - chaque lecteur autorisé (`sleepAccess.ts`) reçoit `sleep:updated` dans `user:<lecteur>` avec l'état
 *   servi (début arrondi aux 5 minutes) ; l'annonce `woke` SEULEMENT quand il est en conversation avec
 *   l'émetteur (la SyncPill), au plus une par nuit et par émetteur ; `sleep:cleared` retire l'état ;
 * - tout ce qui sert, efface ou écrit le registre « servi à » passe sous le verrou de l'émetteur : un
 *   envoi et un retrait de la même paire ne s'entrelacent jamais ;
 * - l'effacement ne part que vers un lecteur du registre : qui n'a jamais vu l'état n'apprend rien.
 *
 * AUCUN push, aucune ligne `Notification`, aucun journal qui porte l'état ou son début. JAMAIS un
 * message de conversation.
 */
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { SleepAnnouncement, SleepReport, SleepSnapshot, SleepState } from '@meeshy/shared/types/sleep';
import { servedSleep, sleepReportVerdict, sleepStep, type SleepRecord } from '@meeshy/shared/utils/sleep';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { ReachabilityBusyError } from '../phoneReachability/phoneReachabilityStore';
import { sharedReads } from '../relations/sharedReads';
import { sleepAllowedAmong, sleepCandidatesOf, sleepConsentGiven, sleepFormerPeersOf, type SleepDb } from './sleepAccess';
import { clearSleep, forgetWakeAnnouncement, readSleep, storeSleep, takeWakeAnnouncement, withSleepLock, type SleepCache, type StoredSleep } from './sleepStore';

export type SleepRelayDeps = {
  readonly prisma: SleepDb;
  readonly cache: SleepCache;
  readonly io: ServerEmitIO | undefined;
  readonly now: () => number;
  /** Les lecteurs, parmi `readerIds`, en conversation avec l'émetteur (la SyncPill). */
  readonly inConversation: (params: { readonly emitterId: string; readonly readerIds: readonly string[] }) => Promise<ReadonlySet<string>>;
  /** La session est-elle celle du téléphone suivi ? Seul lui DÉDUIT ; une correction manuelle vient de toute session. */
  readonly isTrackedDevice: (params: { readonly userId: string; readonly sessionId: string | null }) => Promise<boolean>;
};

/** `recorded` : rangé ; `unchanged` : tenu par une correction manuelle ou hors d'ordre ; les autres : refusé. */
export type SleepReportOutcome = 'recorded' | 'unchanged' | 'consent-required' | 'too-old' | 'in-future' | 'untracked';

const safely = (send: () => void): void => {
  try {
    send();
  } catch {
    /* rien : l'état est déjà rangé */
  }
};

const nowIso = (deps: SleepRelayDeps): string => new Date(deps.now()).toISOString();
const nowDate = (deps: SleepRelayDeps): Date => new Date(deps.now());

const emitUpdated = (deps: SleepRelayDeps, readerId: string, state: SleepState, announcement?: SleepAnnouncement): void =>
  safely(() => deps.io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.SLEEP_UPDATED, { userId: state.userId, state, ...(announcement ? { announcement } : {}) }));

const emitCleared = (deps: SleepRelayDeps, readerId: string, emitterId: string): void =>
  safely(() => deps.io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.SLEEP_CLEARED, { userId: emitterId }));

const recordOf = (stored: StoredSleep | null): SleepRecord | null =>
  stored === null ? null : { state: stored.state, since: stored.since, source: stored.source, reportedAt: stored.reportedAt };

const allowedAmong = (deps: SleepRelayDeps, emitterId: string, readerIds: readonly string[]): Promise<ReadonlySet<string>> =>
  readerIds.length === 0 ? Promise.resolve(new Set()) : sleepAllowedAmong(deps.prisma, { subjectId: emitterId, otherIds: readerIds, subjectIs: 'target', now: nowDate(deps) });

const sameServed = (a: SleepState | null, b: SleepState | null): boolean =>
  a !== null && b !== null && a.state === b.state && a.since === b.since && a.source === b.source && a.expiresAt === b.expiresAt;

async function conversing(deps: SleepRelayDeps, emitterId: string, readerIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (readerIds.length === 0) return new Set();
  return deps.inConversation({ emitterId, readerIds }).catch(() => new Set<string>());
}

/**
 * Sans accord courant (retiré, texte changé, âge déclaré sous le seuil), l'état n'a plus le droit d'exister :
 * la clé disparaît et l'effacement part vers TOUT le registre — jamais vers qui n'a rien reçu. À appeler SOUS
 * le verrou de l'émetteur.
 */
async function dropEverywhere(deps: SleepRelayDeps, emitterId: string): Promise<void> {
  const stored = await readSleep(deps.cache, emitterId);
  if (stored === null) return;
  await clearSleep(deps.cache, emitterId);
  stored.servedTo.forEach((id) => emitCleared(deps, id, emitterId));
}

const refuseWithoutConsent = async (deps: SleepRelayDeps, emitterId: string): Promise<'consent-required'> => {
  await withSleepLock(deps.cache, emitterId, () => dropEverywhere(deps, emitterId));
  return 'consent-required';
};

/**
 * Le RAPPORT de l'appareil. Refusé sans accord courant, sur un début périmé ou dans le futur, ou pour une
 * inférence qui ne vient pas du téléphone suivi. Rangé, il part vers l'audience autorisée — l'annonce du
 * réveil vers qui est en conversation, une fois par nuit — et s'efface chez qui n'y est plus.
 */
export async function reportSleep(
  deps: SleepRelayDeps,
  params: { readonly userId: string; readonly sessionId: string | null; readonly report: SleepReport },
): Promise<SleepReportOutcome> {
  const at = nowIso(deps);
  const verdict = sleepReportVerdict(params.report.since, at);
  if (verdict !== 'accepted') return verdict;
  if (!(await sleepConsentGiven(deps.prisma, params.userId, nowDate(deps)))) return refuseWithoutConsent(deps, params.userId);
  if (params.report.source === 'inferred' && !(await deps.isTrackedDevice({ userId: params.userId, sessionId: params.sessionId }))) return 'untracked';
  const audience = await sleepCandidatesOf(deps.prisma, params.userId);
  return withSleepLock(deps.cache, params.userId, async () => {
    if (!(await sleepConsentGiven(deps.prisma, params.userId, nowDate(deps)))) return dropEverywhere(deps, params.userId).then(() => 'consent-required' as const);
    const previous = await readSleep(deps.cache, params.userId);
    const step = sleepStep(recordOf(previous), { ...params.report, at });
    if (step.kept) return 'unchanged';
    const before = servedSleep(params.userId, recordOf(previous), at);
    const state = servedSleep(params.userId, step.state, at);
    const registered = previous?.servedTo ?? [];
    const allowed = state === null ? new Set<string>() : await allowedAmong(deps, params.userId, [...new Set([...audience, ...registered])]);
    const served = [...allowed];
    const gone = registered.filter((id) => !allowed.has(id));
    await storeSleep(deps.cache, params.userId, { ...step.state, servedTo: served }, deps.now());
    gone.forEach((id) => emitCleared(deps, id, params.userId));
    if (state === null) return 'recorded';
    const fresh = served.filter((id) => !registered.includes(id));
    const recipients = sameServed(before, state) && !step.woke ? fresh : served;
    const announcing = step.woke && recipients.length > 0 && (await takeWakeAnnouncement(deps.cache, params.userId));
    const pill = announcing ? await conversing(deps, params.userId, recipients) : new Set<string>();
    const announcement: SleepAnnouncement = { kind: 'woke', at: state.since };
    recipients.forEach((id) => emitUpdated(deps, id, state, pill.has(id) ? announcement : undefined));
    return 'recorded';
  });
}

/**
 * Rejuge, SOUS le verrou de l'émetteur, les lecteurs `readerIds` (ou tout le registre) : qui la loi sert et
 * n'avait pas l'état le reçoit ; qui figurait au registre et ne l'est plus le voit s'effacer. Sans accord
 * courant ou sans état servable, l'état s'efface chez tous et la clé disparaît.
 */
async function rejudge(deps: SleepRelayDeps, emitterId: string, readerIds: readonly string[] | 'registered'): Promise<void> {
  await withSleepLock(deps.cache, emitterId, async () => {
    const stored = await readSleep(deps.cache, emitterId);
    if (stored === null) return;
    const state = servedSleep(emitterId, recordOf(stored), nowIso(deps));
    const consented = state !== null && (await sleepConsentGiven(deps.prisma, emitterId, nowDate(deps)));
    if (!consented) return dropEverywhere(deps, emitterId);
    const scope = readerIds === 'registered' ? stored.servedTo : readerIds;
    const allowed = await allowedAmong(deps, emitterId, scope);
    const gone = stored.servedTo.filter((id) => scope.includes(id) && !allowed.has(id));
    const fresh = scope.filter((id) => allowed.has(id) && !stored.servedTo.includes(id));
    if (gone.length > 0 || fresh.length > 0) {
      const servedTo = [...stored.servedTo.filter((id) => !gone.includes(id)), ...fresh];
      await storeSleep(deps.cache, emitterId, { ...stored, servedTo }, deps.now());
    }
    gone.forEach((id) => emitCleared(deps, id, emitterId));
    if (state !== null) fresh.forEach((id) => emitUpdated(deps, id, state));
  });
}

/**
 * Ce que `readerId` voit, à la connexion. Chaque émetteur autorisé est relu et rejugé sous son verrou, et
 * ne range le lecteur à son registre que s'il lui sert un état ; un verrou resté pris le tait.
 */
export async function sleepSnapshotFor(deps: SleepRelayDeps, readerId: string): Promise<SleepSnapshot> {
  const reads = sharedReads(deps.prisma);
  const candidates = await sleepCandidatesOf(reads, readerId);
  if (candidates.length === 0) return { items: [] };
  const allowed = [...(await sleepAllowedAmong(reads, { subjectId: readerId, otherIds: candidates, subjectIs: 'viewer', now: nowDate(deps) }))];
  const items = await Promise.all(allowed.map(async (emitterId): Promise<SleepState | null> => {
    try {
      return await withSleepLock(deps.cache, emitterId, async () => {
        const stored = await readSleep(deps.cache, emitterId);
        const state = servedSleep(emitterId, recordOf(stored), nowIso(deps));
        if (stored === null || state === null) return null;
        if (!(await allowedAmong(deps, emitterId, [readerId])).has(readerId)) return null;
        if (!stored.servedTo.includes(readerId)) await storeSleep(deps.cache, emitterId, { ...stored, servedTo: [...stored.servedTo, readerId] }, deps.now());
        return state;
      });
    } catch (error) {
      if (error instanceof ReachabilityBusyError) return null;
      throw error;
    }
  }));
  return { items: items.filter((item): item is SleepState => item !== null) };
}

/** Rejoue une paire dans les DEUX sens après un changement de lien, de blocage ou d'accord par personne. */
export async function refreshSleepBetween(deps: SleepRelayDeps, params: { readonly userA: string; readonly userB: string }): Promise<void> {
  for (const [emitterId, readerId] of [[params.userA, params.userB], [params.userB, params.userA]] as const) {
    await rejudge(deps, emitterId, [readerId]);
  }
}

/**
 * Le RETRAIT de l'accord global : `write` efface l'accord D'ABORD — un verrou resté pris ne retient jamais un
 * retrait —, puis, sous le verrou, l'état disparaît et s'efface chez tous ceux qui le voyaient. Un rapport qui
 * suit, ou qui l'a croisé, relit l'accord sous le verrou et est refusé.
 */
export async function withdrawSleepConsent(deps: SleepRelayDeps, emitterId: string, write: () => Promise<void>): Promise<void> {
  await write();
  await withSleepLock(deps.cache, emitterId, async () => {
    await dropEverywhere(deps, emitterId);
    await forgetWakeAnnouncement(deps.cache, emitterId);
  });
}

/** Un compte a perdu des accès hors des routes de lien (rôle retiré, compte désactivé ou supprimé), dans les deux rôles. */
export async function reconcileSleepOfAccount(deps: SleepRelayDeps, userId: string): Promise<void> {
  await rejudge(deps, userId, 'registered');
  const peers = await sleepFormerPeersOf(deps.prisma, userId);
  for (const emitterId of peers) {
    const stored = await readSleep(deps.cache, emitterId);
    if (stored?.servedTo.includes(userId)) await rejudge(deps, emitterId, [userId]);
  }
}
