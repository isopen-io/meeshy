/**
 * L'ÉTAT DU TÉLÉPHONE d'un compte, vu par un proche. Un geste qui change un lien, un consentement ou un blocage rejoue
 * ENSEMBLE les projections de la table (`deviceStates.ts`), par un seul couple capture / rafraîchissement ; l'échec
 * d'une projection se rapporte et n'arrête ni le geste ni les suivantes.
 */
import { batteryRelayDepsOf } from '../battery/batteryDeps';
import { captureBatteryAccess } from '../battery/batteryRelay';
import { phoneReachabilityRelayDepsOf } from '../phoneReachability/phoneReachabilityDeps';
import { capturePhoneReachabilityAccess } from '../phoneReachability/phoneReachabilityRelay';
import { DEVICE_STATE_NAMES, deviceStateRelayOf, phoneKeyOf, refreshDeviceState, type DeviceStateAccess, type DeviceStateRelays, type Pair, type RelayParams } from './deviceStates';

export type { DeviceStateAccess } from './deviceStates';

type RefreshParams = RelayParams & { readonly report: (error: unknown) => void };

/** Le relais de chaque état de la table, sous son nom : `Object.fromEntries` perd le lien nom → relais, que la table garde. */
export const deviceStateRelaysOf = (params: RelayParams): DeviceStateRelays =>
  Object.fromEntries(DEVICE_STATE_NAMES.map((name) => [name, deviceStateRelayOf(name, params)])) as unknown as DeviceStateRelays;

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
  return new Map([...battery, ...[...phone].map(([key, seen]) => [phoneKeyOf(key), seen] as const)]);
}

export async function refreshDeviceStateAfter(params: RefreshParams, { userA, userB, before = new Map() }: Pair & { readonly before?: DeviceStateAccess }): Promise<void> {
  for (const name of DEVICE_STATE_NAMES) {
    try {
      await refreshDeviceState(name, params, { userA, userB }, before);
    } catch (error) {
      params.report(error);
    }
  }
}
