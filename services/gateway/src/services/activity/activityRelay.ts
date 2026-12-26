/**
 * LE RELAIS DE MES PAS DU JOUR (#18750, SAN-04) — sur le modèle du sommeil (#18740) pour le rapport et le
 * rattrapage, et du malaise déclaré (#18749) pour l'accord, le défaut au Sang et la réconciliation.
 *
 * - C'est l'APPAREIL qui compte (podomètre) : le serveur valide le jour local, ARRONDIT et range la seule
 *   valeur du jour (`activityStore.ts`, scellée, jusqu'à minuit local + 2 h, aucun historique) ;
 * - chaque Sang autorisé (`activityAccess.ts`) reçoit `activity:updated` dans `user:<lecteur>`, et
 *   SEULEMENT quand la valeur PUBLIÉE avance : au premier état du jour, puis au plus une fois toutes les
 *   2 h (`publishEveryMinutes`), au premier rapport qui suit la fenêtre, avec la dernière valeur rangée et
 *   `updatedAt` à l'heure (audit #18750) ; un lecteur entrant reçoit la valeur publiée, jamais la rangée ;
 *   `activity:cleared` retire l'état chez qui en sort ;
 * - l'accord est relu SOUS le verrou de l'émetteur : un accord caduc (retiré, texte changé, âge déclaré
 *   sous le seuil) efface l'état chez TOUT le registre, et la clé disparaît ;
 * - tout ce qui sert, efface ou écrit le registre « servi à » passe sous ce verrou ; l'effacement ne part
 *   que vers un lecteur du registre, et un rattrapage n'inscrit un lecteur que s'il lui sert un état.
 *
 * AUCUN push, aucune annonce SyncPill, aucune ligne `Notification`, aucun journal qui porte des pas.
 * JAMAIS un message de conversation. La distance du jour ne localise pas : le voile de position ne
 * s'applique pas (analyse de conformité du 2026-11-30, § 3.1).
 */
import type { ActivityReport, ActivitySnapshot, ActivityState } from '@meeshy/shared/types/activity';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { activityDayVerdict, activityPublication, activityStep, isActivityLive, servedPublishedActivity, type ActivityRecord } from '@meeshy/shared/utils/activity';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { registeredStateRelay } from '../deviceState/registeredState';
import { batteryCandidatesOf, formerEmittersFor, settleEach, type FormerEmitters } from '../battery/batteryAccess';
import { activityAllowedAmong, activityConsentGiven, type ActivityDb } from './activityAccess';
import { clearActivity, readActivity, storeActivity, withActivityLock, type ActivityCache, type StoredActivity } from './activityStore';

export type ActivityRelayDeps = {
  readonly prisma: ActivityDb;
  readonly cache: ActivityCache;
  readonly io: ServerEmitIO | undefined;
  readonly now: () => number;
};

/** `recorded` : la valeur arrondie RANGÉE a changé ; `unchanged` : rien de neuf (même centaine, valeur plus basse, jour antérieur). La publication suit sa propre cadence. */
export type ActivityReportOutcome =
  | { readonly kind: 'consent-required' }
  | { readonly kind: 'wrong-day' }
  | { readonly kind: 'recorded' | 'unchanged'; readonly record: ActivityRecord };

const nowDate = (deps: ActivityRelayDeps): Date => new Date(deps.now());

const recordOf = (stored: StoredActivity): ActivityRecord => ({
  day: stored.day,
  steps: stored.steps,
  distanceMeters: stored.distanceMeters,
  timeZone: stored.timeZone,
  changedAt: stored.changedAt,
});

const liveOrNull = (deps: ActivityRelayDeps, stored: StoredActivity | null): StoredActivity | null => (isActivityLive(stored, deps.now()) ? stored : null);

/** Un lecteur reçoit la valeur PUBLIÉE, jamais la rangée. */
const relay = registeredStateRelay<ActivityDb, ActivityCache, StoredActivity, ActivityState>({
  read: readActivity,
  store: storeActivity,
  clear: clearActivity,
  withLock: withActivityLock,
  live: isActivityLive,
  served: (emitterId, stored, now) => servedPublishedActivity(emitterId, { published: stored.published, stored: recordOf(stored) }, now),
  open: activityConsentGiven,
  allowedAmong: activityAllowedAmong,
  candidatesOf: batteryCandidatesOf,
  updated: (state) => [SERVER_EVENTS.ACTIVITY_UPDATED, { userId: state.userId, state }],
  cleared: (emitterId) => [SERVER_EVENTS.ACTIVITY_CLEARED, { userId: emitterId }],
  unservable: 'keep',
});

/**
 * Le RAPPORT de l'appareil. Refusé sur un jour qui n'est pas le jour local courant, et sans accord courant
 * (relu sous le verrou, qui efface alors chez tout le registre). Rangé arrondi, il part vers l'audience
 * autorisée quand la valeur change, vers les seuls lecteurs entrants sinon, et s'efface chez qui n'y est
 * plus. LÈVE si le verrou reste pris.
 */
export async function reportActivity(deps: ActivityRelayDeps, params: { readonly userId: string; readonly report: ActivityReport }): Promise<ActivityReportOutcome> {
  const now = deps.now();
  if (activityDayVerdict({ day: params.report.day, timeZone: params.report.timezone, now }) === 'wrong-day') return { kind: 'wrong-day' };
  const audience = await batteryCandidatesOf(deps.prisma, params.userId);
  return withActivityLock(deps.cache, params.userId, async (): Promise<ActivityReportOutcome> => {
    if (!(await activityConsentGiven(deps.prisma, params.userId, nowDate(deps)))) {
      await relay.dropEverywhere(deps, params.userId);
      return { kind: 'consent-required' };
    }
    const previous = liveOrNull(deps, await readActivity(deps.cache, params.userId));
    const previousRecord = previous === null ? null : recordOf(previous);
    const step = activityStep(previousRecord, params.report, new Date(now).toISOString());
    const changed = step.kind === 'changed';
    const record = step.kind === 'changed' ? step.record : previousRecord;
    if (record === null) throw new Error('activityStep ne garde jamais un état absent');
    const publication = activityPublication(previous?.published ?? null, record, now);
    const advanced = publication.kind === 'published';
    const published = publication.kind === 'published' ? publication.published : (previous?.published ?? record);
    const registered = previous?.servedTo ?? [];
    const state = servedPublishedActivity(params.userId, { published, stored: record }, now);
    const { served, gone, fresh } = await relay.serving(deps, params.userId, { state, audience, registered });
    if (changed || advanced || gone.length > 0 || fresh.length > 0) await storeActivity(deps.cache, params.userId, { ...record, published, servedTo: served }, now);
    gone.forEach((id) => relay.emitCleared(deps, id, params.userId));
    if (state !== null) (advanced ? served : fresh).forEach((id) => relay.emitUpdated(deps, id, state));
    return { kind: changed ? 'recorded' : 'unchanged', record };
  });
}

/** Ce que `readerId` voit, à la connexion. */
export const activitySnapshotFor = (deps: ActivityRelayDeps, readerId: string): Promise<ActivitySnapshot> => relay.snapshotFor(deps, readerId);

/** Rejoue une paire dans les DEUX sens après un changement de lien, de blocage ou d'accord par personne. */
export const refreshActivityBetween = (deps: ActivityRelayDeps, pair: { readonly userA: string; readonly userB: string }): Promise<void> =>
  relay.refreshBetween(deps, pair);

/**
 * Le RETRAIT de l'accord global : `write` efface l'accord D'ABORD — un verrou resté pris ne retient jamais
 * un retrait —, puis, sous le verrou, l'état disparaît et s'efface chez le registre. Un rapport qui suit, ou
 * qui l'a croisé, relit l'accord sous le verrou et est refusé.
 */
export async function withdrawActivityConsent(deps: ActivityRelayDeps, emitterId: string, write: () => Promise<void>): Promise<void> {
  await write();
  await withActivityLock(deps.cache, emitterId, () => relay.dropEverywhere(deps, emitterId));
}

/**
 * Un compte a perdu des accès HORS des routes de lien (rôle d'équipe retiré, compte désactivé ou supprimé),
 * dans les deux rôles. Comme LECTEUR, ses émetteurs possibles comptent l'équipe même quand il n'en est plus.
 */
export async function reconcileActivityOfAccount(deps: ActivityRelayDeps, userId: string, options: { readonly formerEmitters?: FormerEmitters } = {}): Promise<void> {
  await relay.rejudge(deps, userId, 'registered');
  const emitters = await formerEmittersFor(deps.prisma, userId, options.formerEmitters);
  if (emitters.length === 0) return;
  const allowed = await activityAllowedAmong(deps.prisma, { subjectId: userId, otherIds: emitters, subjectIs: 'viewer', now: nowDate(deps) });
  await settleEach(emitters.filter((id) => !allowed.has(id)), (emitterId) => relay.rejudgeIfServed(deps, emitterId, userId));
}
