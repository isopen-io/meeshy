import { cameraMirrored } from '@/lib/media/camera-mirror';

import { peerMicMuted, type CallStateIcon } from './call-state-icon';
import type { ActiveCall } from './call-store';
import { hasVideo, selfCameraShown, selfCameraStream } from './call-view';

/**
 * **CE QUE MONTRE L'APPEL RÉDUIT, ET RIEN D'AUTRE** (#24128, directive porteur du 2026-12-16 ;
 * `CallReducedFrame.swift` d'iOS) — des IMAGES : l'autre (sa vidéo, sinon son portrait, que la
 * bulle tire de `remoteSource`), MA caméra en incrustation quand elle tourne et seulement alors,
 * l'icône de MON partage d'écran (son toucher propose de l'arrêter), et UNE icône d'état anormal,
 * la plus grave. Ni nom, ni durée.
 *
 * iOS s'arrête au micro de l'autre ; le web dit aussi MON micro coupé, en dernier : la directive
 * du 2026-12-16 le compte parmi les états anormaux, et la pastille de l'écran d'appel le dit déjà.
 */

/** Une icône d'état de l'appel (`CallStateIcon`, un seul vocabulaire et un seul nom accessible, #24129) — le serveur perdu excepté : la vignette ne le dit pas. */
export type ReducedState = Exclude<CallStateIcon, 'signaling-degraded'>;

export type ReducedFrame = {
  readonly self: { readonly stream: MediaStream; readonly mirrored: boolean } | null;
  readonly sharing: boolean;
  readonly abnormal: ReducedState | null;
};

type FrameCall = Pick<ActiveCall, 'isGroup' | 'phase' | 'micMuted' | 'cameraOn' | 'facing' | 'screenSharing' | 'members' | 'localStream' | 'cameraPreview' | 'quality'>;

function abnormalOf(call: FrameCall, online: boolean): ReducedState | null {
  if (call.phase.kind === 'reconnecting') return 'reconnecting';
  if (!online) return 'offline';
  if (call.quality?.level === 'poor' || Object.values(call.members).some((member) => member.weakNetwork)) return 'weak-network';
  if (peerMicMuted(call)) return 'peer-muted';
  return call.micMuted ? 'mic-muted' : null;
}

/** `online` : `navigator.onLine`, dont seul le `false` est fiable — il dit une coupure certaine. */
export function reducedFrameOf(call: FrameCall, online: boolean): ReducedFrame {
  const stream = selfCameraStream(call);
  const preview = (call.cameraPreview ?? null) !== null;
  return {
    self: selfCameraShown(call) && stream !== null && hasVideo(stream) ? { stream, mirrored: cameraMirrored({ facing: call.facing, role: 'preview', screen: call.screenSharing && !preview }) } : null,
    sharing: call.screenSharing,
    abnormal: abnormalOf(call, online),
  };
}
