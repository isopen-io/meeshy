/**
 * Les dépendances de la SORTIE d'un compte (#20832) autour du monde d'UNE famille : la famille
 * observée garde ses propres relais (son cache, ses émissions, ses pushs) ; les autres familles
 * partagent sa base de données et son canal, sur un cache vide et des crochets inertes. Un témoin
 * de famille joue donc la vraie sortie, toutes familles comprises, sans monter six mondes.
 */
import type { AccountExitDeps } from '../../../../services/relations/accountExitLive';
import type { BatteryRelayDeps } from '../../../../services/battery/batteryRelay';
import { batteryCacheInMemory } from '../battery/batteryWorld';

type Base = Pick<BatteryRelayDeps, 'prisma' | 'io' | 'now'>;
type Families = Omit<AccountExitDeps, 'report'>;

function inertOver(base: Base) {
  return {
    prisma: base.prisma,
    io: base.io,
    now: base.now,
    cache: batteryCacheInMemory(),
    context: async ({ readerIds }: { readonly readerIds: readonly string[] }) =>
      new Map(readerIds.map((id) => [id, { roomOpen: false, lastExchangeAt: null, awaitingReply: false }])),
    push: async () => true,
    probe: async () => undefined,
    isTrackedDevice: async () => true,
    trackedSession: async () => 's1',
    trackedDeviceConnected: async () => false,
    batteryLow: async () => false,
    retractPushes: async () => undefined,
    askWellness: async () => undefined,
    retractWellness: async () => undefined,
    retractAlerts: async () => undefined,
    lastPositionFor: async () => null,
    lastBatteryFor: async () => null,
  };
}

export function accountExitDepsAround(
  base: Base,
  observed: Partial<Families>,
  report: (error: unknown) => void = () => undefined,
): AccountExitDeps {
  const inert = () => inertOver(base) as unknown;
  return {
    nowPlaying: observed.nowPlaying ?? (inert() as Families['nowPlaying']),
    battery: observed.battery ?? (inert() as Families['battery']),
    phoneReachability: observed.phoneReachability ?? (inert() as Families['phoneReachability']),
    inactivity: observed.inactivity ?? (inert() as Families['inactivity']),
    phoneCall: observed.phoneCall ?? (inert() as Families['phoneCall']),
    fall: observed.fall ?? (inert() as Families['fall']),
    report,
  };
}
