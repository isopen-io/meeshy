import { z } from 'zod';
import type { BringSendLink } from '@meeshy/shared/types/bring';
import { forwardReferencesOf } from './forwarded-attachments.js';

/**
 * #21177 — l'origine du texte, déclarée UNE fois pour les trois transports
 * d'envoi (REST, socket texte, socket pièces jointes) : un champ absent d'un
 * schéma `z.object` y serait strippé en silence.
 *
 * `z.unknown()` et jamais `z.enum` : une valeur qu'un client FUTUR connaîtra
 * ne doit pas rendre 400 à ce serveur. La valeur est jugée à l'écriture
 * (`resolveMessageOrigin`), où l'inconnu vaut « aucune origine ».
 */
export const SEND_ORIGIN_SHAPE = {
  origin: z.unknown().optional(),
  // #26050 — le Bring que le message porte (`BringSendLink`), jugé à l'écriture (`services/bring/bringSendLink.ts`).
  bringSent: z.unknown().optional(),
  bringReplyTo: z.unknown().optional(),
};

/**
 * La provenance d'un envoi socket validé — références de transfert, origine
 * déclarée et Bring nommé — recopiée en BLOC par les deux chemins socket.
 */
export const sendProvenanceOf = (validated: {
  readonly forwardedFromId?: string;
  readonly forwardedFromConversationId?: string;
  readonly forwardedAttachmentIds?: readonly string[];
  readonly origin?: unknown;
} & BringSendLink) => ({
  ...forwardReferencesOf(validated),
  origin: validated.origin,
  ...(validated.bringSent === undefined ? {} : { bringSent: validated.bringSent }),
  ...(validated.bringReplyTo === undefined ? {} : { bringReplyTo: validated.bringReplyTo }),
});
