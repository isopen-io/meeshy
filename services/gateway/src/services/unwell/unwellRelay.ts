/**
 * LE RELAIS « JE NE ME SENS PAS BIEN » (#18749, SAN-02) — sur le modèle de la chute (#18748) pour
 * l'éventail et le push, et du sommeil (#18740) pour le rattrapage.
 *
 * 1. La personne DÉCLARE d'un geste (`POST /me/health/unwell`). Sans son ACCORD propre, à la version
 *    courante et hors moins de 15 ans déclarés (`unwellConsentGiven`), rien n'est rangé : la collecte est
 *    fermée, et un état résiduel s'efface chez tous.
 * 2. L'état part vers chaque Sang autorisé (`unwellAccess.ts`) : `unwell:declared` dans `user:<Sang>`
 *    (début tronqué à la minute), l'annonce SyncPill s'il est en conversation avec l'émetteur, et un push
 *    NEUTRE — au plus `maxPushesPerDay` déclarations poussées sur 24 h glissantes ; au-delà, l'état se sert
 *    sans push. Déjà déclaré : rien n'est repoussé.
 * 3. « Ça va mieux » (`DELETE /me/health/unwell`) efface (`better`) et remplace la bannière livrée par une
 *    levée neutre (même fil). Le retrait de l'accord ou de l'accès efface (`withdrawn`) de même. Expirée
 *    (12 h), l'état disparaît en silence.
 * 4. `sweepOwedUnwells` (le balayage) : le push qu'aucun appareil d'un lecteur prévenu à la déclaration n'a
 *    reçu repart, seul et de plus en plus espacé (`relations/alertResend.ts`), tant que l'état tient.
 *
 * L'éventail part HORS verrou, un lecteur après l'autre, chacun relisant l'état et la loi juste avant ; le
 * registre « servi à » ne s'écrit que sous le verrou de l'émetteur, et l'effacement ne part que vers qui a
 * reçu l'état. Aucun journal ne porte l'instant d'un malaise. JAMAIS un message de conversation.
 */
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { UNWELL_CONFIG, type UnwellAnnouncement, type UnwellClearedReason, type UnwellSnapshot, type UnwellState } from '@meeshy/shared/types/unwell';
import { isUnwellLive, servedUnwell, unwellAnnouncementOf, unwellPushStep } from '@meeshy/shared/utils/unwell';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { settleWithConcurrency } from '../../utils/settle-with-concurrency';
import { batteryCandidatesOf, formerEmittersFor, settleEach, type FormerEmitters } from '../battery/batteryAccess';
import { ReachabilityBusyError } from '../phoneReachability/phoneReachabilityStore';
import { answeredBy, claimed, dueOnSweep, owedTo, stillClaimed, withoutOwed } from '../relations/alertResend';
import { sharedReads } from '../relations/sharedReads';
import { unwellAllowedAmong, unwellConsentGiven, type UnwellDb } from './unwellAccess';
import {
  clearUnwell as clearStoredUnwell,
  forgetUnwellBanner,
  hasUnwellBanner,
  markUnwellBanner,
  owedUnwells,
  readUnwell,
  readUnwellOpenings,
  storeUnwell,
  storeUnwellOpenings,
  withUnwellLock,
  type UnwellCache,
  type StoredUnwell,
} from './unwellStore';

export type UnwellPush = {
  readonly readerId: string;
  readonly emitterId: string;
  /** La déclaration, ou la LEVÉE neutre qui remplace la bannière (« ça va mieux », accès ou accord retiré). */
  readonly kind: 'declared' | 'lifted';
};

export type UnwellRelayDeps = {
  readonly prisma: UnwellDb;
  readonly cache: UnwellCache;
  readonly io: ServerEmitIO | undefined;
  readonly now: () => number;
  /** Les lecteurs, parmi `readerIds`, en conversation avec l'émetteur (la SyncPill). */
  readonly inConversation: (params: { readonly emitterId: string; readonly readerIds: readonly string[] }) => Promise<ReadonlySet<string>>;
  /** Le push vers UN lecteur ; rend `true` quand il est parti. */
  readonly push: (push: UnwellPush) => Promise<boolean>;
};

export type UnwellDeclareOutcome =
  | { readonly kind: 'consent-required' }
  | { readonly kind: 'recorded' | 'deduplicated'; readonly state: UnwellState; readonly servedCount: number };

/** Un lecteur qui sort de l'état, et s'il en avait reçu le push. */
type Departure = { readonly readerId: string; readonly pushed: boolean };

const SWEEPS_IN_FLIGHT = 20;

const safely = (send: () => void): void => {
  try {
    send();
  } catch {
    /* rien : l'état est déjà rangé */
  }
};

const iso = (deps: UnwellRelayDeps): string => new Date(deps.now()).toISOString();
const nowDate = (deps: UnwellRelayDeps): Date => new Date(deps.now());

const emitDeclared = (deps: UnwellRelayDeps, readerId: string, state: UnwellState, announcement?: UnwellAnnouncement): void =>
  safely(() => deps.io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.UNWELL_DECLARED, { userId: state.userId, state, ...(announcement ? { announcement } : {}) }));

const emitCleared = (deps: UnwellRelayDeps, readerId: string, emitterId: string, reason: UnwellClearedReason): void =>
  safely(() => deps.io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.UNWELL_CLEARED, { userId: emitterId, reason }));

const liveOrNull = (deps: UnwellRelayDeps, stored: StoredUnwell | null): StoredUnwell | null => (isUnwellLive(stored, iso(deps)) ? stored : null);

const sameState = (a: StoredUnwell | null, b: StoredUnwell): boolean => a !== null && a.declaredAt === b.declaredAt;

const stateOf = (deps: UnwellRelayDeps, emitterId: string, stored: StoredUnwell): UnwellState | null => servedUnwell(emitterId, stored, iso(deps));

/** Qui sort de l'état en sort entièrement : ni sa bannière, ni un push encore dû ne lui survivent. */
const withoutReaders = (stored: StoredUnwell, leaving: (readerId: string) => boolean): StoredUnwell => ({
  ...stored,
  servedTo: stored.servedTo.filter((id) => !leaving(id)),
  pushedTo: stored.pushedTo.filter((id) => !leaving(id)),
  owed: stored.owed.filter((entry) => !leaving(entry.userId)),
});

/** La bannière de cette déclaration a-t-elle été livrée à ce lecteur ? Le registre, ou la marque posée sans verrou juste après le push. */
async function bannerDelivered(deps: UnwellRelayDeps, emitterId: string, stored: StoredUnwell, readerId: string): Promise<boolean> {
  if (stored.pushedTo.includes(readerId)) return true;
  return hasUnwellBanner(deps.cache, { emitterId, readerId, record: stored }).catch(() => false);
}

async function departuresOf(deps: UnwellRelayDeps, emitterId: string, stored: StoredUnwell | null, leaving: (readerId: string) => boolean): Promise<readonly Departure[]> {
  if (stored === null) return [];
  return Promise.all(stored.servedTo.filter(leaving).map(async (readerId) => ({ readerId, pushed: await bannerDelivered(deps, emitterId, stored, readerId) })));
}

const pushSafely = (deps: UnwellRelayDeps, push: UnwellPush): Promise<boolean> => deps.push(push).catch(() => false);

async function audienceOf(deps: UnwellRelayDeps, emitterId: string): Promise<ReadonlySet<string>> {
  const candidates = await batteryCandidatesOf(deps.prisma, emitterId);
  if (candidates.length === 0) return new Set();
  return unwellAllowedAmong(deps.prisma, { subjectId: emitterId, otherIds: candidates, subjectIs: 'target', now: nowDate(deps) });
}

async function sees(deps: UnwellRelayDeps, emitterId: string, readerId: string): Promise<boolean> {
  return (await unwellAllowedAmong(deps.prisma, { subjectId: emitterId, otherIds: [readerId], subjectIs: 'target', now: nowDate(deps) })).has(readerId);
}

/** L'état relu, s'il est ENCORE le même, que ce lecteur y est encore servi et que la loi le laisse encore voir. */
async function stateStillServedTo(deps: UnwellRelayDeps, emitterId: string, readerId: string, stored: StoredUnwell): Promise<StoredUnwell | null> {
  const current = liveOrNull(deps, await readUnwell(deps.cache, emitterId));
  if (!sameState(current, stored) || !current?.servedTo.includes(readerId)) return null;
  return (await sees(deps, emitterId, readerId)) ? current : null;
}

async function conversing(deps: UnwellRelayDeps, emitterId: string, readerIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (readerIds.length === 0) return new Set();
  return deps.inConversation({ emitterId, readerIds }).catch(() => new Set<string>());
}

/** L'effacement vers qui sort, et la levée neutre là où un push a été livré. */
async function sendDepartures(deps: UnwellRelayDeps, emitterId: string, departures: readonly Departure[], reason: UnwellClearedReason): Promise<void> {
  for (const { readerId, pushed } of departures) {
    emitCleared(deps, readerId, emitterId, reason);
    if (pushed) await pushSafely(deps, { readerId, emitterId, kind: 'lifted' });
    await forgetUnwellBanner(deps.cache, emitterId, readerId).catch(() => undefined);
  }
}

/** Efface l'état SOUS le verrou ; rend ce qui était servi (vivant). */
async function closeLocked(deps: UnwellRelayDeps, userId: string): Promise<StoredUnwell | null> {
  const stored = liveOrNull(deps, await readUnwell(deps.cache, userId));
  await clearStoredUnwell(deps.cache, userId);
  return stored;
}

type DeclareStep =
  | { readonly kind: 'consent-required'; readonly departed: readonly Departure[] }
  | { readonly kind: 'deduplicated'; readonly stored: StoredUnwell }
  | { readonly kind: 'recorded'; readonly stored: StoredUnwell };

/**
 * La DÉCLARATION. L'accord est relu SOUS le verrou : refusée sans lui, et un état résiduel s'efface chez
 * tous. Un état encore vivant n'est ni repoussé ni réémis. LÈVE si l'état ne se range pas.
 */
export async function declareUnwell(deps: UnwellRelayDeps, params: { readonly userId: string }): Promise<UnwellDeclareOutcome> {
  const at = iso(deps);
  const step = await withUnwellLock<DeclareStep>(deps.cache, params.userId, async () => {
    if (!(await unwellConsentGiven(deps.prisma, params.userId, nowDate(deps)))) {
      return { kind: 'consent-required', departed: await departuresOf(deps, params.userId, await closeLocked(deps, params.userId), () => true) };
    }
    const previous = liveOrNull(deps, await readUnwell(deps.cache, params.userId));
    if (previous) return { kind: 'deduplicated', stored: previous };
    const audience = await audienceOf(deps, params.userId);
    const cap = unwellPushStep(await readUnwellOpenings(deps.cache, params.userId), at);
    const stored: StoredUnwell = { declaredAt: at, servedTo: [...audience], pushedTo: [], owed: cap.push ? owedTo([...audience], at) : [] };
    if (stored.owed.length > 0) await watchOwed(deps, params.userId);
    await storeUnwell(deps.cache, params.userId, stored, deps.now());
    if (cap.push && stored.servedTo.length > 0) await storeUnwellOpenings(deps.cache, params.userId, cap.openings);
    return { kind: 'recorded', stored };
  });
  if (step.kind === 'consent-required') {
    await sendDepartures(deps, params.userId, step.departed, 'withdrawn');
    return { kind: 'consent-required' };
  }
  const state = stateOf(deps, params.userId, step.stored);
  if (state === null) return { kind: 'consent-required' };
  if (step.kind === 'recorded' && step.stored.servedTo.length > 0) await fanOutDeclared(deps, params.userId, step.stored, state);
  return { kind: step.kind, state, servedCount: step.stored.servedTo.length };
}

/** La déclaration est suivie jusqu'à sa livraison. Le suivi indisponible ne la fait JAMAIS échouer, et se tait : ce module ne tient aucun journal. */
const watchOwed = (deps: UnwellRelayDeps, userId: string): Promise<void> =>
  owedUnwells.add(deps.cache, userId, UNWELL_CONFIG.stateTtlMinutes * 60).catch(() => undefined);

/** La réponse d'un push vers un lecteur : reçu par un appareil, et sa bannière marquée. */
type PushAnswer = { readonly received: boolean; readonly marked: boolean };

/** Le push vers UN lecteur ; livré, sa bannière est marquée aussitôt, sans verrou. */
async function pushDeclared(deps: UnwellRelayDeps, emitterId: string, stored: StoredUnwell, readerId: string): Promise<PushAnswer> {
  if (!(await pushSafely(deps, { readerId, emitterId, kind: 'declared' }))) return { received: false, marked: false };
  const marked = await markUnwellBanner(deps.cache, { emitterId, readerId, record: stored, now: deps.now() }).then(() => true, () => false);
  return { received: true, marked };
}

/**
 * L'éventail, HORS verrou et un lecteur après l'autre, chacun relu juste avant. Chaque bannière livrée est
 * MARQUÉE aussitôt, sans verrou (`markUnwellBanner`) : la levée la retrouve quoi qu'il arrive ensuite.
 */
async function fanOutDeclared(deps: UnwellRelayDeps, userId: string, stored: StoredUnwell, state: UnwellState): Promise<void> {
  const pill = await conversing(deps, userId, stored.servedTo);
  const announcement = unwellAnnouncementOf(stored);
  const reached: string[] = [];
  const answers = new Map<string, PushAnswer>();
  for (const readerId of stored.servedTo) {
    const current = await stateStillServedTo(deps, userId, readerId, stored);
    if (current === null) continue;
    emitDeclared(deps, readerId, state, pill.has(readerId) ? announcement : undefined);
    reached.push(readerId);
    const isOwed = stored.owed.some((entry) => entry.userId === readerId);
    if (isOwed && stillClaimed(current.owed, stored.owed, readerId)) answers.set(readerId, await pushDeclared(deps, userId, stored, readerId));
  }
  if (reached.length > 0) await settleDeclared(deps, userId, stored, reached, answers);
}

/**
 * Après l'envoi : livraisons et échecs se rangent sous le verrou ; si l'état a été effacé ou un lecteur retiré
 * PENDANT, il est corrigé chez qui a été atteint. Un verrou resté pris ne fait JAMAIS échouer une déclaration déjà
 * rangée et poussée : les marques tiennent le registre, et la correction de l'ordre se tait.
 */
async function settleDeclared(deps: UnwellRelayDeps, userId: string, stored: StoredUnwell, reached: readonly string[], answers: ReadonlyMap<string, PushAnswer>): Promise<void> {
  const after = await withUnwellLock(deps.cache, userId, async () => {
    const current = liveOrNull(deps, await readUnwell(deps.cache, userId));
    if (!current || !sameState(current, stored)) return { current, gone: reached };
    const kept = [...answers].filter(([id, answer]) => answer.received && current.servedTo.includes(id)).map(([id]) => id);
    const owed = [...answers].reduce((due, [id, answer]) => answeredBy(due, id, answer.received), current.owed);
    if (answers.size > 0) await storeUnwell(deps.cache, userId, { ...current, pushedTo: [...new Set([...current.pushedTo, ...kept])], owed }, deps.now());
    return { current, gone: reached.filter((id) => !current.servedTo.includes(id)) };
  }).catch((error: unknown) => {
    if (error instanceof ReachabilityBusyError) return null;
    throw error;
  });
  if (after === null || after.gone.length === 0) return;
  const reason: UnwellClearedReason = after.current === null && (await unwellConsentGiven(deps.prisma, userId, nowDate(deps)).catch(() => false)) ? 'better' : 'withdrawn';
  const stillMarked = async (readerId: string): Promise<boolean> =>
    answers.get(readerId)?.marked ? hasUnwellBanner(deps.cache, { emitterId: userId, readerId, record: stored }).catch(() => true) : answers.get(readerId)?.received === true;
  const departures = await Promise.all(after.gone.map(async (readerId) => ({ readerId, pushed: await stillMarked(readerId) })));
  await sendDepartures(deps, userId, departures, reason);
}

type ResendStep = { readonly stored: StoredUnwell; readonly due: readonly string[]; readonly departed: readonly Departure[] };

/**
 * Sous le verrou : les pushs à relancer maintenant, réservés. L'audience est rejugée — qui l'a perdue sort de
 * l'état —, et une bannière déjà marquée vaut livraison. `null` : rien à envoyer ; effacé ou livré à tous, l'état
 * n'est plus suivi.
 */
async function claimUnwellResend(deps: UnwellRelayDeps, emitterId: string): Promise<ResendStep | null> {
  return withUnwellLock(deps.cache, emitterId, async () => {
    const stored = liveOrNull(deps, await readUnwell(deps.cache, emitterId));
    if (!stored || stored.owed.length === 0) {
      await owedUnwells.remove(deps.cache, emitterId);
      return null;
    }
    const due = dueOnSweep(stored.owed, deps.now());
    if (due.length === 0) return null;
    const audience = await audienceOf(deps, emitterId);
    const outside = (readerId: string): boolean => !audience.has(readerId);
    const departed = await departuresOf(deps, emitterId, stored, outside);
    const kept = withoutReaders(stored, outside);
    const marks = await Promise.all(due.map(async ({ userId }) => ((await bannerDelivered(deps, emitterId, stored, userId)) ? [userId] : [])));
    const arrived = marks.flat();
    const next: StoredUnwell = {
      ...kept,
      pushedTo: [...new Set([...kept.pushedTo, ...arrived.filter((id) => audience.has(id))])],
      owed: claimed(withoutOwed(kept.owed, arrived), due, iso(deps)),
    };
    await storeUnwell(deps.cache, emitterId, next, deps.now());
    return { stored: next, due: due.map((entry) => entry.userId).filter((id) => next.owed.some((entry) => entry.userId === id)), departed };
  });
}

/** Une passe sur UNE déclaration : le renvoi, par push seul, l'état et la loi relus juste avant chacun. Rend `false` quand rien n'est parti. */
async function resendUnwell(deps: UnwellRelayDeps, emitterId: string): Promise<boolean> {
  const step = await claimUnwellResend(deps, emitterId);
  if (step === null) return false;
  await sendDepartures(deps, emitterId, step.departed, 'withdrawn');
  const attempts = await Promise.all(step.due.map(async (readerId) => {
    const current = await stateStillServedTo(deps, emitterId, readerId, step.stored);
    if (current === null || !stillClaimed(current.owed, step.stored.owed, readerId)) return [];
    return [[readerId, await pushDeclared(deps, emitterId, step.stored, readerId)] as const];
  }));
  const answers = new Map(attempts.flat());
  if (answers.size === 0) return false;
  await settleDeclared(deps, emitterId, step.stored, [...answers.keys()], answers);
  return true;
}

/**
 * Le balayage des pushs dus : rend le nombre de déclarations relancées. Une en erreur ne retient pas les autres et sera
 * reprise à la passe suivante ; l'échec se dit à la fin, par un nombre seul — jamais par ce que la lecture portait.
 */
export async function sweepOwedUnwells(deps: UnwellRelayDeps): Promise<number> {
  const outcomes = await settleWithConcurrency(await owedUnwells.users(deps.cache), SWEEPS_IN_FLIGHT, (emitterId) => resendUnwell(deps, emitterId));
  const failures = outcomes.filter((outcome) => outcome.status === 'rejected').length;
  if (failures > 0) throw new Error(`${failures} déclaration(s) non relancée(s), reprises à la passe suivante`);
  return outcomes.filter((outcome) => outcome.status === 'fulfilled' && outcome.value).length;
}

/** « Ça va mieux » : l'état disparaît chez tous ceux qui le voyaient (`better`), la bannière livrée est levée. `false` sans état. */
export async function clearUnwell(deps: UnwellRelayDeps, userId: string): Promise<boolean> {
  const previous = await withUnwellLock(deps.cache, userId, () => closeLocked(deps, userId));
  if (!previous) return false;
  await sendDepartures(deps, userId, await departuresOf(deps, userId, previous, () => true), 'better');
  return true;
}

/**
 * Le RETRAIT de l'accord global : `write` efface l'accord D'ABORD — un verrou resté pris ne retient jamais
 * un retrait —, puis, sous le verrou, l'état disparaît ; chaque lecteur servi reçoit `withdrawn` et la
 * levée de sa bannière. Une déclaration qui l'a croisé relit l'accord sous le verrou et est refusée.
 */
export async function withdrawUnwellConsent(deps: UnwellRelayDeps, emitterId: string, write: () => Promise<void>): Promise<void> {
  await write();
  const previous = await withUnwellLock(deps.cache, emitterId, () => closeLocked(deps, emitterId));
  await sendDepartures(deps, emitterId, await departuresOf(deps, emitterId, previous, () => true), 'withdrawn');
}

type PairChange = { readonly kind: 'gained'; readonly stored: StoredUnwell } | { readonly kind: 'lost'; readonly departure: Departure };

/**
 * Rejuge, SOUS le verrou de l'émetteur, un lecteur : qui la loi sert et n'avait pas l'état le reçoit (sans
 * push ni annonce) ; qui figurait au registre et ne l'est plus le voit s'effacer. Sans accord courant,
 * l'état s'efface chez TOUS et la clé disparaît.
 */
async function rejudgeReader(deps: UnwellRelayDeps, emitterId: string, readerId: string): Promise<void> {
  const change = await withUnwellLock<PairChange | { readonly kind: 'dropped'; readonly departed: readonly Departure[] } | null>(deps.cache, emitterId, async () => {
    const stored = liveOrNull(deps, await readUnwell(deps.cache, emitterId));
    if (!stored) return null;
    if (!(await unwellConsentGiven(deps.prisma, emitterId, nowDate(deps)))) return { kind: 'dropped', departed: await departuresOf(deps, emitterId, await closeLocked(deps, emitterId), () => true) };
    const after = await sees(deps, emitterId, readerId);
    const before = stored.servedTo.includes(readerId);
    if (after && !before) {
      const next: StoredUnwell = { ...stored, servedTo: [...stored.servedTo, readerId] };
      await storeUnwell(deps.cache, emitterId, next, deps.now());
      return { kind: 'gained', stored: next };
    }
    if (!after && before) {
      await storeUnwell(deps.cache, emitterId, withoutReaders(stored, (id) => id === readerId), deps.now());
      return { kind: 'lost', departure: { readerId, pushed: await bannerDelivered(deps, emitterId, stored, readerId) } };
    }
    return null;
  });
  if (change?.kind === 'dropped') await sendDepartures(deps, emitterId, change.departed, 'withdrawn');
  if (change?.kind === 'lost') await sendDepartures(deps, emitterId, [change.departure], 'withdrawn');
  if (change?.kind === 'gained') {
    const state = stateOf(deps, emitterId, change.stored);
    if (state !== null && (await stateStillServedTo(deps, emitterId, readerId, change.stored)) !== null) emitDeclared(deps, readerId, state);
  }
}

/** Rejoue une paire dans les DEUX sens après un changement de lien, de blocage ou d'accord par personne. */
export async function refreshUnwellBetween(deps: UnwellRelayDeps, params: { readonly userA: string; readonly userB: string }): Promise<void> {
  for (const [emitterId, readerId] of [[params.userA, params.userB], [params.userB, params.userA]] as const) {
    await rejudgeReader(deps, emitterId, readerId);
  }
}

/**
 * Un compte a perdu des accès HORS des routes de lien (rôle d'équipe retiré, compte désactivé ou supprimé),
 * dans les deux rôles. Comme LECTEUR, ses émetteurs possibles comptent l'équipe même quand il n'en est plus.
 */
export async function reconcileUnwellOfAccount(deps: UnwellRelayDeps, userId: string, options: { readonly formerEmitters?: FormerEmitters } = {}): Promise<void> {
  const own = liveOrNull(deps, await readUnwell(deps.cache, userId));
  await settleEach(own?.servedTo ?? [], (readerId) => rejudgeReader(deps, userId, readerId));
  const emitters = await formerEmittersFor(deps.prisma, userId, options.formerEmitters);
  if (emitters.length === 0) return;
  const allowed = await unwellAllowedAmong(deps.prisma, { subjectId: userId, otherIds: emitters, subjectIs: 'viewer', now: nowDate(deps) });
  await settleEach(emitters.filter((id) => !allowed.has(id)), async (emitterId) => {
    const stored = await readUnwell(deps.cache, emitterId);
    if (stored?.servedTo.includes(userId)) await rejudgeReader(deps, emitterId, userId);
  });
}

/**
 * Ce que `readerId` voit, à la connexion. Chaque émetteur autorisé est relu et rejugé sous son verrou, et
 * ne range le lecteur à son registre que s'il lui sert un état ; un verrou resté pris le tait.
 */
export async function unwellSnapshotFor(deps: UnwellRelayDeps, readerId: string): Promise<UnwellSnapshot> {
  const reads = sharedReads(deps.prisma);
  const candidates = await batteryCandidatesOf(reads, readerId);
  if (candidates.length === 0) return { items: [] };
  const allowed = [...(await unwellAllowedAmong(reads, { subjectId: readerId, otherIds: candidates, subjectIs: 'viewer', now: nowDate(deps) }))];
  const items = await Promise.all(allowed.map(async (emitterId): Promise<UnwellState | null> => {
    try {
      return await withUnwellLock(deps.cache, emitterId, async () => {
        const stored = liveOrNull(deps, await readUnwell(deps.cache, emitterId));
        const state = stored === null ? null : stateOf(deps, emitterId, stored);
        if (stored === null || state === null) return null;
        if (!(await sees(deps, emitterId, readerId))) return null;
        if (!stored.servedTo.includes(readerId)) await storeUnwell(deps.cache, emitterId, { ...stored, servedTo: [...stored.servedTo, readerId] }, deps.now());
        return state;
      });
    } catch (error) {
      if (error instanceof ReachabilityBusyError) return null;
      throw error;
    }
  }));
  return { items: items.filter((item): item is UnwellState => item !== null) };
}
