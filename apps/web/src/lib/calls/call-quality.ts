import type { ConnectionQualityLevel } from '@meeshy/shared/types/video-call';

import { pairMeasure, receivedCodecMime, remoteRoundTripTime, selectedCandidatePair, type StatsEntry } from './call-stats-election';
import { foldLevel, ladderLevel, ladderRank, LADDER_ORDER, worseLevel, type LadderLevel } from './call-quality-ladder';
import type { SurvivalStage } from './call-survival';

/**
 * **LA QUALITÉ D'UN LIEN** (#8047) — ce que `getStats` dit d'une
 * `RTCPeerConnection`, réduit en taux et en niveau, et le palier d'encodage
 * vidéo qui en découle. Sans WebRTC : un relevé est un `forEach`, un palier une
 * table. Le niveau suit l'échelle d'iOS (`VideoQualityLevel.from`) : la perte
 * est le vrai signal de congestion, la latence est calibrée pour le mobile
 * (150–300 ms sans congestion en 4G).
 */

export type StatsReportLike = { readonly forEach: (fn: (entry: StatsEntry) => void) => void };

export type StatsRead = {
  readonly at: number;
  readonly rtt: number;
  readonly jitter: number;
  readonly lost: number;
  readonly received: number;
  /** Les paquets RTP que j'ai envoyés (`outbound-rtp`) : la moitié « j'émets » de la sonde du lien muet (#24463). */
  readonly sent: number;
  readonly audioBytes: number;
  readonly videoBytes: number;
  readonly bytesSent: number;
  readonly bytesReceived: number;
  readonly codec: string | null;
  /** Le chemin du média (#8698) : par un relais TURN, ou direct ; `null` avant qu'une paire soit élue. */
  readonly path: MediaPath | null;
  /** Ce que le navigateur estime pouvoir envoyer sur ce lien (b/s, TWCC/GCC) ; `null` quand il ne le dit pas (Firefox). */
  readonly availableOutgoingBitrate: number | null;
  /** La perte que le pair constate sur MA vidéo (%, `remote-inbound-rtp`) ; `null` avant son premier rapport. */
  readonly uplinkLoss: number | null;
};

export type MediaPath = 'direct' | 'relay';

export type PeerQuality = {
  readonly level: ConnectionQualityLevel;
  /** L'échelle à cinq niveaux d'iOS (#24467) : `critical` y existe, l'écran et le fil le rangent avec `poor` (`level`). */
  readonly ladder: LadderLevel;
  readonly packetLoss: number;
  readonly rtt: number;
  readonly jitter: number;
  readonly audioKbps: number;
  readonly videoKbps: number;
  readonly bytesSent: number;
  readonly bytesReceived: number;
};

/** Le niveau montré : l'échelle d'iOS (`call-quality-ladder.ts`), `critical` affiché « faible ». */
export function qualityLevel(rates: { readonly packetLoss: number; readonly rtt: number }): ConnectionQualityLevel {
  return foldLevel(ladderLevel(rates));
}

export type MetricGrade = 'good' | 'medium' | 'poor';
export type GradedMetric = 'packetLoss' | 'rtt' | 'jitter';

/** Les seuils de `CallQualityRows.grade` (iOS) : un même relevé rend le même niveau sur les deux plateformes (#8209). */
const GRADE_THRESHOLDS: Readonly<Record<GradedMetric, { readonly medium: number; readonly poor: number }>> = {
  packetLoss: { medium: 3, poor: 5 },
  rtt: { medium: 300, poor: 450 },
  jitter: { medium: 30, poor: 50 },
};

export function metricGrade(metric: GradedMetric, value: number): MetricGrade {
  const { medium, poor } = GRADE_THRESHOLDS[metric];
  if (value >= poor) return 'poor';
  return value >= medium ? 'medium' : 'good';
}

const numberOf = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

const positive = (value: number): number => (Number.isFinite(value) && value > 0 ? value : 0);

const milliseconds = (seconds: unknown): number => positive(numberOf(seconds) * 1000);

/** La gigue de `CallStats.reduce` (iOS, #8209) : la moyenne des flux entrants non vidéo qui la rapportent, en ms. */
const audioJitterMs = (inbound: readonly StatsEntry[]): number => {
  const samples = inbound.filter((entry) => entry.kind !== 'video' && typeof entry.jitter === 'number' && Number.isFinite(entry.jitter)).map((entry) => numberOf(entry.jitter));
  return samples.length === 0 ? 0 : milliseconds(samples.reduce((sum, value) => sum + value, 0) / samples.length);
};

/** Le nom de codec d'un `mimeType` : le segment qui suit le premier « / », sinon aucun — la règle de `CallStats.codecName` (iOS, Android), #20829. */
const subtype = (mimeType: unknown): string | null => (typeof mimeType === 'string' && mimeType.includes('/') ? mimeType.split('/')[1] || null : null);

/** `CallStats.relayedRoute` (iOS) : relayée dès qu'un des deux candidats de la paire élue l'est ; inconnue sans aucun type lu (le `compactMap` d'iOS et d'Android). */
const routeOf = (entries: readonly StatsEntry[], pair: StatsEntry | undefined): MediaPath | null => {
  const types = pair === undefined ? [] : entries.filter((entry) => (entry.type === 'local-candidate' && entry.id === pair.localCandidateId) || (entry.type === 'remote-candidate' && entry.id === pair.remoteCandidateId)).map((entry) => entry.candidateType).filter((type) => typeof type === 'string');
  return types.length === 0 ? null : types.includes('relay') ? 'relay' : 'direct';
};

/** La borne de vraisemblance d'une estimation de débit (b/s), la même sur iOS et Android (`Int.MAX_VALUE`, ~2,1 Gb/s, #20348). */
export const MAX_BITRATE_ESTIMATE_BPS = 2_147_483_647;

/** Une estimation non finie, nulle, négative ou au-delà de `MAX_BITRATE_ESTIMATE_BPS` n'est pas une estimation (#20348). */
export const bitrateEstimate = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_BITRATE_ESTIMATE_BPS ? value : null;

/**
 * Le relevé d'un `getStats`. Le RTT se lit sur la paire élue, puis sur la première paire de `electionOrder` qui en porte un,
 * puis sur le pair (`remote-inbound-rtp`) ; à chaque étape, seule une mesure finie et positive ou nulle est retenue, et un 0
 * arrête le repli (#20348, #20797).
 */
export function readStats(report: StatsReportLike, at: number): StatsRead {
  const entries: StatsEntry[] = [];
  report.forEach((entry) => entries.push(entry));
  const inbound = entries.filter((entry) => entry.type === 'inbound-rtp');
  const outbound = entries.filter((entry) => entry.type === 'outbound-rtp');
  const pair = selectedCandidatePair(entries);
  const sum = (list: readonly StatsEntry[], field: string, kind?: string): number => positive(list.filter((entry) => kind === undefined || entry.kind === kind).reduce((total, entry) => total + numberOf(entry[field]), 0));
  const uplink = entries.find((entry) => entry.type === 'remote-inbound-rtp' && entry.kind === 'video' && typeof entry.fractionLost === 'number');
  return {
    at,
    rtt: milliseconds(pairMeasure(entries, pair, 'currentRoundTripTime') ?? remoteRoundTripTime(entries)),
    jitter: audioJitterMs(inbound),
    lost: sum(inbound, 'packetsLost'),
    received: sum(inbound, 'packetsReceived'),
    sent: sum(outbound, 'packetsSent'),
    audioBytes: sum(inbound, 'bytesReceived', 'audio'),
    videoBytes: sum(inbound, 'bytesReceived', 'video'),
    bytesSent: sum(outbound, 'bytesSent'),
    bytesReceived: sum(inbound, 'bytesReceived'),
    codec: subtype(receivedCodecMime(entries)),
    path: routeOf(entries, pair),
    availableOutgoingBitrate: bitrateEstimate(pair?.availableOutgoingBitrate),
    uplinkLoss: uplink === undefined ? null : numberOf(uplink.fractionLost) * 100,
  };
}

export function peerRate(current: StatsRead, previous: StatsRead | null): PeerQuality {
  const delta = (field: 'lost' | 'received' | 'audioBytes' | 'videoBytes'): number => Math.max(0, previous === null ? current[field] : current[field] - previous[field]);
  const packets = delta('lost') + delta('received');
  const packetLoss = packets > 0 ? Math.min(100, positive((delta('lost') / packets) * 100)) : 0;
  const elapsed = previous === null ? 0 : current.at - previous.at;
  const kbps = (field: 'audioBytes' | 'videoBytes'): number => (elapsed > 0 ? positive((delta(field) * 8) / elapsed) : 0);
  const ladder = ladderLevel({ packetLoss, rtt: current.rtt });
  return {
    level: foldLevel(ladder),
    ladder,
    packetLoss,
    rtt: current.rtt,
    jitter: current.jitter,
    audioKbps: kbps('audioBytes'),
    videoKbps: kbps('videoBytes'),
    bytesSent: current.bytesSent,
    bytesReceived: current.bytesReceived,
  };
}

/** Le pire lien fait le niveau d'un maillage ; les débits et les octets s'additionnent. */
export function aggregateQuality(peers: readonly PeerQuality[]): PeerQuality | null {
  if (peers.length === 0) return null;
  const worst = (field: 'packetLoss' | 'rtt' | 'jitter'): number => Math.max(...peers.map((peer) => peer[field]));
  const total = (field: 'audioKbps' | 'videoKbps' | 'bytesSent' | 'bytesReceived'): number => peers.reduce((sum, peer) => sum + peer[field], 0);
  const ladder = peers.map((peer) => peer.ladder).reduce(worseLevel);
  return { level: foldLevel(ladder), ladder, packetLoss: worst('packetLoss'), rtt: worst('rtt'), jitter: worst('jitter'), audioKbps: total('audioKbps'), videoKbps: total('videoKbps'), bytesSent: total('bytesSent'), bytesReceived: total('bytesReceived') };
}

export type VideoTier = LadderLevel | 'frozen' | 'suspended';

export type TierEncoding = { readonly active: boolean; readonly maxBitrate: number; readonly scaleResolutionDownBy: number; readonly maxFramerate: number };

/**
 * Les cinq paliers d'`applyVideoQuality` d'iOS (`VideoQualityLevel.target*`) :
 * 2,5 Mb/s 720p30 · 1,5 Mb/s 24 i/s · 800 kb/s 480p20 · 400 kb/s 360p15 · le
 * plancher `critical` (100 kb/s, 15 i/s, 360p) ; `frozen` est `survivalFrozenFPS`
 * au plancher `minVideoBitrate`. Hors des paliers bas, la taille n'est jamais
 * réduite d'office : l'encodeur (`balanced`) ne l'abaisse que si le débit l'y
 * oblige. Le profil de données (`call-data-profile.ts`) plafonne ensuite.
 */
export const TIER_ENCODING: Readonly<Record<VideoTier, TierEncoding>> = {
  excellent: { active: true, maxBitrate: 2_500_000, scaleResolutionDownBy: 1, maxFramerate: 30 },
  good: { active: true, maxBitrate: 1_500_000, scaleResolutionDownBy: 1, maxFramerate: 24 },
  fair: { active: true, maxBitrate: 800_000, scaleResolutionDownBy: 1.5, maxFramerate: 20 },
  poor: { active: true, maxBitrate: 400_000, scaleResolutionDownBy: 2, maxFramerate: 15 },
  critical: { active: true, maxBitrate: 100_000, scaleResolutionDownBy: 2, maxFramerate: 15 },
  frozen: { active: true, maxBitrate: 100_000, scaleResolutionDownBy: 2, maxFramerate: 2 },
  suspended: { active: false, maxBitrate: 100_000, scaleResolutionDownBy: 2, maxFramerate: 2 },
};

export type SteadyTier = LadderLevel;

const UPLINK_LOSS_STEP_DOWN = 10;

/**
 * Le palier que CE lien peut porter : le niveau EFFECTIF (RTT/perte et estimation de débit, `effectiveLevel`) ;
 * une perte montante de 10 % constatée par le pair sur MA vidéo en retire un cran (#19775). La latence fait
 * descendre l'image comme sur iOS (`VideoQualityLevel.from`) : l'exception web de #19775 est retirée (#24467).
 */
export function linkTier(signal: { readonly level: LadderLevel; readonly uplinkLoss: number | null }): SteadyTier {
  if ((signal.uplinkLoss ?? 0) < UPLINK_LOSS_STEP_DOWN) return signal.level;
  return LADDER_ORDER[Math.min(ladderRank(signal.level) + 1, LADDER_ORDER.length - 1)] ?? 'critical';
}

export type TierState = { readonly tier: SteadyTier; readonly pending: SteadyTier | null; readonly streak: number };

export const initialTierState = (): TierState => ({ tier: 'excellent', pending: null, streak: 0 });

const DOWN_CONFIRMATIONS = 2;
const UP_CONFIRMATIONS = 3;

/**
 * L'hystérésis du palier (#19775) : descendre après deux relevés concordants
 * (4 s), remonter après trois (6 s). Un relevé isolé ne fait pas clignoter la
 * netteté, et l'image ne remonte qu'une fois le lien vraiment revenu.
 */
export function stepTier(state: TierState, target: SteadyTier): TierState {
  if (target === state.tier) return { tier: state.tier, pending: null, streak: 0 };
  const streak = state.pending === target ? state.streak + 1 : 1;
  const needed = ladderRank(target) > ladderRank(state.tier) ? DOWN_CONFIRMATIONS : UP_CONFIRMATIONS;
  return streak >= needed ? { tier: target, pending: null, streak: 0 } : { tier: state.tier, pending: target, streak };
}

/** Sans hystérésis : un palier est un `setParameters`, sans renégociation — c'est la survie qui en porte une. */
export function appliedTier(level: LadderLevel, stage: SurvivalStage): VideoTier {
  return stage === 'sending' ? level : stage;
}

/** Le palier envoyé : la survie impose son plancher, sinon le palier stable du lien. */
export function sentTier(steady: SteadyTier, stage: SurvivalStage): VideoTier {
  return stage === 'sending' ? steady : stage;
}

export function encodingFor<T extends object>(encoding: T, tier: VideoTier): T & TierEncoding {
  return { ...encoding, ...TIER_ENCODING[tier] };
}
