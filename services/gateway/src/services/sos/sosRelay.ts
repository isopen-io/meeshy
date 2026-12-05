/**
 * LE RELAIS DU SOS (#14148, SEC-01) ET DE SON ACCUSÉ (#21115, VIE-02), sur le modèle de la chute
 * détectée (`fallDetection/fallRelay.ts`).
 *
 * 1. `triggerSos` ouvre l'épisode et le pousse TOUT DE SUITE à chaque Sang autorisé (`sos:started`
 *    dans `user:<Sang>` et l'alerte qui sonne comme le Bring). Un second appui ne relance rien.
 * 2. `updateSosPosition` range la position en direct et la sert à chaque lecteur.
 * 3. `ackSos` : « Je l'ai vu » / « J'arrive » — la personne apprend QUI (`sos:ack-received` et un
 *    push), les lecteurs n'en voient que les COMPTES.
 * 4. `sweepSos` (le balayage) : sans aucun accusé après `escalateAfterSec`, les Proches désignés
 *    reçoivent le SOS ; après `emergencyNumberAfterSec`, la personne est invitée à appeler les
 *    secours ; à l'expiration, chacun est prévenu.
 * 5. `endSos` : la fin part à tous ceux qui l'ont reçu. Pendant le délai qui suit l'expiration (le temps que
 *    le balayage l'annonce), une fin ou une relance annonce l'expiration de l'épisode échu : aucun ne finit en silence.
 *
 * Avant CHAQUE envoi, l'audience est rejugée par la loi : un lecteur qui l'a perdue (blocage, lien
 * baissé, compte parti) sort de l'épisode avec `withdrawn`, son accusé avec lui, et rien d'autre ne lui
 * part. Les envois partent HORS verrou ; APRÈS chacun, l'épisode est relu : s'il a pris fin entretemps,
 * ceux qu'on vient d'atteindre reçoivent la fin (et le push de fin s'ils ont reçu l'alerte) — jamais un
 * SOS fantôme chez un lecteur. Un SOS DISCRET ne pousse rien chez la personne. Jamais un message de conversation.
 */
import type { SosAck, SosAckKind, SosEndedEventData, SosEndedReason, SosStartedEventData, SosOwnState, SosPosition, SosSnapshot, SosState, SosTrigger, SosBattery, SosVia } from '@meeshy/shared/types/sos';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { isSosLive, servedSos, sosAckStep, sosEmergencyNumberDue, sosEscalationDue, sosOwnState, sosPositionStep } from '@meeshy/shared/utils/sos';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { batteryCandidatesOf } from '../battery/batteryAccess';
import { sosAudience, type SosDb } from './sosAccess';
import { activeSosEmitters, amongActiveSos, clearSos, readSos, storeSos, withSosLock, type SosCache, type StoredSos } from './sosStore';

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

export type SosTriggerOutcome = { readonly kind: 'started' | 'already'; readonly state: SosOwnState; readonly reached: number };
export type SosAckOutcome = 'recorded' | 'unchanged' | 'not-found';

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

const stateFor = (emitterId: string, stored: StoredSos, reader: { readonly userId: string; readonly via: SosVia }): SosState =>
  servedSos({ userId: emitterId, readerId: reader.userId, via: reader.via, record: stored });

/** La fin chez UN lecteur : l'événement, et le push de fin s'il avait reçu l'alerte. */
async function sendEnded(deps: SosRelayDeps, emitterId: string, stored: StoredSos, readerIds: readonly string[], reason: SosEndedReason): Promise<void> {
  for (const readerId of readerIds) {
    emitEnded(deps, readerId, { userId: emitterId, reason, startedAt: stored.startedAt });
    if (stored.deliveredTo.includes(readerId)) await pushSafely(deps, { toUserId: readerId, emitterId, kind: 'ended', discreet: stored.discreet });
  }
}

/** L'alerte vers les nouveaux lecteurs : l'événement, puis le push ; rend ceux dont un appareil l'a reçue. */
async function sendStarted(deps: SosRelayDeps, emitterId: string, stored: StoredSos, readers: readonly { readonly userId: string; readonly via: SosVia }[]): Promise<readonly string[]> {
  const delivered: string[] = [];
  for (const reader of readers) {
    emitStarted(deps, reader.userId, { userId: emitterId, state: stateFor(emitterId, stored, reader) });
    if (await pushSafely(deps, { toUserId: reader.userId, emitterId, kind: 'alert', discreet: stored.discreet })) delivered.push(reader.userId);
  }
  return delivered;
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

type SosReaderEntry = { readonly userId: string; readonly via: SosVia };

/** Retire de l'épisode les lecteurs sortis : leur chemin, leur livraison ET leur accusé (sinon il bloquerait l'escalade). */
const withoutReaders = (stored: StoredSos, departed: readonly string[]): StoredSos => {
  if (departed.length === 0) return stored;
  const stays = (readerId: string): boolean => !departed.includes(readerId);
  return {
    ...stored,
    servedTo: stored.servedTo.filter((reader) => stays(reader.userId)),
    deliveredTo: stored.deliveredTo.filter(stays),
    acks: stored.acks.filter((ack) => stays(ack.userId)),
  };
};

/** Sous le verrou : l'audience rejugée ; ceux qui l'ont perdue sortent, les autres gardent leur chemin. */
async function rejudged(deps: SosRelayDeps, emitterId: string, stored: StoredSos): Promise<{ readonly kept: StoredSos; readonly departed: readonly string[] }> {
  const audience = await sosAudience(deps.prisma, { emitterId, escalated: stored.escalatedAt !== null, now: nowDate(deps) });
  const departed = stored.servedTo.filter((reader) => !audience.has(reader.userId)).map((reader) => reader.userId);
  return { kept: withoutReaders(stored, departed), departed };
}

/**
 * Inscrit, sous le verrou, les lecteurs atteints par push : eux seuls recevront le push de fin. Rend
 * `false` quand l'épisode a pris fin pendant l'envoi. Verrou trop disputé : la relecture sans verrou tranche
 * (l'alerte est partie, la personne ne doit pas lire « réessayez »).
 */
async function markDelivered(deps: SosRelayDeps, emitterId: string, stored: StoredSos, delivered: readonly string[]): Promise<boolean> {
  if (delivered.length === 0) return sameEpisode(deps, emitterId, stored.startedAt);
  try {
    return await withSosLock(deps.cache, emitterId, async () => {
      const current = liveOrNull(deps, await readSos(deps.cache, emitterId));
      if (!current || current.startedAt !== stored.startedAt) return false;
      await storeSos(deps.cache, emitterId, { ...current, deliveredTo: [...new Set([...current.deliveredTo, ...delivered])] }, deps.now());
      return true;
    });
  } catch {
    return sameEpisode(deps, emitterId, stored.startedAt);
  }
}

/** L'alerte vers de nouveaux lecteurs ; si l'épisode a pris fin pendant la boucle, chacun reçoit aussitôt la fin. */
async function alertReaders(deps: SosRelayDeps, emitterId: string, stored: StoredSos, readers: readonly SosReaderEntry[]): Promise<readonly string[]> {
  const delivered = await sendStarted(deps, emitterId, stored, readers);
  if (await markDelivered(deps, emitterId, stored, delivered)) return delivered;
  await sendEnded(deps, emitterId, { ...stored, deliveredTo: delivered }, readers.map((reader) => reader.userId), 'ended');
  return delivered;
}

/**
 * Le déclenchement. Un SOS déjà en cours ne relance aucune alerte : sa position et sa batterie se
 * rafraîchissent seulement. Rend l'état propre et le nombre de Sangs atteints (0 : personne n'a pu le recevoir).
 */
export async function triggerSos(deps: SosRelayDeps, params: { readonly userId: string; readonly trigger: SosTrigger }): Promise<SosTriggerOutcome> {
  const { userId, trigger } = params;
  const step = await withSosLock(deps.cache, userId, async () => {
    const raw = await readSos(deps.cache, userId);
    const previous = liveOrNull(deps, raw);
    if (previous) return { kind: 'already' as const, stored: previous };
    const lapsed = raw;
    const audience = await sosAudience(deps.prisma, { emitterId: userId, escalated: false, now: nowDate(deps) });
    const base: StoredSos = {
      startedAt: iso(deps),
      discreet: trigger.discreet === true,
      position: null,
      battery: trigger.battery ?? null,
      acks: [],
      escalatedAt: null,
      emergencyNumberAnnouncedAt: null,
      servedTo: [...audience].map(([readerId, via]) => ({ userId: readerId, via })),
      deliveredTo: [],
    };
    const stored = trigger.position ? { ...base, ...sosPositionStep(base, trigger.position, iso(deps)).record } : base;
    await storeSos(deps.cache, userId, stored, deps.now());
    return { kind: 'started' as const, stored, lapsed };
  });
  if (step.kind === 'already') {
    if (trigger.position) await updateSosPosition(deps, { userId, position: trigger.position, ...(trigger.battery ? { battery: trigger.battery } : {}) });
    return { kind: 'already', state: sosOwnState(step.stored), reached: step.stored.deliveredTo.length };
  }
  if (step.lapsed) await sendEnded(deps, userId, step.lapsed, step.lapsed.servedTo.map((reader) => reader.userId), 'expired');
  const delivered = await alertReaders(deps, userId, step.stored, step.stored.servedTo);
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
    const next = { ...kept, ...ack.record };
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
    const stored = await readSos(deps.cache, userId);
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
  | { readonly kind: 'live'; readonly stored: StoredSos; readonly departed: readonly string[]; readonly before: StoredSos; readonly added: readonly { readonly userId: string; readonly via: SosVia }[]; readonly escalated: boolean; readonly emergency: boolean };

/** Une passe sur UN SOS : expiration, lecteurs sortis (et leurs accusés), escalade, numéro d'urgence. */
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
    if (!escalated && !emergency && departed.length === 0) return null;
    const marked: StoredSos = { ...kept, ...(escalated ? { escalatedAt: at } : {}), ...(emergency ? { emergencyNumberAnnouncedAt: at } : {}) };
    const audience = escalated ? await sosAudience(deps.prisma, { emitterId, escalated: true, now: nowDate(deps) }) : new Map<string, SosVia>();
    const served = new Set(marked.servedTo.map((reader) => reader.userId));
    const added = [...audience].filter(([readerId]) => !served.has(readerId)).map(([readerId, via]) => ({ userId: readerId, via }));
    const next: StoredSos = { ...marked, servedTo: [...marked.servedTo, ...added] };
    await storeSos(deps.cache, emitterId, next, deps.now());
    return { kind: 'live' as const, stored: next, before: raw, departed, added, escalated, emergency };
  });
}

/** Le balayage : rend le nombre de SOS qui ont changé (expiration, escalade, numéro d'urgence). */
export async function sweepSos(deps: SosRelayDeps): Promise<number> {
  let changed = 0;
  for (const emitterId of await activeSosEmitters(deps.cache)) {
    const step = await sweepOne(deps, emitterId).catch(() => null);
    if (!step) continue;
    changed += 1;
    if (step.kind === 'expired') {
      await sendEnded(deps, emitterId, step.stored, step.stored.servedTo.map((reader) => reader.userId), 'expired');
      continue;
    }
    await sendEnded(deps, emitterId, step.before, step.departed, 'withdrawn');
    const addedIds = new Set(step.added.map((reader) => reader.userId));
    const kept = step.stored.servedTo.filter((reader) => !addedIds.has(reader.userId));
    if (step.escalated || step.departed.length > 0) await sendUpdated(deps, emitterId, step.stored, kept);
    if (step.added.length > 0) await alertReaders(deps, emitterId, step.stored, step.added);
    if (step.emergency) {
      emitEmergencyDue(deps, emitterId, iso(deps));
      if (!step.stored.discreet) await pushSafely(deps, { toUserId: emitterId, emitterId, kind: 'emergency', discreet: false });
    }
  }
  return changed;
}

/** L'état propre de la personne en SOS, ou `null`. */
export async function ownSosState(deps: SosRelayDeps, userId: string): Promise<SosOwnState | null> {
  const stored = liveOrNull(deps, await readSos(deps.cache, userId));
  return stored ? sosOwnState(stored) : null;
}

/** Les SOS en cours servis à `readerId`, rejugés par la loi avant toute lecture servie. */
export async function sosSnapshotFor(deps: SosRelayDeps, readerId: string): Promise<SosSnapshot> {
  const candidates = await amongActiveSos(deps.cache, await batteryCandidatesOf(deps.prisma, readerId));
  const states = await Promise.all(candidates.map(async (emitterId): Promise<SosState | null> => {
    const stored = liveOrNull(deps, await readSos(deps.cache, emitterId));
    const reader = stored?.servedTo.find((entry) => entry.userId === readerId);
    if (!stored || !reader) return null;
    const audience = await sosAudience(deps.prisma, { emitterId, escalated: stored.escalatedAt !== null, now: nowDate(deps) });
    return audience.has(readerId) ? stateFor(emitterId, stored, reader) : null;
  }));
  return { items: states.filter((state): state is SosState => state !== null) };
}
