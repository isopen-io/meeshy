/**
 * **LE LIEN MUET** (#24463) — la loi de `HalfOpenMonitorState` / `CallReliabilityPolicy.evaluateHalfOpen` (iOS),
 * `CallReliabilityMonitor.superviseHalfOpen` (Android) : `connected` est tenu tout de suite, mais un lien où
 * j'envoie du RTP et où rien n'arrive est un appel muet. Passé une grâce, UNE relance ICE par époque de connexion.
 * Pure : les relevés cumulés entrent, un verdict sort.
 */

/** `QualityThresholds.rtpGateRequiredPackets` (iOS) : les paquets entrants qui prouvent un lien sain. */
export const RTP_REQUIRED_PACKETS = 5;

/** `QualityThresholds.halfOpenHealGraceSeconds` (iOS) : les premières secondes après ICE/DTLS n'ont légitimement aucun paquet. */
export const HALF_OPEN_GRACE_MS = 4_000;

export type HalfOpenOutcome = 'healthy' | 'waiting' | 'heal';

export type HalfOpenState = {
  readonly startedAt: number;
  readonly inbound: number;
  readonly outbound: number;
  readonly settled: boolean;
};

export type HalfOpenCounts = { readonly at: number; readonly inbound: number; readonly outbound: number };

export const armHalfOpen = (counts: HalfOpenCounts): HalfOpenState => ({ startedAt: counts.at, inbound: counts.inbound, outbound: counts.outbound, settled: false });

/** `evaluateHalfOpen` sur les DELTAS de l'époque : la circulation d'avant une reprise ne prouve rien de l'après. */
export function stepHalfOpen(state: HalfOpenState, counts: HalfOpenCounts): { readonly state: HalfOpenState; readonly outcome: HalfOpenOutcome } {
  if (state.settled) return { state, outcome: 'waiting' };
  if (counts.inbound - state.inbound >= RTP_REQUIRED_PACKETS) return { state: { ...state, settled: true }, outcome: 'healthy' };
  if (counts.at - state.startedAt < HALF_OPEN_GRACE_MS) return { state, outcome: 'waiting' };
  if (counts.outbound - state.outbound <= 0) return { state, outcome: 'waiting' };
  return { state: { ...state, settled: true }, outcome: 'heal' };
}
