import type { NetworkConnection } from '../device/capability-tier';

import type { OpusShape } from './call-opus-sdp';
import { audioLadderBitrate, AUDIO_LADDER_BPS, ladderRank, type LadderLevel } from './call-quality-ladder';
import type { TierEncoding } from './call-quality';

/**
 * **CE QU'UN APPEL A LE DROIT DE DÉPENSER** (#8697, #24467) — une table pure, celle de
 * `CallDataProfile` (iOS) : Opus 32 kb/s en Wi-Fi, 24 en cellulaire, 20 en économie de
 * données, 16 sur un réseau dégradé ; vidéo 1,5 Mb/s, 600 kb/s, 250 kb/s, 150 kb/s. Le
 * profil de BASE vient de ce que l'appareil annonce (`type` et `saveData`, lus par
 * `device/capability-tier.ts`) ; sans rien d'annoncé, c'est du Wi-Fi. `effectiveType`
 * n'en décide pas (#19775) : Chrome le déduit de la latence HTTP.
 *
 * Le profil PLAFONNE le palier de qualité et ne le relève jamais. Un lien `poor` ou
 * `critical` bascule sur `degraded` quel que soit le chemin ; seul un lien `good` ou
 * mieux le lève (un relevé `fair` garde le profil courant : l'encodeur ne clignote
 * pas sur la frontière) — `resolveDataProfile`, la même règle qu'iOS.
 */

export type DataProfile = 'wifi' | 'cellular' | 'economy' | 'degraded';

/** Ce que l'appareil annonce : les trois profils de chemin ; `degraded` ne se déduit que d'un lien. */
export type PathProfile = Exclude<DataProfile, 'degraded'>;

export type ConnectionInfo = NetworkConnection;

export type ProfileBudget = {
  readonly audioBitrate: number;
  readonly videoBitrate: number;
  readonly maxFramerate: number;
  readonly scaleResolutionDownBy: number;
  readonly degradationPreference: RTCDegradationPreference;
};

export const DEGRADED_AUDIO_BITRATE = 16_000;

export const DATA_PROFILES: Readonly<Record<DataProfile, ProfileBudget>> = {
  wifi: { audioBitrate: 32_000, videoBitrate: 1_500_000, maxFramerate: 30, scaleResolutionDownBy: 1, degradationPreference: 'maintain-framerate' },
  cellular: { audioBitrate: 24_000, videoBitrate: 600_000, maxFramerate: 24, scaleResolutionDownBy: 1.5, degradationPreference: 'maintain-framerate' },
  economy: { audioBitrate: 20_000, videoBitrate: 250_000, maxFramerate: 15, scaleResolutionDownBy: 2, degradationPreference: 'maintain-resolution' },
  degraded: { audioBitrate: DEGRADED_AUDIO_BITRATE, videoBitrate: 150_000, maxFramerate: 15, scaleResolutionDownBy: 2, degradationPreference: 'maintain-resolution' },
};

export function dataProfileOf(info: ConnectionInfo | null): PathProfile {
  if (info === null) return 'wifi';
  if (info.saveData === true) return 'economy';
  return info.type === 'cellular' ? 'cellular' : 'wifi';
}

/** `CallDataProfile.resolve(path:heuristic:current:)` (iOS) ; `heuristic` est le niveau RTT/perte, jamais l'estimation de débit. */
export function resolveDataProfile({ path, heuristic, current }: { readonly path: PathProfile; readonly heuristic: LadderLevel; readonly current: DataProfile }): DataProfile {
  if (ladderRank(heuristic) >= ladderRank('poor')) return 'degraded';
  if (current === 'degraded' && ladderRank(heuristic) > ladderRank('good')) return 'degraded';
  return path;
}

/**
 * Le profil d'une description locale (offre, réponse, redémarrage ICE) : `degraded` tant que la boucle le tient, sinon
 * le chemin lu à l'instant — `P2PWebRTCClient.applyDataProfile` (iOS) : le pair est prié d'envoyer la voix dégradée.
 */
export function negotiatedProfile({ path, live }: { readonly path: PathProfile; readonly live: DataProfile | undefined }): DataProfile {
  return live === 'degraded' ? live : path;
}

/**
 * Le débit Opus : le palier du lien (128/64/24 kb/s, `audioLadderBitrate`) que la gigue soutenue ramène au plancher
 * (`JitterBitrateCapTracker`), plafonné par le profil — `adjustBitrate` (iOS).
 */
export function audioBitrateFor(profile: DataProfile, link: { readonly rtt: number; readonly packetLoss: number; readonly jitterCapped?: boolean }): number {
  const ladder = link.jitterCapped === true ? AUDIO_LADDER_BPS.min : audioLadderBitrate(link);
  return Math.min(DATA_PROFILES[profile].audioBitrate, ladder);
}

export function profiledEncoding(tier: TierEncoding, profile: DataProfile): TierEncoding {
  const budget = DATA_PROFILES[profile];
  return {
    active: tier.active,
    maxBitrate: Math.min(tier.maxBitrate, budget.videoBitrate),
    scaleResolutionDownBy: Math.max(tier.scaleResolutionDownBy, budget.scaleResolutionDownBy),
    maxFramerate: Math.min(tier.maxFramerate, budget.maxFramerate),
  };
}

export function opusShapeFor(profile: DataProfile): OpusShape {
  const maxAverageBitrate = DATA_PROFILES[profile].audioBitrate;
  return profile === 'economy' ? { maxAverageBitrate, maxPlaybackRate: 16_000 } : { maxAverageBitrate };
}

type Bound = { readonly ideal: number; readonly max: number };

export type CaptureShape = { readonly width: Bound; readonly height: Bound; readonly frameRate: Bound; readonly aspectRatio: { readonly ideal: number } };

const CAPTURE: Readonly<Record<DataProfile, readonly [number, number, number]>> = {
  wifi: [1280, 720, 30],
  cellular: [1280, 720, 30],
  economy: [1280, 720, 15],
  degraded: [1280, 720, 15],
};

/**
 * La caméra ne capture jamais plus que ce que l'encodeur enverra : 720p au plus,
 * 15 à 30 images par seconde, en 16:9 (#19775). Le cellulaire, l'économie et le
 * dégradé capturent en 720p : c'est l'encodeur qui descend (`scaleResolutionDownBy`, 1,5 ou 2) — capturer
 * plus petit ET réduire à l'encodage rendrait une image de 320×180. Le cellulaire capture comme le
 * Wi-Fi : c'est l'encodeur qui descend, et l'image remonte d'elle-même quand le
 * lien le permet, sans rouvrir la caméra. Une capture 4:3 remplissait la scène
 * en `cover`, recadrée puis agrandie : flou garanti.
 */
export function captureShape(profile: DataProfile): CaptureShape {
  const [width, height, frameRate] = CAPTURE[profile];
  return { width: { ideal: width, max: 1280 }, height: { ideal: height, max: 720 }, frameRate: { ideal: frameRate, max: 30 }, aspectRatio: { ideal: 16 / 9 } };
}

export { browserConnection } from '../device/capability-tier';
