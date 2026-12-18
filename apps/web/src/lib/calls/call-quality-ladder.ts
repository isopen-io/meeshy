import type { ConnectionQualityLevel } from '@meeshy/shared/types/video-call';

/**
 * **L'ÉCHELLE DE QUALITÉ D'UN LIEN, LA MÊME QU'iOS** (#24467) — `QualityThresholds`
 * et `VideoQualityLevel` (iOS) portés tels quels : cinq niveaux, des seuils de
 * latence et de perte mesurés pour le mobile long-courrier, la gigue qui plafonne
 * la voix. Pure, sans WebRTC ni DOM : c'est la table que la boucle de qualité lit
 * à la demande, hors du chunk du moteur. Un même relevé rend le même niveau, le
 * même palier et le même débit Opus sur les deux plateformes.
 *
 * Les bornes sont exclusives par le haut, comme `VideoQualityLevel.from` : un
 * relevé SUR la frontière reste dans le niveau le meilleur. `critical` est un
 * niveau d'encodage — l'utilisateur le voit « faible » (`foldLevel`), le fil
 * (`call:quality-report`) ne connaît que quatre niveaux.
 */

export type LadderLevel = 'excellent' | 'good' | 'fair' | 'poor' | 'critical';

export const LADDER_ORDER: readonly LadderLevel[] = ['excellent', 'good', 'fair', 'poor', 'critical'];

export const ladderRank = (level: LadderLevel): number => LADDER_ORDER.indexOf(level);

export const worseLevel = (a: LadderLevel, b: LadderLevel): LadderLevel => (ladderRank(b) > ladderRank(a) ? b : a);

/** Le niveau montré et envoyé à la passerelle : `critical` se range avec `poor` (le fil a quatre seaux). */
export const foldLevel = (level: LadderLevel): ConnectionQualityLevel => (level === 'critical' ? 'poor' : level);

/** `QualityThresholds` (iOS) — latences en ms, pertes en % (iOS les écrit en fraction). */
export const QUALITY_THRESHOLDS = {
  excellentRtt: 100,
  /** La borne de la voix : au-delà, Opus descend à son plancher. */
  goodRtt: 250,
  videoFairRtt: 300,
  videoPoorRtt: 500,
  /** 800 ms aller-retour ≈ 400 ms aller : la limite G.114 ; en deçà un lien intercontinental reste `poor`. */
  poorRtt: 800,
  excellentLoss: 1,
  videoFairLoss: 3,
  goodLoss: 5,
  poorLoss: 10,
  bweExcellentBps: 2_000_000,
  bweGoodBps: 1_000_000,
  bweFairBps: 400_000,
  bwePoorBps: 150_000,
  /** Le BWE ne contraint le niveau qu'une fois convergé (`CallReliabilityPolicy.bweWarmupSeconds`). */
  bweWarmupMs: 30_000,
  highJitterMs: 30,
  jitterTicksToCap: 2,
} as const;

const T = QUALITY_THRESHOLDS;

/** `VideoQualityLevel.from(rtt:packetLoss:)`. */
export function ladderLevel({ rtt, packetLoss }: { readonly rtt: number; readonly packetLoss: number }): LadderLevel {
  if (rtt > T.poorRtt || packetLoss > T.poorLoss) return 'critical';
  if (rtt > T.videoPoorRtt || packetLoss > T.goodLoss) return 'poor';
  if (rtt > T.videoFairRtt || packetLoss > T.videoFairLoss) return 'fair';
  if (rtt > T.excellentRtt || packetLoss > T.excellentLoss) return 'good';
  return 'excellent';
}

/** `VideoQualityLevel.from(availableOutgoingBitrateBps:)` : `0` (TWCC pas encore actif) se lit `critical`. */
export function bweLevel(bps: number): LadderLevel {
  if (bps >= T.bweExcellentBps) return 'excellent';
  if (bps >= T.bweGoodBps) return 'good';
  if (bps >= T.bweFairBps) return 'fair';
  if (bps >= T.bwePoorBps) return 'poor';
  return 'critical';
}

/**
 * `CallReliabilityPolicy.effectiveQualityLevel` : l'estimation de débit ne contraint le niveau que si la vidéo part
 * ET qu'elle a convergé — un appel audio reste à ~64 kb/s pour toujours et se lirait `poor` sur un lien sain.
 */
export function effectiveLevel({ heuristic, bwe, sendingVideo, sinceStartMs }: { readonly heuristic: LadderLevel; readonly bwe: LadderLevel | null; readonly sendingVideo: boolean; readonly sinceStartMs: number }): LadderLevel {
  if (!sendingVideo || sinceStartMs < T.bweWarmupMs || bwe === null) return heuristic;
  return worseLevel(heuristic, bwe);
}

export const AUDIO_LADDER_BPS = { max: 128_000, default: 64_000, min: 24_000 } as const;

/** Le palier de débit Opus de `adjustBitrate` (iOS) : le profil de données le plafonne ensuite. */
export function audioLadderBitrate({ rtt, packetLoss }: { readonly rtt: number; readonly packetLoss: number }): number {
  if (rtt <= T.excellentRtt && packetLoss <= T.excellentLoss) return AUDIO_LADDER_BPS.max;
  if (rtt <= T.goodRtt && packetLoss <= T.goodLoss) return AUDIO_LADDER_BPS.default;
  return AUDIO_LADDER_BPS.min;
}

export type JitterCap = { readonly streak: number; readonly capped: boolean };

export const initialJitterCap = (): JitterCap => ({ streak: 0, capped: false });

/**
 * `JitterBitrateCapTracker` (iOS) : deux relevés consécutifs au-dessus de 30 ms plafonnent la voix à son plancher ; le
 * premier relevé sous le seuil lève le plafond. Une rafale isolée ne fait pas vibrer l'encodeur.
 */
export function stepJitterCap(state: JitterCap, jitterMs: number): JitterCap {
  if (!(jitterMs > T.highJitterMs)) return initialJitterCap();
  const streak = state.streak + 1;
  return { streak, capped: streak >= T.jitterTicksToCap };
}
