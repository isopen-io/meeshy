/**
 * Plafonds de durée d'un enregistrement fait DANS l'application (#21184).
 *
 * Seuls la voix (vocal du fil, talkie, messagerie d'appel manqué) et la vidéo
 * capturée sont plafonnés ; un fichier choisi ou collé n'a pas de durée
 * maximale, la taille seule s'applique (`upload-limits.ts`). Le client arrête
 * l'enregistrement au plafond (compte à rebours sur les dix dernières
 * secondes) ; la passerelle ne refuse rien, elle TRACE un dépassement au-delà
 * de la marge d'encodage.
 */
import type { AttachmentType } from './attachment-type.js';
import type { AudioKind, ContentOrigin } from './content-origin.js';

export const VOICE_RECORDING_MAX_MS = 75_000;
export const CAPTURED_VIDEO_MAX_MS = 300_000;
export const CAPTURE_COUNTDOWN_MS = 10_000;
export const CAPTURE_LIMIT_TOLERANCE_MS = 1_000;

const VOICE_KINDS: readonly AudioKind[] = ['voice', 'talkie', 'voicemail'];

export type CaptureLimitInput = {
  readonly attachmentType: AttachmentType | string;
  readonly audioKind: AudioKind | null | undefined;
  readonly origin: ContentOrigin | null | undefined;
};

export const captureLimitFor = ({ attachmentType, audioKind, origin }: CaptureLimitInput): number | null => {
  if (attachmentType === 'audio' && audioKind != null && VOICE_KINDS.includes(audioKind)) {
    return VOICE_RECORDING_MAX_MS;
  }
  if (attachmentType === 'video' && origin === 'captured') return CAPTURED_VIDEO_MAX_MS;
  return null;
};

export const isOverCaptureLimit = (durationMs: number, limitMs: number | null): boolean =>
  limitMs != null && durationMs > limitMs + CAPTURE_LIMIT_TOLERANCE_MS;
