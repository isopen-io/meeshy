/**
 * LE RELAIS DU MODE DE DÉPLACEMENT (#18742, TEL-06) — sur le modèle du sommeil déduit (#18740), dont il
 * reprend les corrections d'audit (b8a0ce1fd), et du régime d'accès d'« en appel » (#18753).
 *
 * - C'est l'APPAREIL qui lit le mode (`CMMotionActivity`, Activity Recognition) : le serveur valide le
 *   rapport, le juge (`motionStep`, partagé) et range le DERNIER état (`motionStore.ts`, scellé, aucun
 *   historique) ;
 * - chaque lecteur autorisé (`motionAccess.ts`) reçoit `motion:updated` dans `user:<lecteur>` avec l'état
 *   servi (début arrondi à la minute) ; `motion:cleared` retire l'état ;
 * - tout ce qui sert, efface ou écrit le registre « servi à » passe sous le verrou de l'émetteur, par le relais
 *   commun des états rangés avec leurs lecteurs (`deviceState/registeredState.ts`), et la coupure comme l'état
 *   du compte y sont RELUS avant de ranger ;
 * - l'effacement ne part que vers un lecteur du registre : qui n'a jamais vu l'état n'apprend rien.
 *
 * « Au volant » (ACT-02, #18754) n'est rien de plus que le mode `automotive`, présenté par les clients.
 * Rien n'est poussé, rien n'est rangé dans les alertes, rien n'est annoncé, rien ne part au journal.
 * JAMAIS un message de conversation.
 */
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { MotionReport, MotionSnapshot, MotionState } from '@meeshy/shared/types/motion';
import { motionReportVerdict, motionStep, servedMotion, type MotionRecord } from '@meeshy/shared/utils/motion';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { registeredStateRelay } from '../deviceState/registeredState';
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

const nowIso = (deps: MotionRelayDeps): string => new Date(deps.now()).toISOString();

const recordOf = (stored: StoredMotion | null): MotionRecord | null =>
  stored === null ? null : { mode: stored.mode, since: stored.since, reportedAt: stored.reportedAt };

const relay = registeredStateRelay<MotionDb, MotionCache, StoredMotion, MotionState>({
  read: readMotion,
  store: storeMotion,
  clear: clearMotion,
  withLock: withMotionLock,
  served: (emitterId, stored, now) => servedMotion(emitterId, recordOf(stored), new Date(now).toISOString()),
  open: async (prisma, emitterId) => !(await motionSharingClosed(prisma, emitterId)),
  allowedAmong: motionAllowedAmong,
  candidatesOf: motionCandidatesOf,
  updated: (state) => [SERVER_EVENTS.MOTION_UPDATED, { userId: state.userId, state }],
  cleared: (emitterId) => [SERVER_EVENTS.MOTION_CLEARED, { userId: emitterId }],
  unservable: 'drop',
  snapshotRereadsOpen: true,
});

const sameServed = (a: MotionState | null, b: MotionState | null): boolean =>
  a !== null && b !== null && a.mode === b.mode && a.since === b.since && a.expiresAt === b.expiresAt;

const refuseClosed = async (deps: MotionRelayDeps, emitterId: string): Promise<'disabled'> => {
  await withMotionLock(deps.cache, emitterId, () => relay.dropEverywhere(deps, emitterId));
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
    if (await motionSharingClosed(deps.prisma, params.userId)) return relay.dropEverywhere(deps, params.userId).then(() => 'disabled' as const);
    const previous = await readMotion(deps.cache, params.userId);
    const record = motionStep(recordOf(previous), { ...params.report, at });
    if (previous !== null && record.reportedAt === previous.reportedAt && record.mode === previous.mode && record.since === previous.since) return 'unchanged';
    const before = servedMotion(params.userId, recordOf(previous), at);
    const state = servedMotion(params.userId, record, at);
    const registered = previous?.servedTo ?? [];
    const { served, gone, fresh } = await relay.serving(deps, params.userId, { state, audience, registered });
    await storeMotion(deps.cache, params.userId, { ...record, servedTo: served }, deps.now());
    gone.forEach((id) => relay.emitCleared(deps, id, params.userId));
    if (state === null) return 'recorded';
    const recipients = sameServed(before, state) ? fresh : served;
    recipients.forEach((id) => relay.emitUpdated(deps, id, state));
    return 'recorded';
  });
}

/** Ce que `readerId` voit, à la connexion (`GET /relations/motion`). */
export const motionSnapshotFor = (deps: MotionRelayDeps, readerId: string): Promise<MotionSnapshot> => relay.snapshotFor(deps, readerId);

/** Rejoue une paire dans les DEUX sens après un changement de lien, de blocage, d'accord par personne ou au palier. */
export const refreshMotionBetween = (deps: MotionRelayDeps, pair: { readonly userA: string; readonly userB: string }): Promise<void> =>
  relay.refreshBetween(deps, pair);

/**
 * Rejoue TOUTE l'audience d'un émetteur — ses candidats et son registre — après un changement qui ne nomme
 * personne : le fantôme global ou ciblé (le voile de la position), la coupure.
 */
export async function refreshMotionAudience(deps: MotionRelayDeps, emitterId: string): Promise<void> {
  const candidates = await motionCandidatesOf(deps.prisma, emitterId);
  const registered = (await readMotion(deps.cache, emitterId))?.servedTo ?? [];
  await relay.rejudge(deps, emitterId, [...new Set([...candidates, ...registered])]);
}

/**
 * La COUPURE globale : `write` l'écrit D'ABORD — un verrou resté pris ne retient jamais une coupure —, puis,
 * sous le verrou, l'état disparaît et s'efface chez tous ceux qui le voyaient. Un rapport qui suit, ou qui
 * l'a croisée, relit la coupure sous le verrou et est refusé.
 */
export async function cutMotionSharing(deps: MotionRelayDeps, emitterId: string, write: () => Promise<void>): Promise<void> {
  await write();
  await withMotionLock(deps.cache, emitterId, () => relay.dropEverywhere(deps, emitterId));
}

/** Un compte a perdu des accès hors des routes de lien (rôle retiré, compte désactivé ou supprimé), dans les deux rôles. */
export async function reconcileMotionOfAccount(deps: MotionRelayDeps, userId: string): Promise<void> {
  await relay.rejudge(deps, userId, 'registered');
  for (const emitterId of await motionFormerPeersOf(deps.prisma, userId)) await relay.rejudgeIfServed(deps, emitterId, userId);
}
