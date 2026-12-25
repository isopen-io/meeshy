/**
 * L'ÉTAT DU TÉLÉPHONE d'un compte, vu par un proche : batterie, téléphone injoignable, appel en cours, sommeil,
 * mouvement… Un geste qui change un lien, un consentement ou un blocage rejoue ces projections ENSEMBLE, par un seul
 * couple capture / rafraîchissement ; l'échec d'une projection se rapporte et n'arrête ni le geste ni les suivantes.
 *
 * Ajouter un état : une ligne dans {@link deviceStateRelaysOf} et une dans `REFRESHES`.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { activityRelayDepsOf } from '../activity/activityDeps';
import { refreshActivityBetween } from '../activity/activityRelay';
import { batteryRelayDepsOf } from '../battery/batteryDeps';
import { captureBatteryAccess, refreshBatteryBetween, type BatteryPairAccess } from '../battery/batteryRelay';
import { bloodDistanceDepsOf } from '../bloodDistance/bloodDistanceDeps';
import { refreshBloodDistanceBetween } from '../bloodDistance/bloodDistanceRelay';
import { callAvailabilityRelayDepsOf } from '../callAvailability/callAvailabilityDeps';
import { refreshCallAvailabilityBetween } from '../callAvailability/callAvailabilityRelay';
import { fallRelayDepsOf } from '../fallDetection/fallDeps';
import { refreshFallBetween } from '../fallDetection/fallRelay';
import { inactivityRelayDepsOf } from '../inactivityCheck/inactivityDeps';
import { refreshInactivityBetween } from '../inactivityCheck/inactivityRelay';
import { localTimeRelayDepsOf } from '../localTime/localTimeDeps';
import { refreshLocalTimeBetween } from '../localTime/localTimeRelay';
import { motionRelayDepsOf } from '../motion/motionDeps';
import { refreshMotionBetween } from '../motion/motionRelay';
import { phoneCallRelayDepsOf } from '../phoneCall/phoneCallDeps';
import { refreshPhoneCallBetween } from '../phoneCall/phoneCallRelay';
import { phoneReachabilityRelayDepsOf } from '../phoneReachability/phoneReachabilityDeps';
import { capturePhoneReachabilityAccess, refreshPhoneReachabilityBetween } from '../phoneReachability/phoneReachabilityRelay';
import { sleepRelayDepsOf } from '../sleep/sleepDeps';
import { refreshSleepBetween } from '../sleep/sleepRelay';
import { unwellRelayDepsOf } from '../unwell/unwellDeps';
import { refreshUnwellBetween } from '../unwell/unwellRelay';

type RelayParams = { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined };
type RefreshParams = RelayParams & { readonly report: (error: unknown) => void };
type Pair = { readonly userA: string; readonly userB: string };

/** Ce que chacun des deux voyait AVANT le geste ; les clés de l'injoignabilité portent le préfixe `phone:`. */
export type DeviceStateAccess = BatteryPairAccess;

const PHONE_PREFIX = 'phone:';

export const deviceStateRelaysOf = (params: RelayParams) => ({
  battery: batteryRelayDepsOf(params),
  phoneReachability: phoneReachabilityRelayDepsOf(params),
  inactivity: inactivityRelayDepsOf(params),
  phoneCall: phoneCallRelayDepsOf(params),
  fall: fallRelayDepsOf(params),
  localTime: localTimeRelayDepsOf(params),
  sleep: sleepRelayDepsOf(params),
  motion: motionRelayDepsOf(params),
  bloodDistance: bloodDistanceDepsOf(params),
  unwell: unwellRelayDepsOf(params),
  activity: activityRelayDepsOf(params),
  callAvailability: callAvailabilityRelayDepsOf(params),
});

const batteryAccessIn = (before: DeviceStateAccess): DeviceStateAccess =>
  new Map([...before].filter(([key]) => !key.startsWith(PHONE_PREFIX)));

const phoneAccessIn = (before: DeviceStateAccess): DeviceStateAccess =>
  new Map([...before].flatMap(([key, seen]) => (key.startsWith(PHONE_PREFIX) ? [[key.slice(PHONE_PREFIX.length), seen] as const] : [])));

/** Dans l'ordre où les projections partent. */
const REFRESHES: readonly ((params: RelayParams, pair: Pair, before: DeviceStateAccess) => Promise<unknown>)[] = [
  (params, pair, before) => refreshBatteryBetween(batteryRelayDepsOf(params), { ...pair, before: batteryAccessIn(before) }),
  (params, pair, before) => refreshPhoneReachabilityBetween(phoneReachabilityRelayDepsOf(params), { ...pair, before: phoneAccessIn(before) }),
  (params, pair) => refreshInactivityBetween(inactivityRelayDepsOf(params), pair),
  (params, pair) => refreshPhoneCallBetween(phoneCallRelayDepsOf(params), pair),
  (params, pair) => refreshFallBetween(fallRelayDepsOf(params), pair),
  (params, pair) => refreshLocalTimeBetween(localTimeRelayDepsOf(params), pair),
  (params, pair) => refreshSleepBetween(sleepRelayDepsOf(params), pair),
  (params, pair) => refreshMotionBetween(motionRelayDepsOf(params), pair),
  (params, pair) => refreshBloodDistanceBetween(bloodDistanceDepsOf(params), pair),
  (params, pair) => refreshUnwellBetween(unwellRelayDepsOf(params), pair),
  (params, pair) => refreshActivityBetween(activityRelayDepsOf(params), pair),
  (params, pair) => refreshCallAvailabilityBetween(callAvailabilityRelayDepsOf(params), pair),
];

/** À appeler AVANT une baisse, un blocage ou un retrait ; une lecture ratée rend une capture vide. */
export async function captureDeviceStateBefore(params: RefreshParams, pair: Pair): Promise<DeviceStateAccess> {
  const guarded = async (capture: () => Promise<DeviceStateAccess>): Promise<DeviceStateAccess> => {
    try {
      return await capture();
    } catch (error) {
      params.report(error);
      return new Map<string, boolean>();
    }
  };
  const [battery, phone] = await Promise.all([
    guarded(() => captureBatteryAccess(batteryRelayDepsOf(params), pair)),
    guarded(() => capturePhoneReachabilityAccess(phoneReachabilityRelayDepsOf(params), pair)),
  ]);
  return new Map([...battery, ...[...phone].map(([key, seen]) => [`${PHONE_PREFIX}${key}`, seen] as const)]);
}

export async function refreshDeviceStateAfter(params: RefreshParams, { userA, userB, before = new Map() }: Pair & { readonly before?: DeviceStateAccess }): Promise<void> {
  for (const refresh of REFRESHES) {
    try {
      await refresh(params, { userA, userB }, before);
    } catch (error) {
      params.report(error);
    }
  }
}
