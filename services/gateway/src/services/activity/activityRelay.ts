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
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { activityDayVerdict, activityPublication, activityStep, isActivityLive, servedPublishedActivity, type ActivityRecord } from '@meeshy/shared/utils/activity';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { batteryCandidatesOf, formerEmittersFor, settleEach, type FormerEmitters } from '../battery/batteryAccess';
import { ReachabilityBusyError } from '../phoneReachability/phoneReachabilityStore';
import { sharedReads } from '../relations/sharedReads';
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

const safely = (send: () => void): void => {
  try {
    send();
  } catch {
    /* rien : l'état est déjà rangé */
  }
};

const nowDate = (deps: ActivityRelayDeps): Date => new Date(deps.now());

const emitUpdated = (deps: ActivityRelayDeps, readerId: string, state: ActivityState): void =>
  safely(() => deps.io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.ACTIVITY_UPDATED, { userId: state.userId, state }));

const emitCleared = (deps: ActivityRelayDeps, readerId: string, emitterId: string): void =>
  safely(() => deps.io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.ACTIVITY_CLEARED, { userId: emitterId }));

const recordOf = (stored: StoredActivity): ActivityRecord => ({
  day: stored.day,
  steps: stored.steps,
  distanceMeters: stored.distanceMeters,
  timeZone: stored.timeZone,
  changedAt: stored.changedAt,
});

/** Ce qu'un lecteur reçoit : la valeur PUBLIÉE, jamais la rangée. */
const servedOf = (emitterId: string, stored: StoredActivity, now: number): ActivityState | null =>
  servedPublishedActivity(emitterId, { published: stored.published, stored: recordOf(stored) }, now);

const liveOrNull = (deps: ActivityRelayDeps, stored: StoredActivity | null): StoredActivity | null => (isActivityLive(stored, deps.now()) ? stored : null);

const allowedAmong = (deps: ActivityRelayDeps, emitterId: string, readerIds: readonly string[]): Promise<ReadonlySet<string>> =>
  readerIds.length === 0 ? Promise.resolve(new Set()) : activityAllowedAmong(deps.prisma, { subjectId: emitterId, otherIds: [...new Set(readerIds)], subjectIs: 'target', now: nowDate(deps) });

/** Sans accord courant, l'état n'a plus le droit d'exister : la clé disparaît, l'effacement part vers TOUT le registre — et lui seul. SOUS le verrou. */
async function dropEverywhere(deps: ActivityRelayDeps, emitterId: string): Promise<void> {
  const stored = await readActivity(deps.cache, emitterId);
  if (stored === null) return;
  await clearActivity(deps.cache, emitterId);
  stored.servedTo.forEach((id) => emitCleared(deps, id, emitterId));
}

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
      await dropEverywhere(deps, params.userId);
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
    const allowed = state === null ? new Set<string>() : await allowedAmong(deps, params.userId, [...audience, ...registered]);
    const gone = registered.filter((id) => !allowed.has(id));
    const fresh = [...allowed].filter((id) => !registered.includes(id));
    if (changed || advanced || gone.length > 0 || fresh.length > 0) await storeActivity(deps.cache, params.userId, { ...record, published, servedTo: [...allowed] }, now);
    gone.forEach((id) => emitCleared(deps, id, params.userId));
    if (state !== null) (advanced ? [...allowed] : fresh).forEach((id) => emitUpdated(deps, id, state));
    return { kind: changed ? 'recorded' : 'unchanged', record };
  });
}

/**
 * Rejuge, SOUS le verrou de l'émetteur, les lecteurs `readerIds` (ou tout le registre) : qui la loi sert et
 * n'avait pas l'état le reçoit ; qui figurait au registre et ne l'est plus le voit s'effacer. Sans accord
 * courant, l'état s'efface chez tous et la clé disparaît. Expiré, il se tait.
 */
async function rejudge(deps: ActivityRelayDeps, emitterId: string, readerIds: readonly string[] | 'registered'): Promise<void> {
  await withActivityLock(deps.cache, emitterId, async () => {
    const stored = liveOrNull(deps, await readActivity(deps.cache, emitterId));
    if (stored === null) return;
    if (!(await activityConsentGiven(deps.prisma, emitterId, nowDate(deps)))) return dropEverywhere(deps, emitterId);
    const state = servedOf(emitterId, stored, deps.now());
    if (state === null) return;
    const scope = readerIds === 'registered' ? stored.servedTo : readerIds;
    const allowed = await allowedAmong(deps, emitterId, scope);
    const gone = stored.servedTo.filter((id) => scope.includes(id) && !allowed.has(id));
    const fresh = scope.filter((id) => allowed.has(id) && !stored.servedTo.includes(id));
    if (gone.length === 0 && fresh.length === 0) return;
    await storeActivity(deps.cache, emitterId, { ...stored, servedTo: [...stored.servedTo.filter((id) => !gone.includes(id)), ...fresh] }, deps.now());
    gone.forEach((id) => emitCleared(deps, id, emitterId));
    fresh.forEach((id) => emitUpdated(deps, id, state));
  });
}

/** Rejoue une paire dans les DEUX sens après un changement de lien, de blocage ou d'accord par personne. */
export async function refreshActivityBetween(deps: ActivityRelayDeps, params: { readonly userA: string; readonly userB: string }): Promise<void> {
  for (const [emitterId, readerId] of [[params.userA, params.userB], [params.userB, params.userA]] as const) {
    await rejudge(deps, emitterId, [readerId]);
  }
}

/**
 * Le RETRAIT de l'accord global : `write` efface l'accord D'ABORD — un verrou resté pris ne retient jamais
 * un retrait —, puis, sous le verrou, l'état disparaît et s'efface chez le registre. Un rapport qui suit, ou
 * qui l'a croisé, relit l'accord sous le verrou et est refusé.
 */
export async function withdrawActivityConsent(deps: ActivityRelayDeps, emitterId: string, write: () => Promise<void>): Promise<void> {
  await write();
  await withActivityLock(deps.cache, emitterId, () => dropEverywhere(deps, emitterId));
}

/**
 * Un compte a perdu des accès HORS des routes de lien (rôle d'équipe retiré, compte désactivé ou supprimé),
 * dans les deux rôles. Comme LECTEUR, ses émetteurs possibles comptent l'équipe même quand il n'en est plus.
 */
export async function reconcileActivityOfAccount(deps: ActivityRelayDeps, userId: string, options: { readonly formerEmitters?: FormerEmitters } = {}): Promise<void> {
  await rejudge(deps, userId, 'registered');
  const emitters = await formerEmittersFor(deps.prisma, userId, options.formerEmitters);
  if (emitters.length === 0) return;
  const allowed = await activityAllowedAmong(deps.prisma, { subjectId: userId, otherIds: emitters, subjectIs: 'viewer', now: nowDate(deps) });
  await settleEach(emitters.filter((id) => !allowed.has(id)), async (emitterId) => {
    const stored = await readActivity(deps.cache, emitterId);
    if (stored?.servedTo.includes(userId)) await rejudge(deps, emitterId, [userId]);
  });
}

/**
 * Ce que `readerId` voit, à la connexion. Chaque émetteur autorisé est relu et rejugé sous son verrou, et
 * ne range le lecteur à son registre que s'il lui sert un état ; un verrou resté pris le tait.
 */
export async function activitySnapshotFor(deps: ActivityRelayDeps, readerId: string): Promise<ActivitySnapshot> {
  const reads = sharedReads(deps.prisma);
  const candidates = await batteryCandidatesOf(reads, readerId);
  if (candidates.length === 0) return { items: [] };
  const allowed = [...(await activityAllowedAmong(reads, { subjectId: readerId, otherIds: candidates, subjectIs: 'viewer', now: nowDate(deps) }))];
  const items = await Promise.all(allowed.map(async (emitterId): Promise<ActivityState | null> => {
    try {
      return await withActivityLock(deps.cache, emitterId, async () => {
        const stored = liveOrNull(deps, await readActivity(deps.cache, emitterId));
        const state = stored === null ? null : servedOf(emitterId, stored, deps.now());
        if (stored === null || state === null) return null;
        if (!(await allowedAmong(deps, emitterId, [readerId])).has(readerId)) return null;
        if (!stored.servedTo.includes(readerId)) await storeActivity(deps.cache, emitterId, { ...stored, servedTo: [...stored.servedTo, readerId] }, deps.now());
        return state;
      });
    } catch (error) {
      if (error instanceof ReachabilityBusyError) return null;
      throw error;
    }
  }));
  return { items: items.filter((item): item is ActivityState => item !== null) };
}
