/**
 * CE QUI COMPTE COMME UN MOT (#25440, cliquet de verbosité #17587).
 *
 * Un jeton séparé par des blancs est un mot, sauf s'il n'est fait QUE de
 * pictogrammes — émoji, teinte de peau, drapeau, jointure, sélecteur de
 * variante. Le badge d'humeur posé sur un avatar (#25403) est un dessin, pas
 * une phrase : le compter faisait rougir quatre vues qui n'avaient rien dit de
 * plus. Un chiffre, une lettre ou un signe lisible (« % », « # ») gardent leur
 * compte.
 *
 * Le motif est exporté pour être REJOUÉ dans la page (`capture-verbosity.mjs`
 * le passe à `page.evaluate` par sa source) : un seul site, côté Node et côté
 * navigateur.
 */
export const PICTOGRAM_TOKEN = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200d|\ufe0f|\u20e3)+$/u;

/**
 * Un texte écrit DANS un dessin — le niveau de batterie dans l'icône posée sur
 * l'avatar (#25403), un chiffre dans une médaille — est une partie de l'image,
 * comme son remplissage : ce sélecteur nomme ses hôtes.
 */
export const DRAWN_TEXT = 'svg';

export function countedWords(text) {
  return [...text.matchAll(/\S+/g)].filter((match) => !PICTOGRAM_TOKEN.test(match[0])).length;
}
