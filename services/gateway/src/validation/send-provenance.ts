import { z } from 'zod';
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
};

/**
 * La provenance d'un envoi socket validé — références de transfert et origine
 * déclarée — recopiée en BLOC par les deux chemins socket.
 */
export const sendProvenanceOf = (validated: {
  readonly forwardedFromId?: string;
  readonly forwardedFromConversationId?: string;
  readonly forwardedAttachmentIds?: readonly string[];
  readonly origin?: unknown;
}) => ({
  ...forwardReferencesOf(validated),
  origin: validated.origin,
});
