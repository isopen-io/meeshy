/**
 * #26050 — `bringSent` et `bringReplyTo` traversent les deux schémas socket et leur recopie ; malformés, ils ne refusent rien.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { SocketMessageSendSchema, SocketMessageSendWithAttachmentsSchema } from '../../../validation/socket-event-schemas';
import { sendProvenanceOf } from '../../../validation/send-provenance';

const BRING = '0123456789abcdef01234567';
const base = { conversationId: '507f1f77bcf86cd799439022', content: 'Bonjour', clientMessageId: 'cid_123e4567-e89b-42d3-a456-426614174000' };

describe.each([
  ['message:send', SocketMessageSendSchema, {}],
  ['message:send-with-attachments', SocketMessageSendWithAttachmentsSchema, { attachmentIds: ['507f1f77bcf86cd799439033'] }],
] as const)('%s', (_name, schema, extra) => {
  it.each(['bringSent', 'bringReplyTo'] as const)('%s arrive jusqu’à la requête', (field) => {
    const parsed = schema.parse({ ...base, ...extra, [field]: BRING });
    expect(sendProvenanceOf(parsed as never)).toMatchObject({ [field]: BRING });
  });

  it.each([[7], [null], [{}], ['x']])('%j ne refuse pas l’envoi', (value) => {
    expect(schema.safeParse({ ...base, ...extra, bringSent: value, bringReplyTo: value }).success).toBe(true);
  });
});
