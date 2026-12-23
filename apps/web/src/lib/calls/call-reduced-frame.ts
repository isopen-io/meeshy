import { cameraMirrored } from '@/lib/media/camera-mirror';

import { peerMicMuted, type CallStateIcon } from './call-state-icon';
import type { ActiveCall } from './call-store';
import { hasVideo, selfCameraShown, selfCameraStream } from './call-view';

/**
 * **CE QUE MONTRE L'APPEL RÉDUIT, ET RIEN D'AUTRE** (#24128 ; `CallReducedFrame.swift` d'iOS) — des
 * IMAGES : l'autre (sa vidéo, sinon son portrait, que la bulle tire de `remoteSource`), MA caméra en
 * incrustation quand elle tourne et seulement alors, l'icône de MON partage d'écran (son toucher propose
 * de l'arrêter), et le micro coupé de l'autre. Ni nom, ni durée, ni état du lien, ni mon micro (#24334,
 * iOS #24308) : le réseau se lit en plein écran et sur la pastille.
 */

/** La seule icône d'état de la vignette, prise au vocabulaire des icônes d'appel (#24129) : un seul nom accessible. */
export type ReducedState = Extract<CallStateIcon, 'peer-muted'>;

export type ReducedFrame = {
  readonly self: { readonly stream: MediaStream; readonly mirrored: boolean } | null;
  readonly sharing: boolean;
  readonly abnormal: ReducedState | null;
};

type FrameCall = Pick<ActiveCall, 'isGroup' | 'cameraOn' | 'facing' | 'screenSharing' | 'members' | 'localStream' | 'cameraPreview'>;

export function reducedFrameOf(call: FrameCall): ReducedFrame {
  const stream = selfCameraStream(call);
  const preview = (call.cameraPreview ?? null) !== null;
  return {
    self: selfCameraShown(call) && stream !== null && hasVideo(stream) ? { stream, mirrored: cameraMirrored({ facing: call.facing, role: 'preview', screen: call.screenSharing && !preview }) } : null,
    sharing: call.screenSharing,
    abnormal: peerMicMuted(call) ? 'peer-muted' : null,
  };
}
