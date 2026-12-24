import { contentDisappears } from './sealMessageAttachments';
import { queuedEventSealsAtRest } from './serverAtRest';

/** Ce que `manualAudioRegime` lit du message porteur : son mode, celui de sa conversation, et de quoi savoir s'il disparaît. */
export const MANUAL_AUDIO_REGIME_SELECT = {
  encryptionMode: true,
  isViewOnce: true,
  isBlurred: true,
  effectFlags: true,
  expiresAt: true,
  ephemeralDuration: true,
  conversation: { select: { encryptionMode: true } },
} as const;

/**
 * #21818 — le régime d'une transcription ou d'une traduction audio DEMANDÉE,
 * le même que celui du traitement automatique (`MessageProcessor`) : le
 * translator ne garde rien, cache ni journal, d'un vocal chiffré au repos ou
 * destiné à disparaître. Sans porteur lu, la tâche est protégée : le traducteur
 * travaille alors sans cache, et rien d'autre ne change.
 */
export const manualAudioRegime = (
  message: Parameters<typeof queuedEventSealsAtRest>[0] | null | undefined,
): { readonly atRest?: true } =>
  !message || queuedEventSealsAtRest(message) || contentDisappears(message) ? { atRest: true } : {};
