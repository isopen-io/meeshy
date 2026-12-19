import type { ActiveCall } from './call-store';
import { INITIAL_PREVIEW_CONSENT } from './call-preview-consent';

/**
 * **CE QUE L'APPELÉ REÇOIT VRAIMENT** (#8796) — miroir d'iOS `CallPreviewExposure` : le libellé de
 * l'appelant ne dit que ce qui part. Le micro coupé pour l'appel ne s'entend pas, la caméra
 * s'entend d'un appel vidéo dont la caméra est allumée.
 */
export type CallPreviewExposure = 'nothing' | 'seen' | 'heard' | 'heardAndSeen';

export function previewExposure(call: Pick<ActiveCall, 'previewed' | 'previewConsent' | 'media' | 'micMuted' | 'cameraOn'>): CallPreviewExposure {
  if (!call.previewed) return 'nothing';
  const consent = call.previewConsent ?? INITIAL_PREVIEW_CONSENT;
  const sees = consent.sendsVideo && call.media === 'video' && call.cameraOn;
  const hears = consent.sendsAudio && !call.micMuted;
  if (sees && hears) return 'heardAndSeen';
  if (hears) return 'heard';
  return sees ? 'seen' : 'nothing';
}

export const PREVIEW_EXPOSURE_KEY = { seen: 'call.preview.seenBy', heard: 'call.preview.heardBy', heardAndSeen: 'call.preview.heardAndSeenBy' } as const;
