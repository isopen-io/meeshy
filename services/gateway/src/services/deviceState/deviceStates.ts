/**
 * LA TABLE DES ÉTATS DU TÉLÉPHONE d'un compte (#26482) : batterie, téléphone injoignable, appel en cours, sommeil,
 * mouvement… Chaque état dit comment se compose son relais, comment il se rejoue entre deux personnes et comment il se
 * solde quand un compte perd ses accès. L'ordre des lignes est celui où les projections partent.
 *
 * Ajouter un état : une ligne dans {@link DeviceStateRelays} et une dans `DEVICE_STATES`. L'oubli de la seconde ne
 * compile pas, et les gestes sur un lien, la fin de l'accord d'équipe et la sortie d'un compte la lisent tous ici.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { activityRelayDepsOf } from '../activity/activityDeps';
import { reconcileActivityOfAccount, refreshActivityBetween, type ActivityRelayDeps } from '../activity/activityRelay';
import type { FormerEmitters } from '../battery/batteryAccess';
import { batteryRelayDepsOf } from '../battery/batteryDeps';
import { reconcileBatteryOfAccount, refreshBatteryBetween, type BatteryPairAccess, type BatteryRelayDeps } from '../battery/batteryRelay';
import { bloodDistanceDepsOf } from '../bloodDistance/bloodDistanceDeps';
import { reconcileBloodDistancesOfAccount, refreshBloodDistanceBetween, type BloodDistanceDeps } from '../bloodDistance/bloodDistanceRelay';
import { callAvailabilityRelayDepsOf } from '../callAvailability/callAvailabilityDeps';
import { reconcileCallAvailabilityOfAccount, refreshCallAvailabilityBetween, type CallAvailabilityRelayDeps } from '../callAvailability/callAvailabilityRelay';
import { fallRelayDepsOf } from '../fallDetection/fallDeps';
import { reconcileFallOfAccount, refreshFallBetween, type FallRelayDeps } from '../fallDetection/fallRelay';
import { inactivityRelayDepsOf } from '../inactivityCheck/inactivityDeps';
import { reconcileInactivityOfAccount, refreshInactivityBetween, type InactivityRelayDeps } from '../inactivityCheck/inactivityRelay';
import { localTimeRelayDepsOf } from '../localTime/localTimeDeps';
import { reconcileLocalTimeOfAccount, refreshLocalTimeBetween, type LocalTimeRelayDeps } from '../localTime/localTimeRelay';
import { motionRelayDepsOf } from '../motion/motionDeps';
import { reconcileMotionOfAccount, refreshMotionBetween, type MotionRelayDeps } from '../motion/motionRelay';
import { phoneCallRelayDepsOf } from '../phoneCall/phoneCallDeps';
import { reconcilePhoneCallOfAccount, refreshPhoneCallBetween, type PhoneCallRelayDeps } from '../phoneCall/phoneCallRelay';
import { phoneReachabilityRelayDepsOf } from '../phoneReachability/phoneReachabilityDeps';
import { reconcilePhoneReachabilityOfAccount, refreshPhoneReachabilityBetween, type PhoneReachabilityRelayDeps } from '../phoneReachability/phoneReachabilityRelay';
import { sleepRelayDepsOf } from '../sleep/sleepDeps';
import { reconcileSleepOfAccount, refreshSleepBetween, type SleepRelayDeps } from '../sleep/sleepRelay';
import { unwellRelayDepsOf } from '../unwell/unwellDeps';
import { reconcileUnwellOfAccount, refreshUnwellBetween, type UnwellRelayDeps } from '../unwell/unwellRelay';

export type RelayParams = { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined };
export type Pair = { readonly userA: string; readonly userB: string };

/** Ce que chacun des deux voyait AVANT le geste ; les clés de l'injoignabilité portent le préfixe `phone:`. */
export type DeviceStateAccess = BatteryPairAccess;

export type DeviceStateRelays = {
  readonly battery: BatteryRelayDeps;
  readonly phoneReachability: PhoneReachabilityRelayDeps;
  readonly inactivity: InactivityRelayDeps;
  readonly phoneCall: PhoneCallRelayDeps;
  readonly fall: FallRelayDeps;
  readonly localTime: LocalTimeRelayDeps;
  readonly sleep: SleepRelayDeps;
  readonly motion: MotionRelayDeps;
  readonly bloodDistance: BloodDistanceDeps;
  readonly unwell: UnwellRelayDeps;
  readonly activity: ActivityRelayDeps;
  readonly callAvailability: CallAvailabilityRelayDeps;
};

export type DeviceStateName = keyof DeviceStateRelays;

/** Une seule énumération des émetteurs possibles, partagée par les réconciliations d'un même compte (#20973). */
export type SharedReads = { readonly formerEmitters: FormerEmitters };

type DeviceState<K extends DeviceStateName> = {
  readonly relayOf: (params: RelayParams) => DeviceStateRelays[K];
  readonly refresh: (relay: DeviceStateRelays[K], pair: Pair, before: DeviceStateAccess) => Promise<unknown>;
  readonly reconcile: (relay: DeviceStateRelays[K], userId: string, shared: SharedReads) => Promise<void>;
};

const PHONE_PREFIX = 'phone:';

export const phoneKeyOf = (key: string): string => `${PHONE_PREFIX}${key}`;

const batteryAccessIn = (before: DeviceStateAccess): DeviceStateAccess =>
  new Map([...before].filter(([key]) => !key.startsWith(PHONE_PREFIX)));

const phoneAccessIn = (before: DeviceStateAccess): DeviceStateAccess =>
  new Map([...before].flatMap(([key, seen]) => (key.startsWith(PHONE_PREFIX) ? [[key.slice(PHONE_PREFIX.length), seen] as const] : [])));

const DEVICE_STATES: { readonly [K in DeviceStateName]: DeviceState<K> } = {
  battery: {
    relayOf: (params) => batteryRelayDepsOf(params),
    refresh: (relay, pair, before) => refreshBatteryBetween(relay, { ...pair, before: batteryAccessIn(before) }),
    reconcile: (relay, userId, shared) => reconcileBatteryOfAccount(relay, userId, shared),
  },
  phoneReachability: {
    relayOf: (params) => phoneReachabilityRelayDepsOf(params),
    refresh: (relay, pair, before) => refreshPhoneReachabilityBetween(relay, { ...pair, before: phoneAccessIn(before) }),
    reconcile: (relay, userId, shared) => reconcilePhoneReachabilityOfAccount(relay, userId, shared),
  },
  inactivity: {
    relayOf: (params) => inactivityRelayDepsOf(params),
    refresh: (relay, pair) => refreshInactivityBetween(relay, pair),
    reconcile: (relay, userId, shared) => reconcileInactivityOfAccount(relay, userId, shared),
  },
  phoneCall: {
    relayOf: (params) => phoneCallRelayDepsOf(params),
    refresh: (relay, pair) => refreshPhoneCallBetween(relay, pair),
    reconcile: (relay, userId, shared) => reconcilePhoneCallOfAccount(relay, userId, shared),
  },
  fall: {
    relayOf: (params) => fallRelayDepsOf(params),
    refresh: (relay, pair) => refreshFallBetween(relay, pair),
    reconcile: (relay, userId, shared) => reconcileFallOfAccount(relay, userId, shared),
  },
  localTime: {
    relayOf: (params) => localTimeRelayDepsOf(params),
    refresh: (relay, pair) => refreshLocalTimeBetween(relay, pair),
    reconcile: (relay, userId) => reconcileLocalTimeOfAccount(relay, userId),
  },
  sleep: {
    relayOf: (params) => sleepRelayDepsOf(params),
    refresh: (relay, pair) => refreshSleepBetween(relay, pair),
    reconcile: (relay, userId) => reconcileSleepOfAccount(relay, userId),
  },
  motion: {
    relayOf: (params) => motionRelayDepsOf(params),
    refresh: (relay, pair) => refreshMotionBetween(relay, pair),
    reconcile: (relay, userId) => reconcileMotionOfAccount(relay, userId),
  },
  bloodDistance: {
    relayOf: (params) => bloodDistanceDepsOf(params),
    refresh: (relay, pair) => refreshBloodDistanceBetween(relay, pair),
    reconcile: (relay, userId) => reconcileBloodDistancesOfAccount(relay, userId),
  },
  unwell: {
    relayOf: (params) => unwellRelayDepsOf(params),
    refresh: (relay, pair) => refreshUnwellBetween(relay, pair),
    reconcile: (relay, userId, shared) => reconcileUnwellOfAccount(relay, userId, shared),
  },
  activity: {
    relayOf: (params) => activityRelayDepsOf(params),
    refresh: (relay, pair) => refreshActivityBetween(relay, pair),
    reconcile: (relay, userId, shared) => reconcileActivityOfAccount(relay, userId, shared),
  },
  callAvailability: {
    relayOf: (params) => callAvailabilityRelayDepsOf(params),
    refresh: (relay, pair) => refreshCallAvailabilityBetween(relay, pair),
    reconcile: (relay, userId) => reconcileCallAvailabilityOfAccount(relay, userId),
  },
};

/** Dans l'ordre où les projections partent. */
export const DEVICE_STATE_NAMES = Object.keys(DEVICE_STATES) as readonly DeviceStateName[];

export const deviceStateRelayOf = <K extends DeviceStateName>(name: K, params: RelayParams): DeviceStateRelays[K] => DEVICE_STATES[name].relayOf(params);

/** Rejoue UN état entre deux personnes ; le relais se compose ici, pour qu'un échec de composition soit celui de cet état. */
export async function refreshDeviceState<K extends DeviceStateName>(name: K, params: RelayParams, pair: Pair, before: DeviceStateAccess): Promise<void> {
  await DEVICE_STATES[name].refresh(deviceStateRelayOf(name, params), pair, before);
}

export type DeviceStateReconciliation = { readonly name: DeviceStateName; readonly run: () => Promise<void> };

function reconciliationOf<K extends DeviceStateName>(name: K, relay: DeviceStateRelays[K], userId: string, shared: SharedReads): DeviceStateReconciliation {
  return { name, run: () => DEVICE_STATES[name].reconcile(relay, userId, shared) };
}

/** Les états à solder pour un compte qui perd ses accès, dans l'ordre : ceux dont le relais est remis, et eux seuls. */
export function deviceStateReconciliations(relays: Partial<DeviceStateRelays>, userId: string, shared: SharedReads): readonly DeviceStateReconciliation[] {
  return DEVICE_STATE_NAMES.flatMap((name) => {
    const relay = relays[name];
    return relay ? [reconciliationOf(name, relay, userId, shared)] : [];
  });
}
