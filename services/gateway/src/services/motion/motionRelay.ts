/**
 * LE RELAIS DU MODE DE DÉPLACEMENT (#18742, TEL-06) — sur le modèle du sommeil déduit (#18740), dont il
 * reprend les corrections d'audit (b8a0ce1fd), et du régime d'accès d'« en appel » (#18753).
 *
 * - C'est l'APPAREIL qui lit le mode (`CMMotionActivity`, Activity Recognition) : le serveur valide le
 *   rapport, le juge (`motionStep`, partagé) et range le DERNIER état (`motionStore.ts`, scellé, aucun
 *   historique) ;
 * - chaque lecteur autorisé (`motionAccess.ts`) reçoit `motion:updated` dans `user:<lecteur>` avec l'état
 *   servi (début arrondi à la minute) ; `motion:cleared` retire l'état ;
 * - tout ce qui sert, efface ou écrit le registre « servi à » passe sous le verrou de l'émetteur, et la
 *   coupure comme l'état du compte y sont RELUS avant de ranger ;
 * - l'effacement ne part que vers un lecteur du registre : qui n'a jamais vu l'état n'apprend rien.
 *
 * « Au volant » (ACT-02, #18754) n'est rien de plus que le mode `automotive`, présenté par les clients.
 * Rien n'est poussé, rien n'est rangé dans les alertes, rien n'est annoncé, rien ne part au journal.
 * JAMAIS un message de conversation.
 */
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { MotionReport, MotionSnapshot, MotionState } from '@meeshy/shared/types/motion';
import { motionReportVerdict, motionStep, servedMotion, type MotionRecord } from '@meeshy/shared/utils/motion';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { ReachabilityBusyError } from '../phoneReachability/phoneReachabilityStore';
import { sharedReads } from '../relations/sharedReads';
import { motionAllowedAmong, motionCandidatesOf, motionFormerPeersOf, motionSharingClosed, type MotionDb } from './motionAccess';
import { clearMotion, readMotion, storeMotion, withMotionLock, type MotionCache, type StoredMotion } from './motionStore';

export type MotionRelayDeps = {
  readonly prisma: MotionDb;
  readonly cache: MotionCache;
  readonly io: ServerEmitIO | undefined;
  readonly now: () => number;
  /** La session est-elle celle du téléphone suivi (celui de la batterie) ? Seul lui rapporte le mode. */
  readonly isTrackedDevice: (params: { readonly userId: string; readonly sessionId: string | null }) => Promise<boolean>;
};

/** `recorded` : rangé ; `unchanged` : hors d'ordre ; `disabled` : coupé ou compte inutilisable ; les autres : refusé. */
export type MotionReportOutcome = 'recorded' | 'unchanged' | 'disabled' | 'too-old' | 'in-future' | 'untracked';

const safely = (send: () => void): void => {
  try {
    send();
  } catch {
    /* rien : l'état est déjà rangé */
  }
};

const nowIso = (deps: MotionRelayDeps): string => new Date(deps.now()).toISOString();
const nowDate = (deps: MotionRelayDeps): Date => new Date(deps.now());

const emitUpdated = (deps: MotionRelayDeps, readerId: string, state: MotionState): void =>
  safely(() => deps.io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.MOTION_UPDATED, { userId: state.userId, state }));

const emitCleared = (deps: MotionRelayDeps, readerId: string, emitterId: string): void =>
  safely(() => deps.io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.MOTION_CLEARED, { userId: emitterId }));

const recordOf = (stored: StoredMotion | null): MotionRecord | null =>
  stored === null ? null : { mode: stored.mode, since: stored.since, reportedAt: stored.reportedAt };

const allowedAmong = (deps: MotionRelayDeps, emitterId: string, readerIds: readonly string[]): Promise<ReadonlySet<string>> =>
  readerIds.length === 0 ? Promise.resolve(new Set()) : motionAllowedAmong(deps.prisma, { subjectId: emitterId, otherIds: readerIds, subjectIs: 'target', now: nowDate(deps) });

const sameServed = (a: MotionState | null, b: MotionState | null): boolean =>
  a !== null && b !== null && a.mode === b.mode && a.since === b.since && a.expiresAt === b.expiresAt;

/**
 * L'état n'a plus le droit d'exister (coupure, compte parti, état passé) : la clé disparaît et l'effacement
 * part vers TOUT le registre — jamais vers qui n'a rien reçu. À appeler SOUS le verrou de l'émetteur.
 */
async function dropEverywhere(deps: MotionRelayDeps, emitterId: string): Promise<void> {
  const stored = await readMotion(deps.cache, emitterId);
  if (stored === null) return;
  await clearMotion(deps.cache, emitterId);
  stored.servedTo.forEach((id) => emitCleared(deps, id, emitterId));
}

const refuseClosed = async (deps: MotionRelayDeps, emitterId: string): Promise<'disabled'> => {
  await withMotionLock(deps.cache, emitterId, () => dropEverywhere(deps, emitterId));
  return 'disabled';
};

/**
 * Le RAPPORT du téléphone suivi. Refusé sur un début périmé ou dans le futur, d'un autre appareil, ou quand
 * la collecte est fermée — ce qui efface aussi l'état déjà servi. Rangé, il part vers l'audience autorisée
 * et s'efface chez qui n'y est plus. Un rappel du même mode repousse l'expiration : il repart vers tous.
 */
export async function reportMotion(
  deps: MotionRelayDeps,
  params: { readonly userId: string; readonly sessionId: string | null; readonly report: MotionReport },
): Promise<MotionReportOutcome> {
  const at = nowIso(deps);
  const verdict = motionReportVerdict(params.report.since, at);
  if (verdict !== 'accepted') return verdict;
  if (await motionSharingClosed(deps.prisma, params.userId)) return refuseClosed(deps, params.userId);
  if (!(await deps.isTrackedDevice({ userId: params.userId, sessionId: params.sessionId }))) return 'untracked';
  const audience = await motionCandidatesOf(deps.prisma, params.userId);
  return withMotionLock(deps.cache, params.userId, async () => {
    if (await motionSharingClosed(deps.prisma, params.userId)) return dropEverywhere(deps, params.userId).then(() => 'disabled' as const);
    const previous = await readMotion(deps.cache, params.userId);
    const record = motionStep(recordOf(previous), { ...params.report, at });
    if (previous !== null && record.reportedAt === previous.reportedAt && record.mode === previous.mode && record.since === previous.since) return 'unchanged';
    const before = servedMotion(params.userId, recordOf(previous), at);
    const state = servedMotion(params.userId, record, at);
    const registered = previous?.servedTo ?? [];
    const allowed = state === null ? new Set<string>() : await allowedAmong(deps, params.userId, [...new Set([...audience, ...registered])]);
    const served = [...allowed];
    const gone = registered.filter((id) => !allowed.has(id));
    await storeMotion(deps.cache, params.userId, { ...record, servedTo: served }, deps.now());
    gone.forEach((id) => emitCleared(deps, id, params.userId));
    if (state === null) return 'recorded';
    const recipients = sameServed(before, state) ? served.filter((id) => !registered.includes(id)) : served;
    recipients.forEach((id) => emitUpdated(deps, id, state));
    return 'recorded';
  });
}

/**
 * Rejuge, SOUS le verrou de l'émetteur, les lecteurs `readerIds` (ou tout le registre) : qui la loi sert et
 * n'avait pas l'état le reçoit ; qui figurait au registre et ne l'est plus le voit s'effacer. Collecte
 * fermée ou état passé : l'état s'efface chez tous et la clé disparaît.
 */
async function rejudge(deps: MotionRelayDeps, emitterId: string, readerIds: readonly string[] | 'registered'): Promise<void> {
  await withMotionLock(deps.cache, emitterId, async () => {
    const stored = await readMotion(deps.cache, emitterId);
    if (stored === null) return;
    const state = servedMotion(emitterId, recordOf(stored), nowIso(deps));
    if (state === null || (await motionSharingClosed(deps.prisma, emitterId))) return dropEverywhere(deps, emitterId);
    const scope = readerIds === 'registered' ? stored.servedTo : readerIds;
    const allowed = await allowedAmong(deps, emitterId, scope);
    const gone = stored.servedTo.filter((id) => scope.includes(id) && !allowed.has(id));
    const fresh = scope.filter((id) => allowed.has(id) && !stored.servedTo.includes(id));
    if (gone.length > 0 || fresh.length > 0) {
      const servedTo = [...stored.servedTo.filter((id) => !gone.includes(id)), ...fresh];
      await storeMotion(deps.cache, emitterId, { ...stored, servedTo }, deps.now());
    }
    gone.forEach((id) => emitCleared(deps, id, emitterId));
    fresh.forEach((id) => emitUpdated(deps, id, state));
  });
}

/**
 * Ce que `readerId` voit, à la connexion (`GET /relations/motion`). Chaque émetteur autorisé est relu et
 * rejugé sous son verrou, et ne range le lecteur à son registre que s'il lui sert un état ; un verrou
 * resté pris le tait.
 */
export async function motionSnapshotFor(deps: MotionRelayDeps, readerId: string): Promise<MotionSnapshot> {
  const reads = sharedReads(deps.prisma);
  const candidates = await motionCandidatesOf(reads, readerId);
  if (candidates.length === 0) return { items: [] };
  const allowed = [...(await motionAllowedAmong(reads, { subjectId: readerId, otherIds: candidates, subjectIs: 'viewer', now: nowDate(deps) }))];
  const items = await Promise.all(allowed.map(async (emitterId): Promise<MotionState | null> => {
    try {
      return await withMotionLock(deps.cache, emitterId, async () => {
        const stored = await readMotion(deps.cache, emitterId);
        const state = servedMotion(emitterId, recordOf(stored), nowIso(deps));
        if (stored === null || state === null) return null;
        if (await motionSharingClosed(deps.prisma, emitterId)) return null;
        if (!(await allowedAmong(deps, emitterId, [readerId])).has(readerId)) return null;
        if (!stored.servedTo.includes(readerId)) await storeMotion(deps.cache, emitterId, { ...stored, servedTo: [...stored.servedTo, readerId] }, deps.now());
        return state;
      });
    } catch (error) {
      if (error instanceof ReachabilityBusyError) return null;
      throw error;
    }
  }));
  return { items: items.filter((item): item is MotionState => item !== null) };
}

/** Rejoue une paire dans les DEUX sens après un changement de lien, de blocage, d'accord par personne ou au palier. */
export async function refreshMotionBetween(deps: MotionRelayDeps, params: { readonly userA: string; readonly userB: string }): Promise<void> {
  for (const [emitterId, readerId] of [[params.userA, params.userB], [params.userB, params.userA]] as const) {
    await rejudge(deps, emitterId, [readerId]);
  }
}

/**
 * Rejoue TOUTE l'audience d'un émetteur — ses candidats et son registre — après un changement qui ne nomme
 * personne : le fantôme global ou ciblé (le voile de la position), la coupure.
 */
export async function refreshMotionAudience(deps: MotionRelayDeps, emitterId: string): Promise<void> {
  const candidates = await motionCandidatesOf(deps.prisma, emitterId);
  const registered = (await readMotion(deps.cache, emitterId))?.servedTo ?? [];
  await rejudge(deps, emitterId, [...new Set([...candidates, ...registered])]);
}

/**
 * La COUPURE globale : `write` l'écrit D'ABORD — un verrou resté pris ne retient jamais une coupure —, puis,
 * sous le verrou, l'état disparaît et s'efface chez tous ceux qui le voyaient. Un rapport qui suit, ou qui
 * l'a croisée, relit la coupure sous le verrou et est refusé.
 */
export async function cutMotionSharing(deps: MotionRelayDeps, emitterId: string, write: () => Promise<void>): Promise<void> {
  await write();
  await withMotionLock(deps.cache, emitterId, () => dropEverywhere(deps, emitterId));
}

/** Un compte a perdu des accès hors des routes de lien (rôle retiré, compte désactivé ou supprimé), dans les deux rôles. */
export async function reconcileMotionOfAccount(deps: MotionRelayDeps, userId: string): Promise<void> {
  await rejudge(deps, userId, 'registered');
  const peers = await motionFormerPeersOf(deps.prisma, userId);
  for (const emitterId of peers) {
    const stored = await readMotion(deps.cache, emitterId);
    if (stored?.servedTo.includes(userId)) await rejudge(deps, emitterId, [userId]);
  }
}
