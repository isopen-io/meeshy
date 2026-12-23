/**
 * CE QUE LA PLAQUE D'AUTORISATION PORTE (#24380) — à part de `call-transcription-permission.ts`, que les réglages
 * lisent aussi : l'écran d'appel ne précharge pas un module partagé avec eux pour deux constantes.
 */

/** L'identifiant de la plaque : une seule demande à la fois, la reposer remplace ses mots. */
export const TRANSCRIPTION_PERMISSION_PLAQUE_ID = 'transcription.permission';

/** Le symbole de la plaque, celui d'iOS (`TranscriptionPermissionRoute.swift` : `captions.bubble`) ; `call-plaque-row.tsx` le dessine. */
export const TRANSCRIPTION_PERMISSION_SYMBOL = 'captions.bubble';
