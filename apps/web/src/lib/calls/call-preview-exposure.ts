import type { ActiveCall } from './call-store';
import { INITIAL_PREVIEW_CONSENT } from './call-preview-consent';

/**
 * **CE QUE L'APPELÉ REÇOIT VRAIMENT** (#8796) — miroir d'iOS `CallPreviewExposure` : le libellé de
 * l'appelant ne dit que ce qui part. « Vous entend » exige que l'appelé ait activé le son (il
 * l'a dit par le canal de contrôle) et que le micro de l'aperçu soit ouvert, pas coupé pour
 * l'appel ; « vous voit », la caméra de l'aperçu sur un appel vidéo caméra allumée.
 */
export type CallPreviewExposure = 'nothing' | 'seen' | 'heard' | 'heardAndSeen';

export function previewExposure(call: Pick<ActiveCall, 'previewed' | 'previewConsent' | 'previewHeard' | 'media' | 'micMuted' | 'cameraOn'>): CallPreviewExposure {
  if (!call.previewed) return 'nothing';
  const consent = call.previewConsent ?? INITIAL_PREVIEW_CONSENT;
  const sees = consent.sendsVideo && call.media === 'video' && call.cameraOn;
  const hears = call.previewHeard === true && consent.sendsAudio && !call.micMuted;
  if (sees && hears) return 'heardAndSeen';
  if (hears) return 'heard';
  return sees ? 'seen' : 'nothing';
}

export const PREVIEW_EXPOSURE_KEY = { seen: 'call.preview.seenBy', heard: 'call.preview.heardBy', heardAndSeen: 'call.preview.heardAndSeenBy' } as const;
