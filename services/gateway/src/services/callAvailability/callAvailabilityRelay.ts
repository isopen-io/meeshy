/**
 * LE RELAIS « DISPO POUR UN APPEL » (#18743, TEL-07) — sur le modèle du malaise déclaré (#18749) pour
 * l'éventail, la marque de bannière et le rattrapage, sans rien de ce qui tient à la santé (accord, âge).
 *
 * 1. La personne POSE son statut d'un geste (`PUT /me/call-availability`) pour une durée FERMÉE : « 1 h »,
 *    ou « ce soir » (minuit local, 12 h au plus). Le geste vaut accord. Reposer pendant un statut en cours
 *    remplace sa FIN, sans push ni annonce.
 * 2. Le statut part vers chaque lecteur autorisé (`callAvailabilityAccess.ts`) : `call-availability:updated`
 *    dans `user:<lecteur>`, l'annonce SyncPill s'il est en conversation avec l'émetteur, et un push — au plus
 *    `maxPushesPerDay` poses poussées sur 24 h glissantes ; au-delà, le statut se sert sans push.
 * 3. L'extinction à la main (`DELETE`) efface (`ended`) et remplace la bannière LIVRÉE (même fil). Le retrait
 *    de l'accès (exclusion, lien, blocage, mode fantôme, compte) efface (`withdrawn`). À sa fin, il disparaît
 *    en silence.
 *
 * L'éventail part HORS verrou, un lecteur après l'autre, chacun relisant le statut et la loi juste avant ; le
 * registre ne s'écrit que sous le verrou de l'émetteur. JAMAIS un message de conversation.
 */
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type {
  CallAvailabilityAnnouncement,
  CallAvailabilityClearedReason,
  CallAvailabilityDuration,
  CallAvailabilityMine,
  CallAvailabilitySnapshot,
  CallAvailabilityState,
} from '@meeshy/shared/types/call-availability';
import {
  callAvailabilityAnnouncementOf,
  callAvailabilityEndsAt,
  callAvailabilityPushStep,
  isCallAvailabilityLive,
  servedCallAvailability,
} from '@meeshy/shared/utils/call-availability';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { settleEach } from '../battery/batteryAccess';
import { localTimeCandidatesOf, localTimeFormerPeersOf } from '../localTime/localTimeAccess';
import { ReachabilityBusyError } from '../phoneReachability/phoneReachabilityStore';
import { sharedReads } from '../relations/sharedReads';
import { callAvailabilityAllowedAmong, type CallAvailabilityDb } from './callAvailabilityAccess';
import {
  deleteStoredCallAvailability,
  forgetCallAvailabilityBanner,
  hasCallAvailabilityBanner,
  markCallAvailabilityBanner,
  readCallAvailabilityOpenings,
  readStoredCallAvailability,
  storeCallAvailability,
  storeCallAvailabilityOpenings,
  withCallAvailabilityLock,
  type CallAvailabilityCache,
  type StoredCallAvailability,
} from './callAvailabilityStore';

export type CallAvailabilityPush = {
  readonly readerId: string;
  readonly emitterId: string;
  /** La pose, ou la FIN qui remplace la bannière livrée (extinction à la main, accès retiré). */
  readonly kind: 'available' | 'ended';
  /** La fin EXACTE de la pose, que le push compose dans le fuseau du lecteur. */
  readonly until: string;
};

export type CallAvailabilityRelayDeps = {
  readonly prisma: CallAvailabilityDb;
  readonly cache: CallAvailabilityCache;
  readonly io: ServerEmitIO | undefined;
  readonly now: () => number;
  /** Les lecteurs, parmi `readerIds`, en conversation avec l'émetteur (la SyncPill). */
  readonly inConversation: (params: { readonly emitterId: string; readonly readerIds: readonly string[] }) => Promise<ReadonlySet<string>>;
  /** Le push vers UN lecteur ; rend `true` quand un appareil l'a reçu. */
  readonly push: (push: CallAvailabilityPush) => Promise<boolean>;
};

export type CallAvailabilitySetOutcome = {
  /** `recorded` : une pose neuve ; `extended` : un statut était en cours, sa fin est remplacée. */
  readonly kind: 'recorded' | 'extended';
  readonly state: CallAvailabilityState;
  readonly servedCount: number;
};

type Departure = { readonly readerId: string; readonly pushed: boolean };

const safely = (send: () => void): void => {
  try {
    send();
  } catch {
    /* rien : le statut est déjà rangé */
  }
};

const iso = (deps: CallAvailabilityRelayDeps): string => new Date(deps.now()).toISOString();
const nowDate = (deps: CallAvailabilityRelayDeps): Date => new Date(deps.now());

const emitUpdated = (deps: CallAvailabilityRelayDeps, readerId: string, state: CallAvailabilityState, announcement?: CallAvailabilityAnnouncement): void =>
  safely(() => deps.io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.CALL_AVAILABILITY_UPDATED, { userId: state.userId, state, ...(announcement ? { announcement } : {}) }));

const emitCleared = (deps: CallAvailabilityRelayDeps, readerId: string, emitterId: string, reason: CallAvailabilityClearedReason): void =>
  safely(() => deps.io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.CALL_AVAILABILITY_CLEARED, { userId: emitterId, reason }));

const liveOrNull = (deps: CallAvailabilityRelayDeps, stored: StoredCallAvailability | null): StoredCallAvailability | null =>
  isCallAvailabilityLive(stored, iso(deps)) ? stored : null;

const samePose = (a: StoredCallAvailability | null, b: StoredCallAvailability): boolean => a !== null && a.since === b.since;

const stateOf = (deps: CallAvailabilityRelayDeps, emitterId: string, stored: StoredCallAvailability): CallAvailabilityState | null =>
  servedCallAvailability(emitterId, stored, iso(deps));

const readLive = async (deps: CallAvailabilityRelayDeps, userId: string): Promise<StoredCallAvailability | null> =>
  liveOrNull(deps, await readStoredCallAvailability(deps.cache, userId));

async function bannerDelivered(deps: CallAvailabilityRelayDeps, emitterId: string, stored: StoredCallAvailability, readerId: string): Promise<boolean> {
  if (stored.pushedTo.includes(readerId)) return true;
  return hasCallAvailabilityBanner(deps.cache, { emitterId, readerId, record: stored }).catch(() => false);
}

async function departuresOf(deps: CallAvailabilityRelayDeps, emitterId: string, stored: StoredCallAvailability | null, leaving: (readerId: string) => boolean): Promise<readonly Departure[]> {
  if (stored === null) return [];
  return Promise.all(stored.servedTo.filter(leaving).map(async (readerId) => ({ readerId, pushed: await bannerDelivered(deps, emitterId, stored, readerId) })));
}

const pushSafely = (deps: CallAvailabilityRelayDeps, push: CallAvailabilityPush): Promise<boolean> => deps.push(push).catch(() => false);

async function audienceOf(deps: CallAvailabilityRelayDeps, emitterId: string): Promise<ReadonlySet<string>> {
  const candidates = await localTimeCandidatesOf(deps.prisma, emitterId);
  if (candidates.length === 0) return new Set();
  return callAvailabilityAllowedAmong(deps.prisma, { subjectId: emitterId, otherIds: candidates, subjectIs: 'target', now: nowDate(deps) });
}

async function sees(deps: CallAvailabilityRelayDeps, emitterId: string, readerId: string): Promise<boolean> {
  return (await callAvailabilityAllowedAmong(deps.prisma, { subjectId: emitterId, otherIds: [readerId], subjectIs: 'target', now: nowDate(deps) })).has(readerId);
}

/** La pose est-elle ENCORE la même, ce lecteur encore servi, et la loi le laisse-t-elle encore voir ? */
async function stillServed(deps: CallAvailabilityRelayDeps, emitterId: string, readerId: string, stored: StoredCallAvailability): Promise<boolean> {
  const current = await readLive(deps, emitterId);
  if (!samePose(current, stored) || !current?.servedTo.includes(readerId)) return false;
  return sees(deps, emitterId, readerId);
}

async function conversing(deps: CallAvailabilityRelayDeps, emitterId: string, readerIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (readerIds.length === 0) return new Set();
  return deps.inConversation({ emitterId, readerIds }).catch(() => new Set<string>());
}

/** L'effacement vers qui sort, et la fin là où une bannière a été livrée. */
async function sendDepartures(deps: CallAvailabilityRelayDeps, emitterId: string, until: string, departures: readonly Departure[], reason: CallAvailabilityClearedReason): Promise<void> {
  for (const { readerId, pushed } of departures) {
    emitCleared(deps, readerId, emitterId, reason);
    if (pushed) await pushSafely(deps, { readerId, emitterId, kind: 'ended', until });
    await forgetCallAvailabilityBanner(deps.cache, emitterId, readerId).catch(() => undefined);
  }
}

async function closeLocked(deps: CallAvailabilityRelayDeps, userId: string): Promise<StoredCallAvailability | null> {
  const stored = await readLive(deps, userId);
  await deleteStoredCallAvailability(deps.cache, userId);
  return stored;
}

type SetStep =
  | { readonly kind: 'extended'; readonly stored: StoredCallAvailability }
  | { readonly kind: 'recorded'; readonly stored: StoredCallAvailability; readonly push: boolean };

/**
 * La POSE. Un statut en cours voit sa FIN remplacée (`extended`) et est réémis à ses lecteurs, sans push ni
 * annonce. Sinon, une pose neuve part vers chaque lecteur autorisé. LÈVE si le statut ne se range pas.
 */
export async function setCallAvailability(
  deps: CallAvailabilityRelayDeps,
  params: { readonly userId: string; readonly duration: CallAvailabilityDuration; readonly timeZone: string },
): Promise<CallAvailabilitySetOutcome> {
  const at = iso(deps);
  const until = new Date(callAvailabilityEndsAt({ duration: params.duration, timeZone: params.timeZone, now: deps.now() })).toISOString();
  const step = await withCallAvailabilityLock<SetStep>(deps.cache, params.userId, async () => {
    const previous = await readLive(deps, params.userId);
    if (previous) {
      const stored: StoredCallAvailability = { ...previous, until };
      await storeCallAvailability(deps.cache, params.userId, stored, deps.now());
      return { kind: 'extended', stored };
    }
    const audience = await audienceOf(deps, params.userId);
    const stored: StoredCallAvailability = { since: at, until, servedTo: [...audience], pushedTo: [] };
    await storeCallAvailability(deps.cache, params.userId, stored, deps.now());
    const cap = callAvailabilityPushStep(await readCallAvailabilityOpenings(deps.cache, params.userId), at);
    if (cap.push && stored.servedTo.length > 0) await storeCallAvailabilityOpenings(deps.cache, params.userId, cap.openings);
    return { kind: 'recorded', stored, push: cap.push };
  });
  const state = stateOf(deps, params.userId, step.stored);
  if (state === null) throw new Error('call-availability: pose déjà éteinte');
  if (step.kind === 'extended') await reemit(deps, params.userId, step.stored, state);
  if (step.kind === 'recorded' && step.stored.servedTo.length > 0) await fanOutAvailable(deps, params.userId, step.stored, state, step.push);
  return { kind: step.kind, state, servedCount: step.stored.servedTo.length };
}

async function reemit(deps: CallAvailabilityRelayDeps, userId: string, stored: StoredCallAvailability, state: CallAvailabilityState): Promise<void> {
  for (const readerId of stored.servedTo) {
    if (await stillServed(deps, userId, readerId, stored)) emitUpdated(deps, readerId, state);
  }
}

/**
 * L'éventail, HORS verrou et un lecteur après l'autre, chacun relu juste avant. Chaque bannière livrée est
 * MARQUÉE aussitôt, sans verrou ; les lecteurs poussés sont rangés ensuite sous le verrou. Si le statut a
 * été éteint ou un lecteur retiré PENDANT, il est corrigé chez qui a été atteint. Un verrou resté pris ne
 * fait jamais échouer une pose déjà rangée : les marques tiennent le registre.
 */
async function fanOutAvailable(deps: CallAvailabilityRelayDeps, userId: string, stored: StoredCallAvailability, state: CallAvailabilityState, push: boolean): Promise<void> {
  const pill = await conversing(deps, userId, stored.servedTo);
  const announcement = callAvailabilityAnnouncementOf(stored);
  const reached: string[] = [];
  const pushed: string[] = [];
  const marked = new Set<string>();
  for (const readerId of stored.servedTo) {
    if (!(await stillServed(deps, userId, readerId, stored))) continue;
    emitUpdated(deps, readerId, state, pill.has(readerId) ? announcement : undefined);
    reached.push(readerId);
    if (!push || !(await pushSafely(deps, { readerId, emitterId: userId, kind: 'available', until: stored.until }))) continue;
    pushed.push(readerId);
    const mark = await markCallAvailabilityBanner(deps.cache, { emitterId: userId, readerId, record: stored, now: deps.now() }).then(() => true, () => false);
    if (mark) marked.add(readerId);
  }
  if (reached.length === 0) return;
  const after = await withCallAvailabilityLock(deps.cache, userId, async () => {
    const current = await readLive(deps, userId);
    if (!current || !samePose(current, stored)) return { current, gone: reached };
    const kept = pushed.filter((reader) => current.servedTo.includes(reader));
    if (kept.length > 0) await storeCallAvailability(deps.cache, userId, { ...current, pushedTo: [...new Set([...current.pushedTo, ...kept])] }, deps.now());
    return { current, gone: reached.filter((reader) => !current.servedTo.includes(reader)) };
  }).catch((error: unknown) => {
    if (error instanceof ReachabilityBusyError) return null;
    throw error;
  });
  if (after === null || after.gone.length === 0) return;
  const reason: CallAvailabilityClearedReason = after.current === null ? 'ended' : 'withdrawn';
  const stillMarked = async (readerId: string): Promise<boolean> =>
    marked.has(readerId) ? hasCallAvailabilityBanner(deps.cache, { emitterId: userId, readerId, record: stored }).catch(() => true) : pushed.includes(readerId);
  const departures = await Promise.all(after.gone.map(async (readerId) => ({ readerId, pushed: await stillMarked(readerId) })));
  await sendDepartures(deps, userId, stored.until, departures, reason);
}

/** L'extinction à la main : le statut disparaît chez tous ses lecteurs (`ended`), la bannière livrée est remplacée. `false` sans statut. */
export async function clearCallAvailability(deps: CallAvailabilityRelayDeps, userId: string): Promise<boolean> {
  const previous = await withCallAvailabilityLock(deps.cache, userId, () => closeLocked(deps, userId));
  if (!previous) return false;
  await sendDepartures(deps, userId, previous.until, await departuresOf(deps, userId, previous, () => true), 'ended');
  return true;
}

/** L'oubli d'un compte qui part : le statut s'efface chez tous (`withdrawn`), et sa clé disparaît. */
export async function forgetCallAvailabilityOf(deps: CallAvailabilityRelayDeps, userId: string): Promise<void> {
  const previous = await withCallAvailabilityLock(deps.cache, userId, () => closeLocked(deps, userId));
  if (previous) await sendDepartures(deps, userId, previous.until, await departuresOf(deps, userId, previous, () => true), 'withdrawn');
}

/** MON statut, relu sur chacun de mes appareils : servi même en mode fantôme, aux mêmes arrondis que mes lecteurs. */
export async function readCallAvailability(deps: CallAvailabilityRelayDeps, userId: string): Promise<CallAvailabilityMine> {
  const stored = await readLive(deps, userId);
  const state = stored === null ? null : stateOf(deps, userId, stored);
  return state === null ? { available: false, since: null, availableUntil: null } : { available: true, since: state.since, availableUntil: state.until };
}

type PairChange = { readonly kind: 'gained'; readonly stored: StoredCallAvailability } | { readonly kind: 'lost'; readonly departure: Departure; readonly until: string };

/** Rejuge, SOUS le verrou de l'émetteur, un lecteur : qui gagne l'accès reçoit le statut (sans push ni annonce), qui le perd le voit s'effacer. */
async function rejudgeReader(deps: CallAvailabilityRelayDeps, emitterId: string, readerId: string): Promise<void> {
  const change = await withCallAvailabilityLock<PairChange | null>(deps.cache, emitterId, async () => {
    const stored = await readLive(deps, emitterId);
    if (!stored) return null;
    const after = await sees(deps, emitterId, readerId);
    const before = stored.servedTo.includes(readerId);
    if (after && !before) {
      const next: StoredCallAvailability = { ...stored, servedTo: [...stored.servedTo, readerId] };
      await storeCallAvailability(deps.cache, emitterId, next, deps.now());
      return { kind: 'gained', stored: next };
    }
    if (!after && before) {
      await storeCallAvailability(deps.cache, emitterId, { ...stored, servedTo: stored.servedTo.filter((r) => r !== readerId), pushedTo: stored.pushedTo.filter((r) => r !== readerId) }, deps.now());
      return { kind: 'lost', departure: { readerId, pushed: await bannerDelivered(deps, emitterId, stored, readerId) }, until: stored.until };
    }
    return null;
  });
  if (change?.kind === 'lost') await sendDepartures(deps, emitterId, change.until, [change.departure], 'withdrawn');
  if (change?.kind === 'gained') {
    const state = stateOf(deps, emitterId, change.stored);
    if (state !== null && (await stillServed(deps, emitterId, readerId, change.stored))) emitUpdated(deps, readerId, state);
  }
}

/** Rejoue une paire dans les DEUX sens après un changement de lien, de blocage ou d'exclusion par personne. */
export async function refreshCallAvailabilityBetween(deps: CallAvailabilityRelayDeps, params: { readonly userA: string; readonly userB: string }): Promise<void> {
  for (const [emitterId, readerId] of [[params.userA, params.userB], [params.userB, params.userA]] as const) {
    await rejudgeReader(deps, emitterId, readerId);
  }
}

/** Rejuge TOUTE l'audience d'un émetteur après un changement global (mode fantôme posé ou levé). */
export async function refreshCallAvailabilityAudience(deps: CallAvailabilityRelayDeps, emitterId: string): Promise<void> {
  const stored = await readLive(deps, emitterId);
  if (!stored) return;
  const candidates = await localTimeCandidatesOf(deps.prisma, emitterId);
  await settleEach([...new Set([...stored.servedTo, ...candidates])], (readerId) => rejudgeReader(deps, emitterId, readerId));
}

/**
 * Un compte a perdu des accès HORS des routes de lien (rôle d'équipe retiré, compte désactivé ou supprimé),
 * dans les deux rôles. Comme LECTEUR, ses émetteurs possibles comptent l'équipe même quand il n'en est plus.
 */
export async function reconcileCallAvailabilityOfAccount(deps: CallAvailabilityRelayDeps, userId: string): Promise<void> {
  const own = await readLive(deps, userId);
  await settleEach(own?.servedTo ?? [], (readerId) => rejudgeReader(deps, userId, readerId));
  const emitters = await localTimeFormerPeersOf(deps.prisma, userId);
  if (emitters.length === 0) return;
  const allowed = await callAvailabilityAllowedAmong(deps.prisma, { subjectId: userId, otherIds: emitters, subjectIs: 'viewer', now: nowDate(deps) });
  await settleEach(emitters.filter((id) => !allowed.has(id)), async (emitterId) => {
    const stored = await readStoredCallAvailability(deps.cache, emitterId);
    if (stored?.servedTo.includes(userId)) await rejudgeReader(deps, emitterId, userId);
  });
}

/**
 * Ce que `readerId` voit, à la connexion (`GET /relations/call-availability`). Un émetteur sans statut est écarté
 * SANS verrou (une reconnexion de masse ne ralentit pas ses poses) ; un émetteur autorisé dont le statut vit est
 * relu sous son verrou et ne range le lecteur à son registre que s'il lui sert un statut ; un verrou resté
 * pris le tait.
 */
export async function callAvailabilitySnapshotFor(deps: CallAvailabilityRelayDeps, readerId: string): Promise<CallAvailabilitySnapshot> {
  const reads = sharedReads(deps.prisma);
  const candidates = await localTimeCandidatesOf(reads, readerId);
  if (candidates.length === 0) return { items: [] };
  const allowed = [...(await callAvailabilityAllowedAmong(reads, { subjectId: readerId, otherIds: candidates, subjectIs: 'viewer', now: nowDate(deps) }))];
  const items = await Promise.all(allowed.map(async (emitterId): Promise<CallAvailabilityState | null> => {
    if ((await readLive(deps, emitterId)) === null) return null;
    try {
      return await withCallAvailabilityLock(deps.cache, emitterId, async () => {
        const stored = await readLive(deps, emitterId);
        const state = stored === null ? null : stateOf(deps, emitterId, stored);
        if (stored === null || state === null) return null;
        if (!(await sees(deps, emitterId, readerId))) return null;
        if (!stored.servedTo.includes(readerId)) await storeCallAvailability(deps.cache, emitterId, { ...stored, servedTo: [...stored.servedTo, readerId] }, deps.now());
        return state;
      });
    } catch (error) {
      if (error instanceof ReachabilityBusyError) return null;
      throw error;
    }
  }));
  return { items: items.filter((item): item is CallAvailabilityState => item !== null) };
}
