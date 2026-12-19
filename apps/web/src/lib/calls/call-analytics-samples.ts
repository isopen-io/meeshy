import type { MediaQuality } from './call-analytics-stats';
import type { LimitationReason, Telemetry, TelemetrySample } from './call-analytics';

/**
 * **CE QUE LA BOUCLE DE QUALITÉ AJOUTE À L'ACCUMULATEUR** (#8047, #19876) — sortis de `call-analytics.ts` pour que le
 * moteur ne porte pas ce que seul son chunk de qualité (`engine-quality.ts`, `call_quality`) écrit. Aucune valeur
 * n'est importée de `call-analytics.ts` : ce module n'a le moteur pour dépendance ni en valeur, ni en chunk.
 */

const LIMITATION_REASONS = ['bandwidth', 'cpu', 'none', 'other'] as const satisfies readonly LimitationReason[];
const isLimitationReason = (reason: string | null): reason is LimitationReason => LIMITATION_REASONS.some((known) => known === reason);

export const markNetworkChange = (telemetry: Telemetry): Telemetry => ({ ...telemetry, networkTransitions: telemetry.networkTransitions + 1 });

export const withCodec = (telemetry: Telemetry, codec: string | null): Telemetry => (codec === null || codec === telemetry.codec ? telemetry : { ...telemetry, codec });

export function withSample(telemetry: Telemetry, sample: TelemetrySample): Telemetry {
  return {
    ...telemetry,
    samples: telemetry.samples + 1,
    rttSum: telemetry.rttSum + sample.rtt,
    lossSum: telemetry.lossSum + sample.packetLoss,
    maxLoss: Math.max(telemetry.maxLoss, sample.packetLoss),
    levels: { ...telemetry.levels, [sample.level]: telemetry.levels[sample.level] + 1 },
  };
}

const nonNegative = (value: number): number => (Number.isFinite(value) ? Math.max(value, 0) : 0);

/**
 * #19876 — un relevé média (`CallAnalyticsRecorder.recordMedia`, iOS) : les
 * compteurs cumulés de chaque pair relevé remplacent les siens, la gigue s'ajoute pour le MOS,
 * et chaque pair compte sa cause de limitation.
 */
export function withMedia(telemetry: Telemetry, peers: Readonly<Record<string, MediaQuality>>, jitterMs: number): Telemetry {
  const read = Object.values(peers);
  if (read.length === 0) return telemetry;
  const limitations = read.map((peer) => peer.qualityLimitationReason).filter(isLimitationReason).reduce((counts, reason) => ({ ...counts, [reason]: counts[reason] + 1 }), telemetry.limitations);
  return { ...telemetry, peers: { ...telemetry.peers, ...peers }, mediaSamples: telemetry.mediaSamples + 1, jitterSum: telemetry.jitterSum + nonNegative(jitterMs), limitations };
}
