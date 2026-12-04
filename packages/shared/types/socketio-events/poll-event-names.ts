/**
 * Les noms du SONDAGE DANS UN MESSAGE (#12638). Charges : `../poll.ts`.
 *
 * Audience : la room de la conversation (`ROOMS.conversation(id)`). Aucun
 * événement montant : on vote par `PUT /conversations/:id/messages/:messageId/poll/vote`.
 *
 * Émis par `services/gateway/src/services/polls/pollService.ts`.
 */

export const POLL_SERVER_EVENTS = {
  /** Un vote a été posé, changé ou retiré : les décomptes après le geste. */
  POLL_VOTED: 'poll:voted',
  /** Le sondage est fermé (échéance passée ou fermeture par son auteur) : les décomptes définitifs. */
  POLL_CLOSED: 'poll:closed',
} as const;
