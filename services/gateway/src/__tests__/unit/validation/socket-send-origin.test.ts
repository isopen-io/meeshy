/**
 * #21177 — l'origine déclarée traverse les DEUX schémas socket d'envoi :
 * `z.object` strippe en silence un champ non déclaré. Une valeur inconnue
 * n'est jamais un refus — un client futur ne doit pas tomber en erreur.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { SocketMessageSendSchema, SocketMessageSendWithAttachmentsSchema } from '../../../validation/socket-event-schemas';
import { sendProvenanceOf } from '../../../validation/send-provenance';

const CID = 'cid_123e4567-e89b-42d3-a456-426614174000';
const PIECE = '507f1f77bcf86cd799439033';
const CONV = '507f1f77bcf86cd799439022';
const SOURCE = '507f1f77bcf86cd799439011';

const SCHEMAS = [
  ['message:send', SocketMessageSendSchema, {}],
  ['message:send-with-attachments', SocketMessageSendWithAttachmentsSchema, { attachmentIds: [PIECE] }],
] as const;

describe.each(SCHEMAS)('%s — origin', (_name, schema, extra) => {
  const base = { conversationId: CONV, content: 'Bonjour', clientMessageId: CID, ...extra };

  it('garde l’origine déclarée', () => {
    const parsed = schema.safeParse({ ...base, origin: 'pasted' });
    expect(parsed.success && (parsed.data as { origin?: unknown }).origin).toBe('pasted');
  });

  it('accepte une valeur inconnue, que la passerelle ignorera', () => {
    expect(schema.safeParse({ ...base, origin: 'hologram' }).success).toBe(true);
    expect(schema.safeParse({ ...base, origin: 7 }).success).toBe(true);
  });

  it('reste facultatif — un ancien client ne l’envoie pas', () => {
    expect(schema.safeParse(base).success).toBe(true);
  });
});

describe('sendProvenanceOf — transfert et origine voyagent en bloc', () => {
  it('recopie les références de transfert et l’origine', () => {
    expect(sendProvenanceOf({ forwardedFromId: SOURCE, origin: 'typed' })).toEqual({
      forwardedFromId: SOURCE,
      forwardedFromConversationId: undefined,
      forwardedAttachmentIds: undefined,
      origin: 'typed',
    });
  });
});
