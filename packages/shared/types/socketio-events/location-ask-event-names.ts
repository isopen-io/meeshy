/**
 * Les noms de « TU ES OÙ ? » (#23174, #23175). Charges : `../location-ask.ts`.
 *
 * Audience : la room `user:<id>` du sollicité (`location:asked`) et du demandeur
 * (`location:ask-answered`) — jamais une room partagée.
 */

export const LOCATION_ASK_CLIENT_EVENTS = {
  /** « Tu es où ? » : demande visible, accompagnée de la position du demandeur quand elle part. */
  LOCATION_ASK: 'location:ask',
  /** La réponse (oui / non) du sollicité ; oui envoie sa position exacte une fois. */
  LOCATION_ASK_ANSWER: 'location:ask-answer',
} as const;

export const LOCATION_ASK_SERVER_EVENTS = {
  /** Au sollicité : X demande où tu es (avec la position de X quand elle est jointe). */
  LOCATION_ASKED: 'location:asked',
  /** Au demandeur : la réponse, et la position si c'est oui. */
  LOCATION_ASK_ANSWERED: 'location:ask-answered',
} as const;
