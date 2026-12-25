/**
 * LE RELAIS DU SOS (#14148, SEC-01) ET DE SON ACCUSÉ (#21115, VIE-02), sur le modèle de la chute
 * détectée (`fallDetection/fallRelay.ts`).
 *
 * 1. `triggerSos` ouvre l'épisode et le pousse TOUT DE SUITE à chaque Sang autorisé (`sos:started`
 *    dans `user:<Sang>` et l'alerte qui sonne comme le Bring). Un second appui ne relance que ceux que
 *    l'alerte n'a pas atteints.
 * 2. `updateSosPosition` range la position en direct et la sert à chaque lecteur.
 * 3. `ackSos` : « Je l'ai vu » / « J'arrive » — la personne apprend QUI (`sos:ack-received` et un
 *    push), les lecteurs n'en voient que les COMPTES.
 * 4. `sweepSos` (le balayage) : sans aucun accusé après `escalateAfterSec`, les Proches désignés
 *    reçoivent le SOS ; après `emergencyNumberAfterSec`, la personne est invitée à appeler les
 *    secours ; à l'expiration, chacun est prévenu. L'alerte qu'aucun appareil n'a reçue repart, de plus
 *    en plus espacée (`relations/alertResend.ts`).
 * 5. `endSos` : la fin part à tous ceux qui l'ont reçu. Pendant le délai qui suit l'expiration (le temps que
 *    le balayage l'annonce), une fin ou une relance annonce l'expiration de l'épisode échu : aucun ne finit en silence.
 *
 * Avant CHAQUE envoi, l'audience est rejugée par la loi : un lecteur qui l'a perdue (blocage, lien
 * baissé, compte parti) sort de l'épisode avec `withdrawn`, son accusé avec lui, et rien d'autre ne lui
 * part. Les envois partent HORS verrou, tous les lecteurs ensemble : un appareil lent ne retarde personne.
 * APRÈS chacun, l'épisode est relu : s'il a pris fin entretemps, le lecteur qu'on vient d'atteindre reçoit
 * la fin (et le push de fin s'il a reçu l'alerte) — jamais un SOS fantôme chez un lecteur. Un SOS DISCRET ne pousse rien chez la personne. Jamais un message de conversation.
 */
import type { SosAck, SosAckKind, SosEndedEventData, SosEndedReason, SosStartedEventData, SosOwnState, SosPosition, SosSnapshot, SosState, SosTrigger, SosBattery, SosVia } from '@meeshy/shared/types/sos';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { isSosLive, servedSos, sosAckStep, sosEmergencyNumberDue, sosEscalationDue, sosOwnState, sosPositionStep } from '@meeshy/shared/utils/sos';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { settleWithConcurrency } from '../../utils/settle-with-concurrency';
import { batteryCandidatesOf } from '../battery/batteryAccess';
import { answeredBy, claimed, dueOnRequest, dueOnSweep, owedTo, withoutOwed, type OwedAlert } from '../relations/alertResend';
import { sharedReads } from '../relations/sharedReads';
import { sosAudience, type SosDb } from './sosAccess';
import { activeSosEmitters, amongActiveSos, clearSos, readSos, readSosToEnd, storeSos, withSosLock, type SosCache, type StoredSos } from './sosStore';

export type SosPush = {
  /** Le destinataire : un lecteur (`alert`, `ended`) ou la personne en SOS (`ack`, `emergency`). */
  readonly toUserId: string;
  readonly emitterId: string;
  readonly kind: 'alert' | 'ended' | 'ack' | 'emergency';
  /** Le SOS est discret : chez la personne, rien ne sonne ; chez le lecteur, l'interface le dit. */
  readonly discreet: boolean;
  /** Pour `ack` : qui a accusé, et comment. */
  readonly ack?: { readonly userId: string; readonly kind: SosAckKind };
};

export type SosRelayDeps = {
  readonly prisma: SosDb;
  readonly cache: SosCache;
  readonly io: ServerEmitIO | undefined;
  readonly now: () => number;
  /** Un push vers UNE personne ; rend `true` quand un appareil l'a reçu. */
  readonly push: (push: SosPush) => Promise<boolean>;
};

type SosReaderEntry = { readonly userId: string; readonly via: SosVia };

export type SosTriggerOutcome = { readonly kind: 'started' | 'already'; readonly state: SosOwnState; readonly reached: number };
export type SosAckOutcome = 'recorded' | 'unchanged' | 'not-found';

const logger = enhancedLogger.child({ module: 'SosRelay' });
/** Les pushs d'un même envoi partent ensemble, sans dépasser ce nombre en vol. */
const PUSHES_IN_FLIGHT = 20;
const SWEEPS_IN_FLIGHT = 20;

const failureMessage = (error: unknown): string => (error instanceof Error ? error.message : 'unknown');
const succeeded = (outcome: PromiseSettledResult<boolean> | undefined): boolean => outcome?.status === 'fulfilled' && outcome.value;
const iso = (deps: SosRelayDeps): string => new Date(deps.now()).toISOString();
const nowDate = (deps: SosRelayDeps): Date => new Date(deps.now());

const safely = (send: () => void): void => {
  try {
    send();
  } catch {
    /* rien : l'épisode est déjà rangé */
  }
};

const roomOf = (deps: SosRelayDeps, userId: string) => deps.io?.to(ROOMS.user(userId));
const emitStarted = (deps: SosRelayDeps, readerId: string, data: SosStartedEventData): void => safely(() => roomOf(deps, readerId)?.emit(SERVER_EVENTS.SOS_STARTED, data));
const emitUpdated = (deps: SosRelayDeps, readerId: string, data: SosStartedEventData): void => safely(() => roomOf(deps, readerId)?.emit(SERVER_EVENTS.SOS_UPDATED, data));
const emitEnded = (deps: SosRelayDeps, readerId: string, data: SosEndedEventData): void => safely(() => roomOf(deps, readerId)?.emit(SERVER_EVENTS.SOS_ENDED, data));
const emitAckReceived = (deps: SosRelayDeps, emitterId: string, data: SosAck): void => safely(() => roomOf(deps, emitterId)?.emit(SERVER_EVENTS.SOS_ACK_RECEIVED, data));
const emitEmergencyDue = (deps: SosRelayDeps, emitterId: string, at: string): void => safely(() => roomOf(deps, emitterId)?.emit(SERVER_EVENTS.SOS_EMERGENCY_NUMBER_DUE, { at }));
const pushSafely = (deps: SosRelayDeps, push: SosPush): Promise<boolean> => deps.push(push).catch(() => false);

const liveOrNull = (deps: SosRelayDeps, stored: StoredSos | null): StoredSos | null => (stored && isSosLive(stored, iso(deps)) ? stored : null);

const stateFor = (emitterId: string, stored: StoredSos, reader: SosReaderEntry): SosState =>
  servedSos({ userId: emitterId, readerId: reader.userId, via: reader.via, record: stored });

/** La fin : l'événement à tous d'abord, puis, ensemble, le push de fin à ceux qui avaient reçu l'alerte. */
async function sendEnded(deps: SosRelayDeps, emitterId: string, stored: StoredSos, readerIds: readonly string[], reason: SosEndedReason): Promise<void> {
  readerIds.forEach((readerId) => emitEnded(deps, readerId, { userId: emitterId, reason, startedAt: stored.startedAt }));
  const alerted = readerIds.filter((readerId) => stored.deliveredTo.includes(readerId));
  await settleWithConcurrency(alerted, PUSHES_IN_FLIGHT, (readerId) => pushSafely(deps, { toUserId: readerId, emitterId, kind: 'ended', discreet: stored.discreet }));
}

/** Le même épisode est-il toujours en cours ? Lu sans verrou : une lecture Redis est atomique. */
const sameEpisode = async (deps: SosRelayDeps, emitterId: string, startedAt: string): Promise<boolean> =>
  liveOrNull(deps, await readSos(deps.cache, emitterId))?.startedAt === startedAt;

/** L'état servi aux lecteurs, puis relu : si la fin est passée entretemps, ils reçoivent la fin APRÈS cet état. */
async function sendUpdated(deps: SosRelayDeps, emitterId: string, stored: StoredSos, readers: readonly SosReaderEntry[] = stored.servedTo): Promise<void> {
  for (const reader of readers) emitUpdated(deps, reader.userId, { userId: emitterId, state: stateFor(emitterId, stored, reader) });
  if (readers.length === 0 || (await sameEpisode(deps, emitterId, stored.startedAt))) return;
  for (const reader of readers) emitEnded(deps, reader.userId, { userId: emitterId, reason: 'ended', startedAt: stored.startedAt });
}

/** Retire de l'épisode les lecteurs sortis : leur chemin, leur livraison ET leur accusé (sinon il bloquerait l'escalade). */
const withoutReaders = (stored: StoredSos, departed: readonly string[]): StoredSos => {
  if (departed.length === 0) return stored;
  const stays = (readerId: string): boolean => !departed.includes(readerId);
  return {
    ...stored,
    servedTo: stored.servedTo.filter((reader) => stays(reader.userId)),
    deliveredTo: stored.deliveredTo.filter(stays),
    acks: stored.acks.filter((ack) => stays(ack.userId)),
    owed: withoutOwed(stored.owed, departed),
  };
};

/** Sous le verrou : l'audience rejugée ; ceux qui l'ont perdue sortent, les autres gardent leur chemin. */
async function rejudged(deps: SosRelayDeps, emitterId: string, stored: StoredSos): Promise<{ readonly kept: StoredSos; readonly departed: readonly string[] }> {
  const audience = await sosAudience(deps.prisma, { emitterId, escalated: stored.escalatedAt !== null, now: nowDate(deps) });
  const departed = stored.servedTo.filter((reader) => !audience.has(reader.userId)).map((reader) => reader.userId);
  return { kept: withoutReaders(stored, departed), departed };
}

/**
 * Range, sous le verrou, la réponse d'un push d'alerte. Reçue par un appareil : ce lecteur aura le push de fin ; sinon
 * l'alerte lui reste due, et le balayage la relance. Rend `false` quand l'épisode a pris fin pendant l'envoi. Verrou
 * trop disputé : la relecture sans verrou tranche (l'alerte est partie, la personne ne doit pas lire « réessayez »).
 */
async function recordAnswer(deps: SosRelayDeps, emitterId: string, stored: StoredSos, answer: { readonly readerId: string; readonly delivered: boolean }): Promise<boolean> {
  const { readerId, delivered } = answer;
  try {
    return await withSosLock(deps.cache, emitterId, async () => {
      const current = liveOrNull(deps, await readSos(deps.cache, emitterId));
      if (!current || current.startedAt !== stored.startedAt) return false;
      const deliveredTo = delivered ? [...new Set([...current.deliveredTo, readerId])] : current.deliveredTo;
      await storeSos(deps.cache, emitterId, { ...current, deliveredTo, owed: answeredBy(current.owed, readerId, delivered) }, deps.now());
      return true;
    });
  } catch {
    return sameEpisode(deps, emitterId, stored.startedAt);
  }
}

/** Le push d'alerte vers UN lecteur, sa réponse rangée dès qu'elle arrive ; si l'épisode a pris fin pendant l'envoi, la fin le suit aussitôt. */
async function pushAlert(deps: SosRelayDeps, emitterId: string, stored: StoredSos, readerId: string): Promise<boolean> {
  const delivered = await pushSafely(deps, { toUserId: readerId, emitterId, kind: 'alert', discreet: stored.discreet });
  if (!(await recordAnswer(deps, emitterId, stored, { readerId, delivered }))) {
    await sendEnded(deps, emitterId, { ...stored, deliveredTo: delivered ? [readerId] : [] }, [readerId], 'ended');
  }
  return delivered;
}

/** Les pushs d'alerte, ensemble. Rend ceux dont un appareil l'a reçue. */
async function pushAlerts(deps: SosRelayDeps, emitterId: string, stored: StoredSos, readers: readonly SosReaderEntry[]): Promise<readonly string[]> {
  const outcomes = await settleWithConcurrency(readers, PUSHES_IN_FLIGHT, (reader) => pushAlert(deps, emitterId, stored, reader.userId));
  return readers.filter((_, index) => succeeded(outcomes[index])).map((reader) => reader.userId);
}

/** L'alerte vers de nouveaux lecteurs : l'événement à tous d'abord, puis leurs pushs. */
async function alertReaders(deps: SosRelayDeps, emitterId: string, stored: StoredSos, readers: readonly SosReaderEntry[]): Promise<readonly string[]> {
  readers.forEach((reader) => emitStarted(deps, reader.userId, { userId: emitterId, state: stateFor(emitterId, stored, reader) }));
  return pushAlerts(deps, emitterId, stored, readers);
}

/**
 * L'alerte relancée vers ceux à qui elle reste due, déjà rejugés et réservés sous le verrou. Un écran ouvert reçoit
 * l'ÉTAT, jamais une seconde annonce ; un SOS terminé depuis la réservation ne sonne plus chez personne.
 */
async function alertAgain(deps: SosRelayDeps, emitterId: string, stored: StoredSos, due: readonly OwedAlert[]): Promise<readonly string[]> {
  const readers = stored.servedTo.filter((reader) => due.some((entry) => entry.userId === reader.userId));
  if (readers.length === 0 || !(await sameEpisode(deps, emitterId, stored.startedAt))) return [];
  readers.forEach((reader) => emitUpdated(deps, reader.userId, { userId: emitterId, state: stateFor(emitterId, stored, reader) }));
  return pushAlerts(deps, emitterId, stored, readers);
}

/** Un nouvel appui, sous le verrou : l'audience est rejugée, puis le renvoi vers ceux à qui l'alerte reste due est réservé. `null` : rien à renvoyer. */
async function claimResend(deps: SosRelayDeps, emitterId: string, stored: StoredSos): Promise<{ readonly stored: StoredSos; readonly departed: readonly string[]; readonly due: readonly OwedAlert[] } | null> {
  if (dueOnRequest(stored.owed, deps.now()).length === 0) return null;
  const { kept, departed } = await rejudged(deps, emitterId, stored);
  const due = dueOnRequest(kept.owed, deps.now());
  const next = { ...kept, owed: claimed(kept.owed, due, iso(deps)) };
  await storeSos(deps.cache, emitterId, next, deps.now());
  return { stored: next, departed, due };
}

/**
 * L'épisode précédent, échu sans avoir été annoncé, finit avant que le nouveau commence. Pas de push de fin à qui
 * reçoit la nouvelle alerte : les deux partagent la même bannière, et la fin pourrait effacer l'alerte.
 */
const announceLapse = (deps: SosRelayDeps, emitterId: string, lapsed: StoredSos, next: StoredSos): Promise<void> => {
  const alertedAgain = new Set(next.servedTo.map((reader) => reader.userId));
  return sendEnded(deps, emitterId, { ...lapsed, deliveredTo: lapsed.deliveredTo.filter((id) => !alertedAgain.has(id)) }, lapsed.servedTo.map((reader) => reader.userId), 'expired');
};

/** Un appui pendant le SOS : l'alerte repart vers ceux qu'elle n'a pas atteints ; la position et la batterie se rafraîchissent. */
async function pressedAgain(deps: SosRelayDeps, params: { readonly userId: string; readonly trigger: SosTrigger }, before: StoredSos, resend: Awaited<ReturnType<typeof claimResend>>): Promise<SosTriggerOutcome> {
  const { userId, trigger } = params;
  const stored = resend?.stored ?? before;
  const [again] = await Promise.all([
    resend ? alertAgain(deps, userId, stored, resend.due) : [],
    resend ? sendEnded(deps, userId, before, resend.departed, 'withdrawn') : undefined,
    trigger.position ? updateSosPosition(deps, { userId, position: trigger.position, ...(trigger.battery ? { battery: trigger.battery } : {}) }) : undefined,
  ]);
  return { kind: 'already', state: sosOwnState(stored), reached: new Set([...stored.deliveredTo, ...again]).size };
}

/**
 * Le déclenchement. Un SOS déjà en cours ne sonne pas une seconde fois chez ceux qui ont reçu l'alerte ({@link pressedAgain}).
 * Rend l'état propre et le nombre de Sangs atteints (0 : personne n'a pu le recevoir).
 */
export async function triggerSos(deps: SosRelayDeps, params: { readonly userId: string; readonly trigger: SosTrigger }): Promise<SosTriggerOutcome> {
  const { userId, trigger } = params;
  const step = await withSosLock(deps.cache, userId, async () => {
    const raw = await readSos(deps.cache, userId);
    const previous = liveOrNull(deps, raw);
    if (previous) return { kind: 'already' as const, stored: previous, resend: await claimResend(deps, userId, previous) };
    const lapsed = raw;
    const audience = await sosAudience(deps.prisma, { emitterId: userId, escalated: false, now: nowDate(deps) });
    const servedTo = [...audience].map(([readerId, via]) => ({ userId: readerId, via }));
    const base: StoredSos = {
      startedAt: iso(deps),
      discreet: trigger.discreet === true,
      position: null,
      battery: trigger.battery ?? null,
      acks: [],
      escalatedAt: null,
      emergencyNumberAnnouncedAt: null,
      servedTo,
      deliveredTo: [],
      owed: owedTo(servedTo.map((reader) => reader.userId), iso(deps)),
    };
    const stored = trigger.position ? { ...base, ...sosPositionStep(base, trigger.position, iso(deps)).record } : base;
    await storeSos(deps.cache, userId, stored, deps.now());
    return { kind: 'started' as const, stored, lapsed };
  });
  if (step.kind === 'already') return pressedAgain(deps, params, step.stored, step.resend);
  const lapse = step.lapsed ? announceLapse(deps, userId, step.lapsed, step.stored) : undefined;
  const [delivered] = await Promise.all([alertReaders(deps, userId, step.stored, step.stored.servedTo), lapse]);
  return { kind: 'started', state: sosOwnState(step.stored), reached: delivered.length };
}

/** La position en direct (et la batterie) : rangée, puis servie à chaque lecteur rejugé. `false` sans SOS en cours. */
export async function updateSosPosition(deps: SosRelayDeps, params: { readonly userId: string; readonly position: SosPosition; readonly battery?: SosBattery }): Promise<boolean> {
  const step = await withSosLock(deps.cache, params.userId, async () => {
    const stored = liveOrNull(deps, await readSos(deps.cache, params.userId));
    if (!stored) return null;
    const moved = sosPositionStep(stored, params.position, iso(deps));
    const withBattery = params.battery ? { ...moved.record, battery: params.battery } : moved.record;
    const { kept, departed } = await rejudged(deps, params.userId, { ...stored, ...withBattery });
    await storeSos(deps.cache, params.userId, kept, deps.now());
    return { kept, departed, before: stored, changed: moved.changed || params.battery !== undefined || departed.length > 0 };
  });
  if (!step) return false;
  await sendEnded(deps, params.userId, step.before, step.departed, 'withdrawn');
  if (step.changed) await sendUpdated(deps, params.userId, step.kept);
  return true;
}

/**
 * L'accusé d'un lecteur. Il faut qu'un SOS soit en cours, que ce lecteur y soit servi ET que la loi
 * le laisse encore voir ; sinon `not-found`, sans rien révéler.
 */
export async function ackSos(deps: SosRelayDeps, params: { readonly readerId: string; readonly emitterId: string; readonly kind: SosAckKind }): Promise<SosAckOutcome> {
  const step = await withSosLock(deps.cache, params.emitterId, async () => {
    const stored = liveOrNull(deps, await readSos(deps.cache, params.emitterId));
    if (!stored?.servedTo.some((reader) => reader.userId === params.readerId)) return null;
    const { kept, departed } = await rejudged(deps, params.emitterId, stored);
    if (!kept.servedTo.some((reader) => reader.userId === params.readerId)) {
      await storeSos(deps.cache, params.emitterId, kept, deps.now());
      return { kind: 'lost' as const, before: stored, departed };
    }
    const ack = sosAckStep(kept, { userId: params.readerId, kind: params.kind, at: iso(deps) });
    const next = { ...kept, ...ack.record, owed: withoutOwed(kept.owed, [params.readerId]) };
    await storeSos(deps.cache, params.emitterId, next, deps.now());
    return { kind: ack.changed ? ('recorded' as const) : ('unchanged' as const), next, before: stored, departed };
  });
  if (!step) return 'not-found';
  await sendEnded(deps, params.emitterId, step.before, step.departed, 'withdrawn');
  if (step.kind === 'lost') return 'not-found';
  if (step.kind === 'unchanged') return 'unchanged';
  const at = iso(deps);
  emitAckReceived(deps, params.emitterId, { userId: params.readerId, kind: params.kind, at });
  if (!step.next.discreet) await pushSafely(deps, { toUserId: params.emitterId, emitterId: params.emitterId, kind: 'ack', discreet: false, ack: { userId: params.readerId, kind: params.kind } });
  await sendUpdated(deps, params.emitterId, step.next);
  return 'recorded';
}

/** La fin, par la personne : chaque lecteur servi en est prévenu. `false` quand aucun SOS n'était en cours. */
export async function endSos(deps: SosRelayDeps, userId: string): Promise<boolean> {
  const previous = await withSosLock(deps.cache, userId, async () => {
    const stored = await readSosToEnd(deps.cache, userId);
    await clearSos(deps.cache, userId);
    return stored;
  });
  if (!previous) return false;
  const live = liveOrNull(deps, previous) !== null;
  await sendEnded(deps, userId, previous, previous.servedTo.map((reader) => reader.userId), live ? 'ended' : 'expired');
  return live;
}

type SweepStep =
  | { readonly kind: 'expired'; readonly stored: StoredSos }
  | { readonly kind: 'live'; readonly stored: StoredSos; readonly departed: readonly string[]; readonly before: StoredSos; readonly added: readonly SosReaderEntry[]; readonly due: readonly OwedAlert[]; readonly escalated: boolean; readonly emergency: boolean };

/** Une passe sur UN SOS : expiration, lecteurs sortis (et leurs accusés), escalade, numéro d'urgence, alertes à relancer. */
async function sweepOne(deps: SosRelayDeps, emitterId: string): Promise<SweepStep | null> {
  return withSosLock(deps.cache, emitterId, async () => {
    const raw = await readSos(deps.cache, emitterId);
    if (!raw) {
      await clearSos(deps.cache, emitterId);
      return null;
    }
    if (!isSosLive(raw, iso(deps))) {
      await clearSos(deps.cache, emitterId);
      return { kind: 'expired' as const, stored: raw };
    }
    const at = iso(deps);
    const { kept, departed } = await rejudged(deps, emitterId, raw);
    const escalated = sosEscalationDue(kept, at);
    const emergency = sosEmergencyNumberDue(kept, at);
    const due = dueOnSweep(kept.owed, deps.now());
    if (!escalated && !emergency && departed.length === 0 && due.length === 0) return null;
    const marked: StoredSos = { ...kept, ...(escalated ? { escalatedAt: at } : {}), ...(emergency ? { emergencyNumberAnnouncedAt: at } : {}) };
    const audience = escalated ? await sosAudience(deps.prisma, { emitterId, escalated: true, now: nowDate(deps) }) : new Map<string, SosVia>();
    const served = new Set(marked.servedTo.map((reader) => reader.userId));
    const added = [...audience].filter(([readerId]) => !served.has(readerId)).map(([readerId, via]) => ({ userId: readerId, via }));
    const owed = [...claimed(kept.owed, due, at), ...owedTo(added.map((reader) => reader.userId), at)];
    const next: StoredSos = { ...marked, servedTo: [...marked.servedTo, ...added], owed };
    await storeSos(deps.cache, emitterId, next, deps.now());
    return { kind: 'live' as const, stored: next, before: raw, departed, added, due, escalated, emergency };
  });
}

/** Ce qu'une passe envoie pour UN SOS : chaque envoi part sans attendre les autres. Rend `false` quand rien n'a changé. */
async function sweepEmitter(deps: SosRelayDeps, emitterId: string): Promise<boolean> {
  const step = await sweepOne(deps, emitterId);
  if (!step) return false;
  if (step.kind === 'expired') {
    await sendEnded(deps, emitterId, step.stored, step.stored.servedTo.map((reader) => reader.userId), 'expired');
    return true;
  }
  const addedIds = new Set(step.added.map((reader) => reader.userId));
  const kept = step.stored.servedTo.filter((reader) => !addedIds.has(reader.userId));
  await Promise.all([
    sendEnded(deps, emitterId, step.before, step.departed, 'withdrawn'),
    step.escalated || step.departed.length > 0 ? sendUpdated(deps, emitterId, step.stored, kept) : undefined,
    alertReaders(deps, emitterId, step.stored, step.added),
    alertAgain(deps, emitterId, step.stored, step.due),
    step.emergency ? announceEmergencyNumber(deps, emitterId, step.stored) : undefined,
  ]);
  return true;
}

async function announceEmergencyNumber(deps: SosRelayDeps, emitterId: string, stored: StoredSos): Promise<void> {
  emitEmergencyDue(deps, emitterId, iso(deps));
  if (!stored.discreet) await pushSafely(deps, { toUserId: emitterId, emitterId, kind: 'emergency', discreet: false });
}

/**
 * Le balayage : rend le nombre de SOS qui ont changé (expiration, escalade, numéro d'urgence, alerte relancée). Un SOS lent ou en
 * erreur ne retient pas les autres ; il est repris à la passe suivante.
 */
export async function sweepSos(deps: SosRelayDeps): Promise<number> {
  const outcomes = await settleWithConcurrency(await activeSosEmitters(deps.cache), SWEEPS_IN_FLIGHT, (emitterId) => sweepEmitter(deps, emitterId));
  outcomes.forEach((outcome) => {
    if (outcome.status === 'rejected') logger.warn('SOS sweep step failed, retried on the next pass', { error: failureMessage(outcome.reason) });
  });
  return outcomes.filter(succeeded).length;
}

/** L'état propre de la personne en SOS, ou `null`. */
export async function ownSosState(deps: SosRelayDeps, userId: string): Promise<SosOwnState | null> {
  const stored = liveOrNull(deps, await readSos(deps.cache, userId));
  return stored ? sosOwnState(stored) : null;
}

/** Les SOS en cours servis à `readerId`, rejugés par la loi avant toute lecture servie. */
export async function sosSnapshotFor(deps: SosRelayDeps, readerId: string): Promise<SosSnapshot> {
  const reads = sharedReads(deps.prisma);
  const candidates = await amongActiveSos(deps.cache, await batteryCandidatesOf(reads, readerId));
  const states = await Promise.all(candidates.map(async (emitterId): Promise<SosState | null> => {
    const stored = liveOrNull(deps, await readSos(deps.cache, emitterId));
    const reader = stored?.servedTo.find((entry) => entry.userId === readerId);
    if (!stored || !reader) return null;
    const audience = await sosAudience(deps.prisma, { emitterId, escalated: stored.escalatedAt !== null, now: nowDate(deps) });
    return audience.has(readerId) ? stateFor(emitterId, stored, reader) : null;
  }));
  return { items: states.filter((state): state is SosState => state !== null) };
}
