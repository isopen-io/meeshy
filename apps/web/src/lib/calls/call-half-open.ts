/**
 * **LE LIEN MUET** (#24463) — la loi de `HalfOpenMonitorState` / `CallReliabilityPolicy.evaluateHalfOpen` (iOS),
 * `HalfOpenMonitorState.kt` (Android) : `connected` est tenu tout de suite, mais un lien où j'envoie du RTP et
 * où rien n'arrive est un appel muet. Une époque s'ouvre à chaque passage en `connected` et compte ses DELTAS ;
 * passé une grâce, UNE relance ICE — une seule pour la vie du lien, pas par époque (iOS #8270 : un pair qui
 * n'émet jamais bouclerait relance → reprise → relance). Pure : un relevé entre, un verdict sort.
 */

/** `QualityThresholds.rtpGateRequiredPackets` (iOS) : les paquets entrants qui prouvent un lien sain. */
export const RTP_REQUIRED_PACKETS = 5;

/** `QualityThresholds.halfOpenHealGraceSeconds` (iOS) : les premières secondes après ICE/DTLS n'ont légitimement aucun paquet. */
export const HALF_OPEN_GRACE_MS = 4_000;

export type HalfOpenOutcome = 'healthy' | 'waiting' | 'heal';

type HalfOpenEpoch = {
  readonly startedAt: number;
  readonly inbound: number;
  readonly outbound: number;
  readonly settled: boolean;
};

export type HalfOpenState = {
  /** L'époque `connected` en cours ; `null` hors de `connected`. */
  readonly epoch: HalfOpenEpoch | null;
  /** La relance du lien a déjà servi. */
  readonly healSpent: boolean;
};

export const INITIAL_HALF_OPEN: HalfOpenState = { epoch: null, healSpent: false };

export type HalfOpenSample = {
  readonly at: number;
  /** Paquets RTP reçus, cumulés depuis l'ouverture du lien. */
  readonly inbound: number;
  /** Paquets RTP envoyés, cumulés depuis l'ouverture du lien. */
  readonly outbound: number;
  readonly connected: boolean;
  /** Le pair a déclaré micro ET caméra coupés, sans écran partagé : son silence n'est pas une panne. */
  readonly peerSilent: boolean;
};

export type HalfOpenStep = { readonly state: HalfOpenState; readonly outcome: HalfOpenOutcome };

const armed = (sample: HalfOpenSample): HalfOpenEpoch => ({ startedAt: sample.at, inbound: sample.inbound, outbound: sample.outbound, settled: false });

/** `evaluateHalfOpen` sur les deltas de l'époque, sous la relance unique de `HalfOpenMonitorState`. */
export function stepHalfOpen(state: HalfOpenState, sample: HalfOpenSample): HalfOpenStep {
  if (!sample.connected) return { state: { ...state, epoch: null }, outcome: 'waiting' };
  const epoch = state.epoch === null || sample.peerSilent ? armed(sample) : state.epoch;
  const waiting: HalfOpenStep = { state: { ...state, epoch }, outcome: 'waiting' };
  if (epoch.settled) return waiting;
  if (sample.inbound - epoch.inbound >= RTP_REQUIRED_PACKETS) return { state: { ...state, epoch: { ...epoch, settled: true } }, outcome: 'healthy' };
  if (sample.at - epoch.startedAt < HALF_OPEN_GRACE_MS) return waiting;
  if (sample.outbound - epoch.outbound <= 0) return waiting;
  if (state.healSpent) return waiting;
  return { state: { epoch: { ...epoch, settled: true }, healSpent: true }, outcome: 'heal' };
}
