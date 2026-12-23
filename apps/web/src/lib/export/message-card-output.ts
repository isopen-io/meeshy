import { recordingMimeOf } from '@/lib/media/recording-codec';

import type { CardMedia } from './message-card-media';

/**
 * **CE QU'« IMAGER » PEUT RENDRE** (#8693) — la loi, pure et légère, que la
 * feuille lit AVANT d'enregistrer : une image toujours ; un contenu TEMPOREL
 * offre davantage. Une vidéo : Image · GIF · Vidéo. Un audio : Image · Vidéo —
 * jamais de GIF, qui est muet et ne dirait rien d'un son. Le moteur qui les
 * fabrique (`message-card-motion.ts`) n'est chargé qu'au choix d'un format animé.
 */

export const CARD_OUTPUTS = ['image', 'gif', 'video'] as const;
export type CardOutput = (typeof CARD_OUTPUTS)[number];

/**
 * Une carte qui DÉFILE (#18671) ou posée sur une VIDÉO choisie en fond
 * (#18672) offre aussi la vidéo, même sans média temporel.
 */
export function cardOutputsOf(media: readonly CardMedia[], living: { readonly scrolls: boolean; readonly backdropVideo: boolean } = { scrolls: false, backdropVideo: false }): readonly CardOutput[] {
  if (media.some((item) => item.kind === 'video')) return ['image', 'gif', 'video'];
  if (media.some((item) => item.kind === 'audio') || living.scrolls || living.backdropVideo) return ['image', 'video'];
  return ['image'];
}

/** Un GIF : dix images par seconde — sa durée est celle de l'extrait (`imager-clip.ts`), six secondes au plus. */
export const GIF_FPS = 10;

/** Le premier conteneur que l'enregistreur du navigateur sait écrire — la loi unique, MP4 d'abord (lu partout). */
export function pickRecorderType(isTypeSupported: (type: string) => boolean): string | null {
  return recordingMimeOf('video', isTypeSupported) ?? null;
}

export const extensionOfType = (type: string): 'mp4' | 'webm' | 'gif' | 'png' =>
  type.startsWith('video/mp4') ? 'mp4' : type.startsWith('video/webm') ? 'webm' : type === 'image/gif' ? 'gif' : 'png';
