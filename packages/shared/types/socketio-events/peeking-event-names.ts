/**
 * « Épie la conversation » (#26255) : quelqu'un en regarde le contenu SANS
 * l'ouvrir (aperçu d'appui long, bannière tirée vers le bas). Les autres
 * membres voient 👀 sur l'avatar de la conversation tant que ça dure.
 *
 * Des noms NEUFS, jamais un champ de `viewing:start` : une version livrée qui
 * ne connaît pas l'épiage afficherait « est dans la conversation » ; elle
 * ignore un événement qu'elle n'écoute pas.
 *
 * À part pour la raison de `viewing-event-names.ts` (#9966) : le web lit ces
 * noms dès sa première peinture, sans tirer la carte entière.
 */

export const PEEKING_SERVER_EVENTS = {
  /** Un pair épie la conversation, ou l'épie encore (renouvellement) — `PeekingEvent`. */
  PEEKING_START: 'peeking:start',
  /** Un pair n'épie plus : aperçu fermé, conversation ouverte, départ, silence — `PeekingEvent`. */
  PEEKING_STOP: 'peeking:stop',
  /** À la connexion, une fois par conversation épiée : la liste COMPLÈTE — `PeekingSnapshotEvent`. */
  PEEKING_SNAPSHOT: 'peeking:snapshot',
} as const;

export const PEEKING_CLIENT_EVENTS = {
  /** L'aperçu est à l'écran ; réémis toutes les `PEEKING_TIMING.renewMs` tant qu'il y reste. */
  PEEKING_START: 'peeking:start',
  /** L'aperçu s'est fermé. */
  PEEKING_STOP: 'peeking:stop',
} as const;

/** Les quatre délais du contrat, en millisecondes. Miroirs clients : ces valeurs, à l'identique. */
export const PEEKING_TIMING = {
  /** L'épieur réémet `peeking:start` à ce pas. */
  renewMs: 10_000,
  /** La passerelle relaie un renouvellement au plus une fois par ce pas. */
  relayMs: 15_000,
  /** La passerelle éteint un épiage muet depuis ce délai. */
  serverExpiryMs: 30_000,
  /** Un client efface un épiage dont il n'a plus de nouvelle depuis ce délai. */
  clientExpiryMs: 45_000,
} as const;
