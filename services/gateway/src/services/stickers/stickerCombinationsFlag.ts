/**
 * LE DRAPEAU DU DÉPÔT DE COMBINAISONS (#22861) — le SEUL site qui lit `STICKER_PACK_COMBINATIONS_ENABLED`.
 *
 * Fermé par défaut. La passerelle sait juger et garder les combinaisons qu'un
 * pack déclare, et les rend au modérateur avec le pack. Mais l'écran de
 * relecture ne les MONTRE pas encore : un modérateur approuverait un sticker
 * entier sans savoir qu'il s'affichera, signé de deux personnes, à la place de
 * ce qu'elles ont envoyé. Le drapeau s'ouvre quand la relecture montre les
 * combinaisons (#22935). Fermé, une proposition qui en déclare est refusée, et
 * rien n'est gardé ; un pack sans combinaison se propose comme avant.
 */
export const stickerPackCombinationsEnabled = (): boolean => process.env.STICKER_PACK_COMBINATIONS_ENABLED === 'true';
