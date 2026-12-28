/**
 * Les bornes de lecture d'une image. Ses blocs se lisent dans le processus qui
 * sert tout le monde : leur nombre est donc borné, très au-dessus de ce qu'un
 * appareil écrit. Au-delà, l'image est REFUSÉE. Elle n'est ni tronquée en
 * silence, ni gardée telle quelle : ses métadonnées partiraient avec elle.
 */
import { UnsupportedMediaTypeError } from '../../../errors/custom-errors';

export class ImageStructureLimitError extends UnsupportedMediaTypeError {
  constructor(what: string, max: number) {
    super(`Image refusée : plus de ${max} ${what}`);
  }
}

export function assertWithinLimit(count: number, max: number, what: string): void {
  if (count > max) throw new ImageStructureLimitError(what, max);
}
