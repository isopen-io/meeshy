/**
 * LE RELAIS DE LA BATTERIE (#14147 ; spec § 3 à § 5) — sur le modèle de `nowPlayingRelay.ts`.
 *
 * Le téléphone de l'émetteur envoie un relevé ; le relais fait avancer l'épisode
 * (`batteryEpisodeStep`, partagé), le range scellé (`batteryStore.ts`) et sert chaque lecteur
 * autorisé (`batteryAccess.ts`) dans `user:<lecteur>`, avec SON canal :
 *
 * - `socket` (il est « en conversation » avec l'émetteur) : l'annonce part dans
 *   `battery:changed` / `battery:cleared` — la SyncPill ;
 * - `push` (hors conversation : critique, extinction, retour, recharge — et la charge pour qui
 *   a reçu le critique) : une notification dédiée, l'état suivant en silence par socket ;
 * - `none` : l'état se met à jour en silence.
 *
 * Rien ne part vers un lecteur que la loi refuse — pas même un effacement. JAMAIS un message de
 * conversation : rien n'entre dans `Message`.
 */
import {
  BATTERY_CONFIG,
  BATTERY_ERROR_CODES,
  batteryReportSchema,
  type BatteryAnnouncement,
  type BatteryConfig,
  type BatteryReaderChannel,
  type BatteryReaderState,
  type BatteryReceiveMode,
  type BatteryReportAck,
  type BatterySnapshot,
} from '@meeshy/shared/types/battery';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  batteryEpisodeStep,
  batteryEstimatedMinutes,
  batteryReaderChannel,
  batteryReaderInConversation,
  batteryReaderState,
  type BatteryEpisodeState,
  type BatteryReading,
  type BatteryStepInput,
} from '@meeshy/shared/utils/battery-episode';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { settleWithConcurrency } from '../../utils/settle-with-concurrency';
import { ACCOUNT_STATE_SELECT, isUsableAccount } from '../relations/usableAccount';
import { sharedReads } from '../relations/sharedReads';
import { batteryAccessAmong, batteryCandidatesOf, formerEmittersFor, isServed, sharedFormerEmitters, type BatteryDb, type BatteryReaderAccess, type FormerEmitters } from './batteryAccess';
import {
  clearBatteryRecord,
  forgetCriticalReaders,
  readBatteryRecord,
  readCriticalReaders,
  rememberCriticalReaders,
  storeBatteryRecord,
  watchBatteryEmitter,
  watchedBatteryEmitters,
  withBatteryLock,
  batteryLockHeld,
  BatteryBusyError,
  batteryCacheReachable,
  type BatteryCache,
  type BatteryRecord,
} from './batteryStore';
import { extendBatteryExitReplay, noteBatteryExitToReplay } from './batteryExitReplay';

/** Les trois faits qui disent qu'un lecteur est « en conversation » avec l'émetteur (§ 5). */
export type BatteryReaderContext = {
  readonly roomOpen: boolean;
  readonly lastExchangeAt: string | null;
  readonly awaitingReply: boolean;
};

export type BatteryContextReader = (params: {
  readonly emitterId: string;
  readonly readerIds: readonly string[];
  readonly now: Date;
}) => Promise<ReadonlyMap<string, BatteryReaderContext>>;

export type BatteryPush = { readonly readerId: string; readonly emitterId: string; readonly announcement: BatteryAnnouncement };

/** Rend `true` quand la notification a été créée (une préférence ou un blocage peuvent l'arrêter). */
export type BatteryPusher = (push: BatteryPush) => Promise<boolean>;

/** Un sens émetteur → lecteur dont la notification de batterie n'a plus lieu d'être. */
export type BatteryPushPair = { readonly emitterId: string; readonly readerId: string };

export type BatteryRelayDeps = {
  readonly prisma: BatteryDb;
  readonly cache: BatteryCache;
  readonly io: ServerEmitIO | undefined;
  readonly now: () => number;
  readonly context: BatteryContextReader;
  readonly push: BatteryPusher;
  /** Le téléphone suivi : la session qui relève est-elle l'appareil mobile le plus récemment actif ? */
  readonly isTrackedDevice: (params: { readonly userId: string; readonly sessionId: string | null }) => Promise<boolean>;
  /** Le téléphone suivi a-t-il une socket OUVERTE ? Une connexion vivante est un signe de vie (§ 4). */
  readonly trackedDeviceConnected?: (userId: string) => Promise<boolean>;
  /** Retire chez chaque lecteur les notifications de batterie d'un émetteur qu'il ne voit plus. */
  readonly retractPushes?: (pairs: readonly BatteryPushPair[]) => Promise<void>;
  /**
   * L'accord de batterie des partages de position en cours (#19204) : pour chaque émetteur
   * (minuscules), les lecteurs à qui son partage l'accorde. Absent : seuls les réglages durables valent.
   */
  readonly sharedBatteryGrants?: (emitterIds: readonly string[]) => Promise<ReadonlyMap<string, ReadonlySet<string>>>;
  readonly config?: BatteryConfig;
};

type AccessParams = Omit<Parameters<typeof batteryAccessAmong>[1], 'sharedGrants'>;

/**
 * La loi de la batterie, avec l'accord des partages de position en cours (#19204) lu MAINTENANT
 * pour les émetteurs en jeu. Une lecture ratée de l'accord n'ouvre rien : seuls les réglages durables valent.
 */
/*
 * #21003 — arbitrage : une lecture ratée de l'accord vaut « aucun accord ». Un lecteur que seul un
 * partage servait est alors jugé perdu, reçoit l'effacement et le retrait, et le pas suivant le
 * resert. C'est le côté sûr : une panne ne prolonge aucun accès, et la loi d'un blocage ou d'une
 * baisse, qui ne passe pas par cet accord, tranche quand même.
 */
async function accessAmong(deps: BatteryRelayDeps, params: AccessParams): Promise<ReadonlyMap<string, BatteryReaderAccess>> {
  const emitterIds = params.subjectIs === 'target' ? [params.subjectId] : params.otherIds;
  const sharedGrants = deps.sharedBatteryGrants ? await deps.sharedBatteryGrants(emitterIds).catch(() => new Map<string, ReadonlySet<string>>()) : undefined;
  return batteryAccessAmong(deps.prisma, { ...params, ...(sharedGrants ? { sharedGrants } : {}) });
}

const configOf = (deps: BatteryRelayDeps): BatteryConfig => deps.config ?? BATTERY_CONFIG;

const logger = enhancedLogger.child({ module: 'batteryRelay' });
const failureMessage = (error: unknown): string => (error instanceof Error ? error.message : 'unknown');

const MINUTE_MS = 60_000;

/**
 * L'horloge du téléphone n'est pas celle du serveur : au-delà de cet écart, le relevé est daté
 * à sa RÉCEPTION. Un téléphone en retard ne se fait plus présumer éteint juste après avoir
 * parlé, et un téléphone en avance ne fait plus ignorer ses relevés suivants.
 */
export const BATTERY_CLOCK_TOLERANCE_MS = 2 * MINUTE_MS;

const receivedAt = (measuredAt: string, now: number): string =>
  Math.abs(Date.parse(measuredAt) - now) > BATTERY_CLOCK_TOLERANCE_MS ? new Date(now).toISOString() : measuredAt;

/** Un lecteur injoignable n'arrête pas l'éventail. */
const safely = (send: () => void): void => {
  try {
    send();
  } catch {
    /* rien : l'épisode est déjà rangé */
  }
};

/**
 * Ce que le RÉGLAGE du lecteur fait du canal que le contexte a décidé : `critical` ne laisse
 * interrompre que le critique, `pill` jamais ; un push retenu devient SyncPill (app ouverte).
 */
export const batteryReceiveChannel = (channel: BatteryReaderChannel, receive: BatteryReceiveMode, kind: BatteryAnnouncement['kind']): BatteryReaderChannel => {
  if (channel !== 'push') return channel;
  if (receive === 'all') return 'push';
  if (receive === 'critical' && kind === 'critical') return 'push';
  return 'socket';
};

/** Un épisode NEUF s'ouvre (pas une reprise sous le délai) : la mémoire du critique repart de zéro. */
const opensFreshEpisode = (previous: BatteryEpisodeState | null, next: BatteryEpisodeState, at: string, config: BatteryConfig): boolean => {
  if (next.phase === 'normal' || (previous !== null && previous.phase !== 'normal')) return false;
  if (previous?.closedAt == null) return true;
  return Date.parse(at) - Date.parse(previous.closedAt) >= config.resumeWithinMinutes * MINUTE_MS;
};

/** L'ancre de la pente : le premier relevé en décharge, oubliée au branchement et hors épisode. */
const nextAnchor = (previous: BatteryRecord | null, episode: BatteryEpisodeState, reading: BatteryReading | null): BatteryReading | null => {
  if (episode.phase === 'normal') return null;
  if (reading === null) return previous?.anchor ?? null;
  if (reading.charging) return null;
  const kept = previous?.anchor;
  return kept && !kept.charging ? kept : reading;
};

/** L'état servi de l'émetteur — le même pour tout lecteur autorisé ; `null` hors épisode. */
export const servedBatteryState = (userId: string, record: BatteryRecord | null): BatteryReaderState | null => {
  if (!record) return null;
  const reading = record.episode.lastReading;
  const estimatedMinutes = reading ? batteryEstimatedMinutes(record.anchor, reading) : null;
  return batteryReaderState({ userId, state: record.episode, deviceLabel: record.deviceLabel, estimatedMinutes });
};

const emitChanged = (deps: BatteryRelayDeps, readerId: string, state: BatteryReaderState, announcement?: BatteryAnnouncement): void =>
  safely(() => deps.io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.BATTERY_CHANGED, { userId: state.userId, state, ...(announcement ? { announcement } : {}) }));

const emitCleared = (deps: BatteryRelayDeps, readerId: string, emitterId: string, announcement?: BatteryAnnouncement): void =>
  safely(() => deps.io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.BATTERY_CLEARED, { userId: emitterId, ...(announcement ? { announcement } : {}) }));

type Audience = { readonly candidates: readonly string[]; readonly served: ReadonlyMap<string, BatteryReaderAccess> };

/** Les candidats de l'émetteur et, parmi eux, ceux que la loi sert : UNE lecture des candidats. */
async function audienceWithCandidatesOf(deps: BatteryRelayDeps, emitterId: string): Promise<Audience> {
  const candidates = await batteryCandidatesOf(deps.prisma, emitterId);
  if (candidates.length === 0) return { candidates, served: new Map() };
  const access = await accessAmong(deps, { subjectId: emitterId, otherIds: candidates, subjectIs: 'target', now: new Date(deps.now()) });
  return { candidates, served: new Map([...access].filter(([, a]) => isServed(a))) };
}

const audienceOf = async (deps: BatteryRelayDeps, emitterId: string): Promise<ReadonlyMap<string, BatteryReaderAccess>> =>
  (await audienceWithCandidatesOf(deps, emitterId)).served;

type Step = {
  readonly emitterId: string;
  readonly previous: BatteryEpisodeState | null;
  readonly record: BatteryRecord;
  readonly announcements: readonly BatteryAnnouncement[];
  /** L'audience à servir, lue sous le verrou ; `null` quand ce pas ne sert personne. */
  readonly audience: ReadonlyMap<string, BatteryReaderAccess> | null;
  /** Qui voyait l'état et ne le voit plus (perte d'accès par n'importe quel chemin). */
  readonly departed: readonly string[];
  /** Qui avait reçu le push critique de l'épisode, lu avant qu'une clôture l'oublie. */
  readonly critical: ReadonlySet<string>;
};

/** UN lecteur : ses annonces routées, puis l'état (ou l'effacement) et ses pushs. Rend `true` s'il a reçu le push critique. */
async function serveReader(deps: BatteryRelayDeps, step: Step, readerId: string, access: BatteryReaderAccess, context: BatteryReaderContext | undefined): Promise<boolean> {
  const config = configOf(deps);
  const receivedCritical = step.critical.has(readerId);
  const inConversation = batteryReaderInConversation({
    now: new Date(deps.now()).toISOString(),
    roomOpen: context?.roomOpen ?? false,
    lastExchangeAt: context?.lastExchangeAt ?? null,
    awaitingReply: context?.awaitingReply ?? false,
  }, config);
  const routed = step.announcements.map((announcement) => ({
    announcement,
    channel: batteryReceiveChannel(batteryReaderChannel(announcement.kind, inConversation, receivedCritical), access.receive, announcement.kind),
  }));
  const pill = routed.filter((r) => r.channel === 'socket').map((r) => r.announcement);
  const state = servedBatteryState(step.emitterId, step.record);
  if (state) {
    if (pill.length === 0) emitChanged(deps, readerId, state);
    else pill.forEach((announcement) => emitChanged(deps, readerId, state, announcement));
  } else if (step.previous !== null && step.previous.phase !== 'normal') {
    if (pill.length === 0) emitCleared(deps, readerId, step.emitterId);
    else pill.forEach((announcement) => emitCleared(deps, readerId, step.emitterId, announcement));
  }
  let pushedCritical = false;
  for (const { announcement } of routed.filter((r) => r.channel === 'push')) {
    const pushed = await deps.push({ readerId, emitterId: step.emitterId, announcement }).catch(() => false);
    pushedCritical = pushedCritical || (pushed && announcement.kind === 'critical');
  }
  return pushedCritical;
}

/**
 * Les notifications de batterie de qui a perdu l'accès se retirent ; un échec n'arrête rien.
 * #21003 — arbitrage : le retrait n'a pas de borne de date. Un pas jugé AVANT la perte peut pousser
 * APRÈS elle, et la date de création d'une ligne ne dit pas quand son audience a été jugée : borner
 * laisserait ce push chez qui ne voit plus. Le prix est d'emporter, dans une course rare, la
 * notification d'un pas qui vient de rétablir l'accès — l'état reste servi par le socket.
 */
async function retract(deps: BatteryRelayDeps, pairs: readonly BatteryPushPair[]): Promise<void> {
  if (pairs.length === 0 || !deps.retractPushes) return;
  await deps.retractPushes(pairs).catch(() => undefined);
}

/**
 * APRÈS l'écriture de l'état : les annonces partent seulement sur un état rangé, et seulement
 * d'une collecte encore ouverte (#20879). L'éventail part hors verrou ; une sortie de compte peut
 * donc s'écrire, et sa réconciliation effacer, entre l'audience et l'émission. D'où deux
 * jugements : juste avant de servir (fermée ou illisible, rien ne part) et après les pushs
 * (fermée entre-temps, {@link settleClosedAfterServing} efface derrière eux). Une sortie écrite
 * après le second jugement est réconciliée après lui : elle lit le registre que ce pas a rangé.
 */
async function fanOut(deps: BatteryRelayDeps, step: Step): Promise<void> {
  step.departed.forEach((readerId) => emitCleared(deps, readerId, step.emitterId));
  await retract(deps, step.departed.map((readerId) => ({ emitterId: step.emitterId, readerId })));
  const audience = step.audience;
  if (audience === null || audience.size === 0) return;
  const readerIds = [...audience.keys()];
  const contexts = step.announcements.length > 0
    ? await deps.context({ emitterId: step.emitterId, readerIds, now: new Date(deps.now()) })
    : new Map<string, BatteryReaderContext>();
  // Illisible : le jugement sous verrou était `open`, et le second jugement compense une fermeture.
  if ((await collectionVerdict(deps, step.emitterId)) === 'closed') return;
  const verdicts = await Promise.all(
    readerIds.map(async (readerId) => [readerId, await serveReader(deps, step, readerId, audience.get(readerId)!, contexts.get(readerId))] as const),
  );
  if (step.record.episode.phase !== 'normal') {
    await rememberCriticalReaders(deps.cache, step.emitterId, verdicts.filter(([, pushed]) => pushed).map(([id]) => id));
  }
  const settled = await settledVerdict(deps, step.emitterId);
  if (settled === 'closed') await settleClosedAfterServing(deps, step.emitterId, readerIds);
  else if (settled === 'unknown') await keepServedUnderWatch(deps, step.emitterId, readerIds);
  else if (step.record.episode.phase !== 'normal') await settleDepartedDuringServing(deps, step.emitterId, readerIds);
}

/**
 * L'audience est figée sous le verrou, l'éventail part après (#20912, audit) : un lecteur qui perd
 * l'accès entre les deux (sortie de son compte, blocage, retrait du partage) sort du registre sous le
 * verrou, puis recevait quand même l'état et le push. Après avoir servi, le registre se relit sous le
 * verrou : chaque lecteur servi par ce pas qui n'y figure plus reçoit l'effacement et perd la
 * notification. Un verrou pris n'empêche pas cette relecture.
 */
async function settleDepartedDuringServing(deps: BatteryRelayDeps, emitterId: string, served: readonly string[]): Promise<void> {
  const departed = async () => {
    const record = await readBatteryRecord(deps.cache, emitterId);
    return served.filter((readerId) => !(record?.servedTo ?? []).includes(readerId));
  };
  const late = await withBatteryLock(deps.cache, emitterId, departed)
    .catch((error: unknown) => (error instanceof BatteryBusyError ? departed() : Promise.reject(error)))
    .catch(() => [] as readonly string[]);
  late.forEach((readerId) => emitCleared(deps, readerId, emitterId));
  await retract(deps, late.map((readerId) => ({ emitterId, readerId })));
}

/**
 * Le second jugement n'a rien conclu, deux fois (#20912) : une sortie a pu tomber pendant les pushs
 * sans qu'on le sache. Chaque lecteur que ce pas a servi ET que la loi sert encore (#20944) revient
 * au registre, et l'émetteur reste surveillé : le balayage suivant rejoue la collecte, et une
 * collecte fermée efface et retire chez eux ({@link closeCollectedEpisode}). Un lecteur servi que la
 * loi ne sert plus (sortie, blocage, retrait du partage pendant les pushs) reçoit l'effacement et
 * le retrait tout de suite. Plus d'épisode EN COURS (clos par ce pas) et une loi lue : il n'y a plus
 * rien à leur montrer ni à surveiller, rien ne revient au registre. Une loi illisible elle aussi,
 * quelle que soit la phase, remet chaque lecteur servi au registre sous surveillance : le balayage
 * tranche. La loi se lit SOUS le verrou (#21019) : une sortie écrite entre une lecture faite avant
 * lui et sa prise serait réconciliée (le lecteur effacé et retiré du registre), puis le rattrapage
 * remettrait le compte parti au registre. Sous le verrou, la réconciliation de la sortie passe avant
 * ou après la lecture, jamais entre la lecture et l'écriture.
 */
async function keepServedUnderWatch(deps: BatteryRelayDeps, emitterId: string, served: readonly string[]): Promise<void> {
  const orphans = await withBatteryLock(deps.cache, emitterId, async () => {
    const audience = await audienceOf(deps, emitterId).catch(() => null);
    const kept = audience === null ? served : served.filter((readerId) => audience.has(readerId));
    const lost = served.filter((readerId) => !kept.includes(readerId));
    const record = await readBatteryRecord(deps.cache, emitterId);
    if (!record) return served;
    if (audience !== null && record.episode.phase === 'normal') return lost;
    await storeBatteryRecord(deps.cache, emitterId, { ...record, servedTo: [...new Set([...record.servedTo.filter((id) => !lost.includes(id)), ...kept])] }, deps.now());
    await watchBatteryEmitter(deps.cache, emitterId, true);
    return lost;
  }).catch(async () => {
    // Le verrou est pris (la réconciliation concurrente, justement) : la surveillance se pose sans
    // lui, et le balayage rejuge la collecte.
    await watchBatteryEmitter(deps.cache, emitterId, true).catch(() => undefined);
    return [] as readonly string[];
  });
  orphans.forEach((readerId) => emitCleared(deps, readerId, emitterId));
  await retract(deps, orphans.map((readerId) => ({ emitterId, readerId })));
}

/** Après avoir servi, une lecture illisible se retente une fois avant de ne rien conclure. */
const settledVerdict = async (deps: BatteryRelayDeps, emitterId: string): Promise<'open' | 'closed' | 'unknown'> => {
  const first = await collectionVerdict(deps, emitterId);
  return first === 'unknown' ? collectionVerdict(deps, emitterId) : first;
};

/**
 * La collecte s'est fermée pendant que ce pas servait : l'épisode s'efface sous le verrou, et chaque
 * lecteur que ce pas a servi reçoit l'effacement et perd la notification, même si la réconciliation
 * de la sortie l'a déjà retiré du registre (elle a pu le faire avant le push). Un verrou pris ne
 * retient pas l'effacement : la loi ne sert plus ce compte.
 */
async function settleClosedAfterServing(deps: BatteryRelayDeps, emitterId: string, served: readonly string[]): Promise<void> {
  const erased = await withBatteryLock(deps.cache, emitterId, () => closeCollectedEpisode(deps, emitterId)).catch(() => [] as readonly string[]);
  const late = served.filter((readerId) => !erased.includes(readerId));
  late.forEach((readerId) => emitCleared(deps, readerId, emitterId));
  await retract(deps, late.map((readerId) => ({ emitterId, readerId })));
}

/**
 * Une collecte fermée n'a rien à garder (#20852) : l'épisode encore rangé (une désactivation qui
 * ne l'oublie pas, un oubli de coupure globale qui a échoué) s'efface, pour qu'une réactivation
 * ou une reprise ne resserve pas un état mesuré avant ; qui le voyait encore reçoit l'effacement
 * et perd la notification. Sous le verrou de l'émetteur. Rend les lecteurs ainsi effacés.
 */
async function closeCollectedEpisode(deps: BatteryRelayDeps, emitterId: string): Promise<readonly string[]> {
  const stored = await readBatteryRecord(deps.cache, emitterId);
  await watchBatteryEmitter(deps.cache, emitterId, false);
  await forgetCriticalReaders(deps.cache, emitterId);
  if (!stored) return [];
  await clearBatteryRecord(deps.cache, emitterId);
  stored.servedTo.forEach((readerId) => emitCleared(deps, readerId, emitterId));
  await retract(deps, stored.servedTo.map((readerId) => ({ emitterId, readerId })));
  return stored.servedTo;
}

/**
 * Le pas lui-même, SOUS le verrou de l'émetteur : jugement de la collecte, lecture, calcul,
 * audience, écriture. Une collecte fermée (#20833) ne fait avancer AUCUNE entrée — relevé, signe
 * de vie ni balayage (#20852) : l'épisode rangé s'efface ({@link closeCollectedEpisode}) et le
 * balayage cesse de surveiller l'émetteur. Jugée sous le verrou, elle ne se
 * fait plus doubler par l'oubli de la sortie, qui prend le même verrou. Rend `null` alors.
 */
async function advanceLocked(deps: BatteryRelayDeps, emitterId: string, input: BatteryStepInput, deviceLabel?: string): Promise<Step | null> {
  if (await collectionClosed(deps, emitterId)) {
    await closeCollectedEpisode(deps, emitterId);
    return null;
  }
  const config = configOf(deps);
  const stored = await readBatteryRecord(deps.cache, emitterId);
  const previous = stored?.episode ?? null;
  const { state, announcements } = batteryEpisodeStep(previous, input, config);
  // Un balayage qui n'annonce rien ne change rien : il ne réécrit pas l'état, et n'en prolonge donc pas la vie.
  if (input.kind === 'tick' && stored !== null && announcements.length === 0) {
    return { emitterId, previous, record: stored, announcements, audience: null, departed: [], critical: new Set<string>() };
  }
  const reading = input.kind === 'reading' && state.lastReading?.measuredAt === input.measuredAt ? state.lastReading : null;
  const wasServed = previous !== null && previous.phase !== 'normal';
  const serves = (reading !== null || announcements.length > 0) && (state.phase !== 'normal' || wasServed);
  const audience = serves ? await audienceOf(deps, emitterId) : null;
  const shown = state.phase !== 'normal' && state.lastReading !== null;
  const servedBefore = stored?.servedTo ?? [];
  const record: BatteryRecord = {
    episode: state,
    anchor: nextAnchor(stored, state, reading),
    deviceLabel: deviceLabel ?? stored?.deviceLabel ?? null,
    servedTo: audience === null ? servedBefore : shown ? [...audience.keys()] : [],
  };
  const at = input.kind === 'tick' ? input.now : input.kind === 'alive' ? input.at : input.measuredAt;
  if (opensFreshEpisode(previous, state, at, config)) await forgetCriticalReaders(deps.cache, emitterId);
  const critical = serves ? await readCriticalReaders(deps.cache, emitterId) : new Set<string>();
  await storeBatteryRecord(deps.cache, emitterId, record, deps.now());
  await watchBatteryEmitter(deps.cache, emitterId, state.phase !== 'normal');
  if (state.phase === 'normal' && wasServed) await forgetCriticalReaders(deps.cache, emitterId);
  const departed = audience === null ? [] : servedBefore.filter((id) => !audience.has(id));
  return { emitterId, previous, record, announcements, audience, departed, critical };
}

/**
 * Fait avancer l'épisode d'UN pas sous le verrou de l'émetteur (un relevé, un signe de vie et un
 * balayage qui se croisent ne s'écrasent jamais), puis sert les lecteurs. LÈVE si l'état ne se
 * range pas ou si le verrou reste pris.
 */
async function advance(deps: BatteryRelayDeps, emitterId: string, input: BatteryStepInput, deviceLabel?: string): Promise<Step | null> {
  const step = await withBatteryLock(deps.cache, emitterId, () => advanceLocked(deps, emitterId, input, deviceLabel));
  if (step) await fanOut(deps, step);
  return step;
}

const failed = (code: (typeof BATTERY_ERROR_CODES)[keyof typeof BATTERY_ERROR_CODES], error: string) => ({ success: false, error, code }) as const;

/**
 * La COLLECTE est fermée quand l'émetteur ne partage plus (coupure globale) ou que son compte est
 * inutilisable (#20833) : rien n'est rangé de ce qu'aucun lecteur ne pourrait recevoir.
 */
async function collectionClosed(deps: BatteryRelayDeps, emitterId: string): Promise<boolean> {
  const row = await deps.prisma.user.findUnique({ where: { id: emitterId }, select: { batterySharingDisabledAt: true, ...ACCOUNT_STATE_SELECT } });
  return !isUsableAccount(row) || Boolean(row.batterySharingDisabledAt);
}

/**
 * La même question, hors verrou, à trois réponses : `unknown` (la lecture a levé) ne sert rien, mais
 * n'efface rien non plus — une panne de lecture ne prouve aucune sortie.
 */
const collectionVerdict = (deps: BatteryRelayDeps, emitterId: string): Promise<'open' | 'closed' | 'unknown'> =>
  collectionClosed(deps, emitterId).then((closed) => (closed ? 'closed' : 'open'), () => 'unknown' as const);

/** `battery:report` et `POST /me/device/battery` : la MÊME charge, la MÊME porte. */
export async function reportBattery(
  deps: BatteryRelayDeps,
  params: { readonly emitterId: string; readonly sessionId: string | null; readonly payload: unknown },
): Promise<BatteryReportAck> {
  const parsed = batteryReportSchema.safeParse(params.payload);
  if (!parsed.success) return failed(BATTERY_ERROR_CODES.INVALID, 'Relevé illisible');
  if (!(await deps.isTrackedDevice({ userId: params.emitterId, sessionId: params.sessionId }))) return { success: true, data: { tracked: false } };
  const { deviceLabel, ...reading } = parsed.data;
  try {
    const step = await advance(deps, params.emitterId, { kind: 'reading', ...reading, measuredAt: receivedAt(reading.measuredAt, deps.now()) }, deviceLabel);
    return { success: true, data: { tracked: step !== null } };
  } catch {
    return failed(BATTERY_ERROR_CODES.UNAVAILABLE, 'Batterie momentanément indisponible');
  }
}

/** Une connexion est un signe de vie : l'extinction ne se présume plus depuis le dernier relevé. */
export async function markBatteryAlive(deps: BatteryRelayDeps, userId: string): Promise<void> {
  if (!(await readBatteryRecord(deps.cache, userId))) return;
  await advance(deps, userId, { kind: 'alive', at: new Date(deps.now()).toISOString() });
}

/** Combien d'émetteurs un balayage fait avancer à la fois. */
const SWEEPS_IN_FLIGHT = 20;

/** Un pas du balayage pour UN émetteur ; `true` s'il a annoncé quelque chose. */
async function tickEmitter(deps: BatteryRelayDeps, emitterId: string, now: string): Promise<boolean> {
  const record = await readBatteryRecord(deps.cache, emitterId);
  if (!record) {
    await watchBatteryEmitter(deps.cache, emitterId, false);
    return false;
  }
  if (record.episode.phase === 'critical' && (await deps.trackedDeviceConnected?.(emitterId))) {
    await advance(deps, emitterId, { kind: 'alive', at: now });
    return false;
  }
  const step = await advance(deps, emitterId, { kind: 'tick', now });
  return step !== null && step.announcements.length > 0;
}

/**
 * Le BALAYAGE d'extinction : chaque épisode en cours reçoit un `tick`. Idempotent — un émetteur
 * déjà présumé éteint ne ré-annonce rien, un émetteur sans épisode cesse d'être surveillé. Un
 * téléphone critique dont la socket est OUVERTE n'est pas éteint : sa connexion est un signe de vie.
 * L'échec d'un émetteur se dit au journal, et ne retient pas les autres.
 */
export async function sweepBatteryOff(deps: BatteryRelayDeps): Promise<number> {
  const now = new Date(deps.now()).toISOString();
  const outcomes = await settleWithConcurrency(await watchedBatteryEmitters(deps.cache), SWEEPS_IN_FLIGHT, (emitterId) => tickEmitter(deps, emitterId, now));
  outcomes.forEach((outcome) => {
    if (outcome.status === 'rejected') logger.warn('battery sweep step failed, retried on the next pass', { error: failureMessage(outcome.reason) });
  });
  return outcomes.filter((outcome) => outcome.status === 'fulfilled' && outcome.value).length;
}

/** Ce que `readerId` voit, à la connexion : les épisodes en cours de ceux qui le lui partagent. */
export async function batterySnapshotFor(deps: BatteryRelayDeps, readerId: string): Promise<BatterySnapshot> {
  const reads = sharedReads(deps.prisma);
  const candidates = await batteryCandidatesOf(reads, readerId);
  const states = (await Promise.all(candidates.map(async (id) => servedBatteryState(id, await readBatteryRecord(deps.cache, id)))))
    .filter((state): state is BatteryReaderState => state !== null);
  if (states.length === 0) return { items: [] };
  const access = await accessAmong(deps, { subjectId: readerId, otherIds: states.map((s) => s.userId), subjectIs: 'viewer', now: new Date(deps.now()) });
  return { items: states.filter((state) => isServed(access.get(state.userId))) };
}

/** L'état de `emitterId` tel que `readerId` le voit — `null` hors épisode ou si la loi refuse. */
export async function batteryStateFor(deps: BatteryRelayDeps, params: { readonly readerId: string; readonly emitterId: string }): Promise<BatteryReaderState | null> {
  const state = servedBatteryState(params.emitterId, await readBatteryRecord(deps.cache, params.emitterId));
  if (!state) return null;
  const access = await accessAmong(deps, { subjectId: params.emitterId, otherIds: [params.readerId], subjectIs: 'target', now: new Date(deps.now()) });
  return isServed(access.get(params.readerId)) ? state : null;
}

/**
 * La batterie de `emitterId` telle que `readerId` la reçoit DÉJÀ — pour l'alerte d'inactivité
 * (#18738). C'est la règle de `batteryStateFor`, et elle seule : hors épisode (batterie normale),
 * aucun niveau n'est servi, alerte comprise.
 */
export async function batteryLastReadingFor(deps: BatteryRelayDeps, params: { readonly readerId: string; readonly emitterId: string }): Promise<{ readonly level: number; readonly measuredAt: string } | null> {
  const state = await batteryStateFor(deps, params);
  return state ? { level: state.level, measuredAt: state.measuredAt } : null;
}

/** Ce que chaque sens d'une paire voit MAINTENANT (`émetteur>lecteur`), pour les seuls épisodes en cours. */
export type BatteryPairAccess = ReadonlyMap<string, boolean>;

const directions = (userA: string, userB: string) => [[userA, userB], [userB, userA]] as const;
export const batteryDirectionKey = (emitterId: string, readerId: string): string => `${emitterId}>${readerId}`;

async function seesNow(deps: BatteryRelayDeps, emitterId: string, readerId: string): Promise<boolean> {
  const access = await accessAmong(deps, { subjectId: emitterId, otherIds: [readerId], subjectIs: 'target', now: new Date(deps.now()) });
  return isServed(access.get(readerId));
}

/** À capturer AVANT une baisse, un blocage ou un retrait : l'effacement ne part que vers qui VOYAIT. */
export async function captureBatteryAccess(deps: BatteryRelayDeps, pair: { readonly userA: string; readonly userB: string }): Promise<BatteryPairAccess> {
  const seen = new Map<string, boolean>();
  for (const [emitterId, readerId] of directions(pair.userA, pair.userB)) {
    if (!servedBatteryState(emitterId, await readBatteryRecord(deps.cache, emitterId))) continue;
    seen.set(batteryDirectionKey(emitterId, readerId), await seesNow(deps, emitterId, readerId));
  }
  return seen;
}

/**
 * Rejoue la projection d'une paire dans les DEUX sens après un changement de lien, de
 * consentement, de réglage de réception ou de blocage. `changed` part vers qui gagne l'accès ;
 * `cleared` vers qui voyait AVANT (`before`, ou le registre des lecteurs servis) et ne voit plus.
 * Qui perd l'accès perd aussi les notifications de batterie de l'autre, épisode en cours ou non.
 */
export async function refreshBatteryBetween(
  deps: BatteryRelayDeps,
  params: { readonly userA: string; readonly userB: string; readonly before?: BatteryPairAccess },
): Promise<void> {
  // #21003 — les deux sens prennent deux verrous distincts et n'écrivent pas le même registre : ils
  // se rafraîchissent ensemble, et la route n'attend qu'une fois. Un sens qui lève n'arrête pas
  // l'autre ; la première erreur remonte après eux.
  const outcomes = await Promise.allSettled(
    directions(params.userA, params.userB).map(([emitterId, readerId]) => refreshOneDirection(deps, { emitterId, readerId, before: params.before })),
  );
  const failed = outcomes.find((outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected');
  if (failed) throw failed.reason;
}

const refreshOneDirection = (deps: BatteryRelayDeps, direction: Direction): Promise<void> =>
  underEmitterLock(
    deps,
    direction.emitterId,
    () => refreshDirection(deps, direction, { locked: true }),
    () => refreshDirection(deps, direction, { locked: false }),
  ).then(() => undefined);

/**
 * Le partage de position qui accorde ou retire sa batterie (#19204) rejoue la batterie entre
 * l'émetteur et chaque lecteur touché. #21003 — le sens émetteur → lecteurs se juge en UNE lecture
 * de la loi et sous UNE prise du verrou de l'émetteur, quel que soit le nombre de lecteurs : N prises
 * concurrentes du même verrou faisaient tomber les dernières en repli, et perdre leurs gains. Les sens
 * inverses (lecteur → émetteur) prennent chacun le verrou de leur lecteur et partent ensemble. Un
 * échec est signalé et n'arrête pas les autres.
 */
export async function refreshBatteryReaders(
  deps: BatteryRelayDeps,
  params: { readonly emitterId: string; readonly readerIds: readonly string[]; readonly report: (error: unknown) => void },
): Promise<void> {
  const readerIds = [...new Set(params.readerIds)].filter((id) => id !== params.emitterId);
  if (readerIds.length === 0) return;
  const batch = { emitterId: params.emitterId, readerIds };
  await Promise.all([
    underEmitterLock(
      deps,
      params.emitterId,
      () => refreshReaders(deps, batch, { locked: true }),
      () => refreshReaders(deps, batch, { locked: false }),
    ).catch((error: unknown) => params.report(error)),
    ...readerIds.map((readerId) => refreshOneDirection(deps, { emitterId: readerId, readerId: params.emitterId }).catch((error: unknown) => params.report(error))),
  ]);
}

/** Le sens émetteur → lecteurs nommés, en une lecture de la loi : la forme de {@link refreshAudience} bornée à ces lecteurs. */
async function refreshReaders(deps: BatteryRelayDeps, params: { readonly emitterId: string; readonly readerIds: readonly string[] }, mode: { readonly locked: boolean }): Promise<RefreshOutcome> {
  const access = await accessAmong(deps, { subjectId: params.emitterId, otherIds: params.readerIds, subjectIs: 'target', now: new Date(deps.now()) });
  const after = new Set(params.readerIds.filter((id) => isServed(access.get(id))));
  const retracted = params.readerIds.filter((id) => !after.has(id)).map((readerId) => ({ emitterId: params.emitterId, readerId }));
  const record = await readBatteryRecord(deps.cache, params.emitterId);
  const state = servedBatteryState(params.emitterId, record);
  if (!state || !record) return { retract: retracted, needsLock: false };
  const lost = params.readerIds.filter((id) => !after.has(id) && record.servedTo.includes(id));
  lost.forEach((id) => emitCleared(deps, id, params.emitterId));
  const gained = [...after].filter((id) => !record.servedTo.includes(id));
  if (!mode.locked) return { retract: retracted, needsLock: gained.length > 0 || lost.length > 0 };
  gained.forEach((id) => emitChanged(deps, id, state));
  await storeBatteryRecord(deps.cache, params.emitterId, { ...record, servedTo: [...record.servedTo.filter((id) => !lost.includes(id)), ...gained] }, deps.now());
  return { retract: retracted, needsLock: false };
}

/**
 * Ce qu'un rafraîchissement laisse derrière lui : les retraits à faire HORS du verrou, et si le repli
 * sans verrou a laissé le registre faux (un gain refusé, une perte émise sans réécrire le registre).
 */
type RefreshOutcome = { readonly retract: readonly BatteryPushPair[]; readonly needsLock: boolean };

const NOTHING_LEFT: RefreshOutcome = { retract: [], needsLock: false };

/**
 * #20912 — un rafraîchissement juge, émet et retouche le registre sous le verrou de l'émetteur : la
 * réconciliation d'une sortie, qui prend le même verrou, passe avant (le jugement voit la sortie) ou
 * après (elle lit le gain rangé et l'efface). Un verrou resté pris ne retient aucune perte d'accès —
 * l'effacement et le retrait partent sans réécrire le registre — mais ne sert aucun gain.
 *
 * #20944 — le repli qui a refusé un gain OU émis une perte sans réécrire le registre se rejoue UNE
 * fois sous le verrou (chaque prise attend au plus une seconde) : en phase `off`, aucun relevé ne
 * viendrait servir le gain, et un pas concurrent qui tenait le verrou a pu ranger, puis servir, le
 * lecteur qui venait de perdre l'accès — le rejeu le sort du registre, et l'éventail de ce pas
 * compense derrière lui ({@link settleDepartedDuringServing}). Au-delà, le pas suivant tranche.
 * Les retraits partent après le verrou : une suppression en base n'a pas à retenir un relevé.
 */
async function underEmitterLock(
  deps: BatteryRelayDeps,
  emitterId: string,
  locked: () => Promise<RefreshOutcome>,
  unlocked: () => Promise<RefreshOutcome>,
): Promise<boolean> {
  const attempt = () => withBatteryLock(deps.cache, emitterId, locked).then((outcome) => ({ outcome, busy: false }), (error: unknown) => {
    if (error instanceof BatteryBusyError) return { outcome: NOTHING_LEFT, busy: true };
    throw error;
  });
  const first = await attempt();
  if (!first.busy) {
    await retract(deps, first.outcome.retract);
    return true;
  }
  const fallback = await unlocked();
  await retract(deps, fallback.retract);
  if (!fallback.needsLock) return true;
  const replay = await attempt();
  await retract(deps, replay.outcome.retract);
  // #21097 — encore pris (un processus mort le garde jusqu'à BATTERY_LOCK_SECONDS) : le registre reste faux.
  return !replay.busy;
}

type Direction = { readonly emitterId: string; readonly readerId: string; readonly before?: BatteryPairAccess };

async function refreshDirection(deps: BatteryRelayDeps, { emitterId, readerId, before: captured }: Direction, mode: { readonly locked: boolean }): Promise<RefreshOutcome> {
  const after = await seesNow(deps, emitterId, readerId);
  const retracted = after ? [] : [{ emitterId, readerId }];
  const record = await readBatteryRecord(deps.cache, emitterId);
  const state = servedBatteryState(emitterId, record);
  if (!state || !record) return { retract: retracted, needsLock: false };
  const before = (captured?.get(batteryDirectionKey(emitterId, readerId)) ?? false) || record.servedTo.includes(readerId);
  if (after && !before) {
    if (!mode.locked) return { retract: retracted, needsLock: true };
    emitChanged(deps, readerId, state);
    await storeBatteryRecord(deps.cache, emitterId, { ...record, servedTo: [...record.servedTo, readerId] }, deps.now());
  } else if (!after && before) {
    emitCleared(deps, readerId, emitterId);
    if (!mode.locked) return { retract: retracted, needsLock: record.servedTo.includes(readerId) };
    await storeBatteryRecord(deps.cache, emitterId, { ...record, servedTo: record.servedTo.filter((id) => id !== readerId) }, deps.now());
  }
  return { retract: retracted, needsLock: false };
}

/** Les lecteurs qui voient l'épisode de `emitterId` MAINTENANT — à capturer avant une coupure globale. */
export async function captureBatteryAudience(deps: BatteryRelayDeps, emitterId: string): Promise<ReadonlySet<string>> {
  if (!servedBatteryState(emitterId, await readBatteryRecord(deps.cache, emitterId))) return new Set();
  return new Set((await audienceOf(deps, emitterId)).keys());
}

/**
 * Rejoue l'audience ENTIÈRE d'un émetteur après sa coupure ou sa reprise globale : `changed` vers
 * qui gagne l'accès, `cleared` vers qui voyait (`before`) et ne voit plus. Chaque candidat qui ne
 * voit plus perd les notifications de batterie de l'émetteur.
 */
export async function refreshBatteryAudience(deps: BatteryRelayDeps, params: { readonly emitterId: string; readonly before: ReadonlySet<string> }): Promise<void> {
  await underEmitterLock(
    deps,
    params.emitterId,
    () => refreshAudience(deps, params, { locked: true }),
    () => refreshAudience(deps, params, { locked: false }),
  );
}

async function refreshAudience(deps: BatteryRelayDeps, params: { readonly emitterId: string; readonly before: ReadonlySet<string> }, mode: { readonly locked: boolean }): Promise<RefreshOutcome> {
  const { candidates, served: after } = await audienceWithCandidatesOf(deps, params.emitterId);
  const retracted = candidates.filter((id) => !after.has(id)).map((readerId) => ({ emitterId: params.emitterId, readerId }));
  const record = await readBatteryRecord(deps.cache, params.emitterId);
  const state = servedBatteryState(params.emitterId, record);
  if (!state || !record) return { retract: retracted, needsLock: false };
  const seen = new Set([...params.before, ...record.servedTo]);
  const lost = [...seen].filter((id) => !after.has(id));
  lost.forEach((id) => emitCleared(deps, id, params.emitterId));
  const gained = [...after.keys()].filter((id) => !seen.has(id));
  if (!mode.locked) return { retract: retracted, needsLock: gained.length > 0 || lost.some((id) => record.servedTo.includes(id)) };
  gained.forEach((id) => emitChanged(deps, id, state));
  const servedTo = [...new Set([...record.servedTo, ...after.keys()])].filter((id) => !lost.includes(id));
  await storeBatteryRecord(deps.cache, params.emitterId, { ...record, servedTo }, deps.now());
  return { retract: retracted, needsLock: false };
}

/**
 * La COUPURE GLOBALE ferme aussi ce qui est rangé : l'épisode, la mémoire du critique et la
 * surveillance s'effacent, si bien qu'une reprise ne sert rien de mesuré pendant la coupure.
 */
export async function forgetBatteryOf(deps: BatteryRelayDeps, emitterId: string): Promise<void> {
  // #21097 — un oubli fait pendant une panne Redis n'efface que la mémoire de cette passerelle : il se rejoue au retour
  // de Redis, APRÈS la réconciliation en file (qui lit encore le registre pour effacer chez les lecteurs).
  const reachableAtStart = await batteryCacheReachable(deps.cache);
  const failure = await withBatteryLock(deps.cache, emitterId, async () => {
    await clearBatteryRecord(deps.cache, emitterId);
    await forgetCriticalReaders(deps.cache, emitterId);
    await watchBatteryEmitter(deps.cache, emitterId, false);
  }).then(
    () => null,
    (error: unknown) => error,
  );
  if (failure !== null || !reachableAtStart || !(await batteryCacheReachable(deps.cache))) {
    extendBatteryExitReplay({ userId: emitterId, reachable: () => batteryCacheReachable(deps.cache), replay: () => forgetBatteryOf(deps, emitterId) });
  }
  if (failure !== null) throw failure;
}

/**
 * Un compte a perdu des accès HORS des routes de lien (rôle d'équipe retiré, compte désactivé,
 * banni ou supprimé) : rien ne les avait capturés. Le registre des lecteurs servis le dit — dans
 * les deux sens : comme émetteur, qui le voyait et ne le voit plus reçoit son effacement ; comme
 * lecteur, chaque émetteur lié ou de l'équipe qui le lui servait le lui retire. Les notifications
 * de batterie suivent.
 */
export async function reconcileBatteryOfAccount(deps: BatteryRelayDeps, userId: string, options: { readonly formerEmitters?: FormerEmitters } = {}): Promise<void> {
  // #20879 — le registre se lit et se retouche sous le verrou de l'émetteur : un pas jugé avant la
  // sortie et rangé pendant cette réconciliation ne lui échappe plus. Un verrou pris n'interrompt
  // pas le volet lecteur ; l'erreur remonte après lui.
  // Un verrou qui reste pris (processus tombé, pas lent) ne retient pas l'effacement : le registre se
  // relit sans verrou et l'effacement part, sans réécrire le registre.
  // #21097 — pendant une panne Redis, chaque passerelle lit et écrit SA mémoire : ce qui suit n'efface rien de ce que
  // Redis garde pour la flotte. Une panne vue au début ou à la fin met la sortie en file, rejouée au retour de Redis
  // avec les émetteurs lus maintenant (la purge des liens qui suit la sortie fermerait toute relecture).
  const formerEmitters = options.formerEmitters ?? sharedFormerEmitters(deps.prisma, userId);
  const reachableAtStart = await batteryCacheReachable(deps.cache);
  let settled = false;
  try {
    settled = await settleAccount(deps, userId, formerEmitters);
  } finally {
    // Une panne vue au début ou à la fin, un verrou resté pris, ou une erreur pendant une panne : la sortie se rejoue.
    if (!settled || !reachableAtStart || !(await batteryCacheReachable(deps.cache))) {
      noteBatteryExitToReplay({
        userId,
        reachable: () => batteryCacheReachable(deps.cache),
        replay: () => reconcileBatteryOfAccount(deps, userId, { formerEmitters }),
      });
    }
  }
}

/** Rend `false` quand un verrou resté pris a laissé un registre faux (effacement émis sans réécriture). */
async function settleAccount(deps: BatteryRelayDeps, userId: string, formerEmitters: FormerEmitters): Promise<boolean> {
  const own = await withBatteryLock(deps.cache, userId, () => settleOwnRegistry(deps, userId, { rewrite: true })).then(
    (settled) => ({ ...settled, error: null as unknown }),
    async (error: unknown) => ({ ...(await settleOwnRegistry(deps, userId, { rewrite: false }).catch(() => ({ audience: null, departed: [] as readonly string[] }))), error }),
  );
  // #20805 — une notification poussée pendant un épisode déjà clos n'est plus au registre : le
  // retrait (une suppression en base, qui ne trahit rien) porte sur tout candidat qui ne voit plus.
  const audience = own.audience ?? (await audienceOf(deps, userId));
  const candidates = await batteryCandidatesOf(deps.prisma, userId);
  await retract(deps, [...new Set([...own.departed, ...candidates.filter((id) => !audience.has(id))])].map((readerId) => ({ emitterId: userId, readerId })));
  const readerSettled = await reconcileBatteryAsReader(deps, userId, formerEmitters);
  if (own.error !== null) throw own.error;
  return readerSettled;
}

/** Sous le verrou de `userId` (ou sans, en repli) : qui voyait son épisode et ne le voit plus reçoit l'effacement, et sort du registre. */
async function settleOwnRegistry(
  deps: BatteryRelayDeps,
  userId: string,
  options: { readonly rewrite: boolean },
): Promise<{ readonly audience: ReadonlyMap<string, BatteryReaderAccess> | null; readonly departed: readonly string[] }> {
  const own = await readBatteryRecord(deps.cache, userId);
  const audience = await audienceOf(deps, userId);
  const departed = (own?.servedTo ?? []).filter((id) => !audience.has(id));
  departed.forEach((readerId) => emitCleared(deps, readerId, userId));
  if (options.rewrite && own && departed.length > 0) await storeBatteryRecord(deps.cache, userId, { ...own, servedTo: own.servedTo.filter((id) => !departed.includes(id)) }, deps.now());
  return { audience, departed };
}

/**
 * Comme lecteur : chaque émetteur lié ou de l'équipe qui servait `userId` le lui retire.
 *
 * #20973 — seul un émetteur qui a pu le servir passe sous son verrou : celui dont le registre le porte, ou dont le
 * verrou est pris à la lecture (un pas jugé avant la sortie peut encore l'y ranger). Le verrou se lit AVANT le
 * registre : un pas qui le relâche entre les deux a déjà écrit, et la lecture du registre le voit. Un émetteur libre
 * qui ne le porte pas n'a rien à effacer, et un pas qu'il prendra ensuite juge l'accès sous le verrou, rattrapage de
 * {@link keepServedUnderWatch} compris (#21019).
 */
async function reconcileBatteryAsReader(deps: BatteryRelayDeps, userId: string, shared: FormerEmitters | undefined): Promise<boolean> {
  const emitters = await formerEmittersFor(deps.prisma, userId, shared);
  if (emitters.length === 0) return true;
  const access = await accessAmong(deps, { subjectId: userId, otherIds: emitters, subjectIs: 'viewer', now: new Date(deps.now()) });
  const lost = emitters.filter((emitterId) => !isServed(access.get(emitterId)));
  let settled = true;
  for (const emitterId of lost) {
    if (!(await mayStillServe(deps, emitterId, userId))) continue;
    // #20912 — sous le verrou de l'émetteur : un rafraîchissement qui sert ce lecteur range son gain
    // avant que l'effacement ne lise le registre.
    const cleared = await underEmitterLock(
      deps,
      emitterId,
      () => clearReaderFrom(deps, emitterId, userId, { locked: true }),
      () => clearReaderFrom(deps, emitterId, userId, { locked: false }),
    );
    settled = settled && cleared;
  }
  await retract(deps, lost.map((emitterId) => ({ emitterId, readerId: userId })));
  return settled;
}

async function mayStillServe(deps: BatteryRelayDeps, emitterId: string, readerId: string): Promise<boolean> {
  if (await batteryLockHeld(deps.cache, emitterId)) return true;
  return (await readBatteryRecord(deps.cache, emitterId))?.servedTo.includes(readerId) ?? false;
}

/**
 * #21097 — sans le verrou, l'effacement part mais le registre reste : le repli demande un rejeu sous le verrou, sans
 * quoi le compte parti resterait rangé jusqu'au prochain pas de l'émetteur, ou en phase `off` jusqu'à l'expiration.
 */
async function clearReaderFrom(deps: BatteryRelayDeps, emitterId: string, readerId: string, mode: { readonly locked: boolean }): Promise<RefreshOutcome> {
  const record = await readBatteryRecord(deps.cache, emitterId);
  if (!record?.servedTo.includes(readerId)) return NOTHING_LEFT;
  emitCleared(deps, readerId, emitterId);
  if (!mode.locked) return { retract: [], needsLock: true };
  await storeBatteryRecord(deps.cache, emitterId, { ...record, servedTo: record.servedTo.filter((id) => id !== readerId) }, deps.now());
  return NOTHING_LEFT;
}
