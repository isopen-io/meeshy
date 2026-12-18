import { MIN_SENDABLE_DURATION_MS } from '@/lib/view/use-recorder';

/**
 * LE VOCAL VIT DANS LA BANDE, ET LA LIGNE RESTE VIVANTE (#24424, § I de
 * `docs/product/barre-de-saisie-une-ligne/README.md`) — jumelle de `ComposerVoiceBandLaw` (iOS).
 *
 * Pendant une prise, la bande au-dessus du champ devient une onde en miroir autour du compteur : un point rouge tant
 * que le doigt tient le micro (I1), un ■ qui arrête et joint l'audio quand la prise est mains libres (I2, I7). La ligne
 * ne disparaît plus : (+) devient × et annule (I3), le champ reste libre (I4), la photo vient de la photothèque (I5)
 * et Envoyer emporte tout ensemble dès qu'il y a du texte ou une image (I6, I8).
 */

/** Ce que porte le compteur au centre. */
export type VoiceMark = 'dot' | 'stop';

/** Au-delà de ce temps tenu, relâcher ENVOIE ; en deçà, la prise continue mains libres (I1, I2). Le seuil de l'appui
 * long de l'application (`LONG_PRESS_MS`) : un toucher reste un toucher. */
export const VOICE_HOLD_MS = 350;
/** Glisser le doigt plus loin que cela hors du micro annule la prise (I1). */
export const VOICE_CANCEL_DISTANCE_PX = 72;

export const voiceMark = (fingerDown: boolean): VoiceMark => (fingerDown ? 'dot' : 'stop');

export type VoiceRelease = 'handsFree' | 'send' | 'cancel';

/** Ce que fait le doigt qui se lève : un toucher passe en mains libres, un maintien envoie — sauf sous la durée
 * minimale, où rien ne part (I11) ; un doigt parti trop loin a déjà annulé. */
export function voiceRelease(input: { readonly heldMs: number; readonly durationMs: number; readonly movedPx: number }): VoiceRelease {
  if (input.movedPx > VOICE_CANCEL_DISTANCE_PX) return 'cancel';
  if (input.heldMs < VOICE_HOLD_MS) return 'handsFree';
  return input.durationMs >= MIN_SENDABLE_DURATION_MS ? 'send' : 'cancel';
}

/** Le doigt qui glisse hors du micro annule (I1). */
export const voiceSlideCancels = (movedPx: number): boolean => movedPx > VOICE_CANCEL_DISTANCE_PX;

/** (+) devient × pendant la prise, et annule (I3). */
export const plusCancels = (recording: boolean): boolean => recording;

/** Envoyer paraît pendant la prise dès qu'il y a du texte ou une image (I6) — la prise seule ne suffit pas : relâcher
 * le micro ou toucher ■ sont ses chemins. */
export const sendsWhileRecording = (input: { readonly hasText: boolean; readonly pieces: number }): boolean => input.hasText || input.pieces > 0;

/** Pendant une prise, la caméra prendrait le micro : la photo vient de la photothèque (I5). */
export const photoDoor = (recording: boolean): 'camera' | 'library' => (recording ? 'library' : 'camera');

/** L'onde qu'on voit sous « Réduire les animations », ou avant le premier niveau (I11). */
export const VOICE_STILL_PROFILE: readonly number[] = [0.22, 0.4, 0.62, 0.48, 0.8, 0.56, 0.7, 0.36, 0.5, 0.28];

export function voiceLevels(live: readonly number[], reduceMotion: boolean): readonly number[] {
  return reduceMotion || live.length === 0 ? VOICE_STILL_PROFILE : live;
}

/** L'onde en MIROIR : le plus récent touche le compteur des deux côtés, le plus ancien part vers les bords (I1). */
export function mirroredLevels(levels: readonly number[]): { readonly leading: readonly number[]; readonly trailing: readonly number[] } {
  return { leading: levels, trailing: [...levels].reverse() };
}
