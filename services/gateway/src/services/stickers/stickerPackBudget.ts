/**
 * CE QU'UNE PROPOSITION DE PACK PEUT COÛTER À LA PASSERELLE (#23144), quel que soit son nombre de stickers.
 *
 * Un pack porte jusqu'à 1 000 items (`STICKER_PACK_LIMITS.maxItems`), Meeshy comme les tiers : ce plafond dit
 * ce qu'un pack CONTIENT, jamais ce qu'une proposition fait travailler. Quand il est passé de 120 à 1 000,
 * une proposition pouvait, sans rien envoyer de plus lourd, faire décoder huit fois plus de pixels et faire
 * garder puis écrire des images qu'un ré-encodage gonfle : une petite animation de 6 Ko en ressort à près de
 * 2 Mo. Trois budgets bornent donc une proposition entière :
 *
 * - `receivedBytes`, les octets REÇUS, films compris ;
 * - `storedBytes`, les octets des images GARDÉES, comptés dès la sortie de la porte : la proposition
 *   s'arrête à la première image qui fait dépasser, et une proposition ne fait jamais garder ni écrire plus
 *   qu'elle ne peut apporter. Les films ont leur propre borne (`maxFilmsBytes`) ;
 * - `decodedPixels`, les pixels à DÉCODER, lus dans l'en-tête de chaque image avant d'en décoder une seule :
 *   ceux de 120 stickers au plus grand que la porte décode, le pire qu'une proposition pouvait coûter quand
 *   un pack en comptait 120.
 */
import { STICKER_MAX_INPUT_PIXELS } from './stickerImage';

export const STICKER_PACK_SUBMISSION_BUDGET = {
  receivedBytes: 60 * 1024 * 1024,
  storedBytes: 60 * 1024 * 1024,
  decodedPixels: 120 * STICKER_MAX_INPUT_PIXELS,
} as const;
