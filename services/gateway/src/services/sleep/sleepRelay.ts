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
 * - tout ce qui sert, efface ou écrit le registre « servi à » passe sous le verrou de l'émetteur, par le relais
 *   commun des états rangés avec leurs lecteurs (`deviceState/registeredState.ts`) ;
 * - l'effacement ne part que vers un lecteur du registre : qui n'a jamais vu l'état n'apprend rien.
 *
 * AUCUN push, aucune ligne `Notification`, aucun journal qui porte l'état ou son début. JAMAIS un
 * message de conversation.
 */
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { SleepAnnouncement, SleepReport, SleepSnapshot, SleepState } from '@meeshy/shared/types/sleep';
import { servedSleep, sleepReportVerdict, sleepStep, type SleepRecord } from '@meeshy/shared/utils/sleep';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { registeredStateRelay } from '../deviceState/registeredState';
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

const nowIso = (deps: SleepRelayDeps): string => new Date(deps.now()).toISOString();
const nowDate = (deps: SleepRelayDeps): Date => new Date(deps.now());

const recordOf = (stored: StoredSleep | null): SleepRecord | null =>
  stored === null ? null : { state: stored.state, since: stored.since, source: stored.source, reportedAt: stored.reportedAt };

const relay = registeredStateRelay<SleepDb, SleepCache, StoredSleep, SleepState>({
  read: readSleep,
  store: storeSleep,
  clear: clearSleep,
  withLock: withSleepLock,
  served: (emitterId, stored, now) => servedSleep(emitterId, recordOf(stored), new Date(now).toISOString()),
  open: sleepConsentGiven,
  allowedAmong: sleepAllowedAmong,
  candidatesOf: sleepCandidatesOf,
  updated: (state) => [SERVER_EVENTS.SLEEP_UPDATED, { userId: state.userId, state }],
  cleared: (emitterId) => [SERVER_EVENTS.SLEEP_CLEARED, { userId: emitterId }],
  unservable: 'drop',
});

const emitWoke = (deps: SleepRelayDeps, readerId: string, state: SleepState, announcement: SleepAnnouncement): void =>
  relay.send(deps, readerId, () => [SERVER_EVENTS.SLEEP_UPDATED, { userId: state.userId, state, announcement }]);

const sameServed = (a: SleepState | null, b: SleepState | null): boolean =>
  a !== null && b !== null && a.state === b.state && a.since === b.since && a.source === b.source && a.expiresAt === b.expiresAt;

async function conversing(deps: SleepRelayDeps, emitterId: string, readerIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (readerIds.length === 0) return new Set();
  return deps.inConversation({ emitterId, readerIds }).catch(() => new Set<string>());
}

const refuseWithoutConsent = async (deps: SleepRelayDeps, emitterId: string): Promise<'consent-required'> => {
  await withSleepLock(deps.cache, emitterId, () => relay.dropEverywhere(deps, emitterId));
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
    if (!(await sleepConsentGiven(deps.prisma, params.userId, nowDate(deps)))) return relay.dropEverywhere(deps, params.userId).then(() => 'consent-required' as const);
    const previous = await readSleep(deps.cache, params.userId);
    const step = sleepStep(recordOf(previous), { ...params.report, at });
    if (step.kept) return 'unchanged';
    const before = servedSleep(params.userId, recordOf(previous), at);
    const state = servedSleep(params.userId, step.state, at);
    const registered = previous?.servedTo ?? [];
    const { served, gone, fresh } = await relay.serving(deps, params.userId, { state, audience, registered });
    await storeSleep(deps.cache, params.userId, { ...step.state, servedTo: served }, deps.now());
    gone.forEach((id) => relay.emitCleared(deps, id, params.userId));
    if (state === null) return 'recorded';
    const recipients = sameServed(before, state) && !step.woke ? fresh : served;
    const announcing = step.woke && recipients.length > 0 && (await takeWakeAnnouncement(deps.cache, params.userId));
    const pill = announcing ? await conversing(deps, params.userId, recipients) : new Set<string>();
    const announcement: SleepAnnouncement = { kind: 'woke', at: state.since };
    recipients.forEach((id) => (pill.has(id) ? emitWoke(deps, id, state, announcement) : relay.emitUpdated(deps, id, state)));
    return 'recorded';
  });
}

/** Ce que `readerId` voit, à la connexion. */
export const sleepSnapshotFor = (deps: SleepRelayDeps, readerId: string): Promise<SleepSnapshot> => relay.snapshotFor(deps, readerId);

/** Rejoue une paire dans les DEUX sens après un changement de lien, de blocage ou d'accord par personne. */
export const refreshSleepBetween = (deps: SleepRelayDeps, pair: { readonly userA: string; readonly userB: string }): Promise<void> =>
  relay.refreshBetween(deps, pair);

/**
 * Le RETRAIT de l'accord global : `write` efface l'accord D'ABORD — un verrou resté pris ne retient jamais un
 * retrait —, puis, sous le verrou, l'état disparaît et s'efface chez tous ceux qui le voyaient. Un rapport qui
 * suit, ou qui l'a croisé, relit l'accord sous le verrou et est refusé.
 */
export async function withdrawSleepConsent(deps: SleepRelayDeps, emitterId: string, write: () => Promise<void>): Promise<void> {
  await write();
  await withSleepLock(deps.cache, emitterId, async () => {
    await relay.dropEverywhere(deps, emitterId);
    await forgetWakeAnnouncement(deps.cache, emitterId);
  });
}

/** Un compte a perdu des accès hors des routes de lien (rôle retiré, compte désactivé ou supprimé), dans les deux rôles. */
export async function reconcileSleepOfAccount(deps: SleepRelayDeps, userId: string): Promise<void> {
  await relay.rejudge(deps, userId, 'registered');
  for (const emitterId of await sleepFormerPeersOf(deps.prisma, userId)) await relay.rejudgeIfServed(deps, emitterId, userId);
}
