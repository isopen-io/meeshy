/**
 * LE DRAPEAU DU DÉPÔT DE FILMS (#22860) — le SEUL site qui lit `STICKER_PACK_FILMS_ENABLED`.
 *
 * Fermé par défaut. La passerelle sait juger, réécrire et garder le film d'un
 * sticker déposé, mais la relecture ne le JOUE pas encore : un modérateur ne
 * voit que l'affiche, et approuverait un film que personne n'a regardé, public
 * et immuable ensuite. Le drapeau s'ouvre quand la relecture joue le film
 * (#22935). Fermé, une proposition qui nomme un film est refusée, et rien
 * n'est gardé ; un pack sans film se propose comme avant.
 */
export const stickerPackFilmsEnabled = (): boolean => process.env.STICKER_PACK_FILMS_ENABLED === 'true';
