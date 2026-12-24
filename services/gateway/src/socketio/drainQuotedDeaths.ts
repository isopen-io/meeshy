import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { QueuedMessagePayload } from '@meeshy/shared/types/delivery-queue';
import { readRepliesDeadForReader, type QueueReader, type QuoteCascadePrisma } from '../services/messaging/quoteCascade';
import { carriesMessageText } from './queuedEventContract';
import type { QueuedMessageFacts } from './queuedMessageFacts';

/** `quoted-message-died` : prouvé, rien à relire. `quote-unreadable` : ignorance, la conversation est à relire. */
export type DrainQuoteReason = 'quoted-message-died' | 'quote-unreadable';

export type DrainQuoteRefusal = { readonly entry: QueuedMessagePayload; readonly reason: DrainQuoteReason };

type Charge = Readonly<Record<string, unknown>>;

const recordOf = (value: unknown): Charge => (value !== null && typeof value === 'object' ? (value as Charge) : {});

/** Une charge `link-message` enveloppe son message ; les autres le sont. */
export const messageIn = (entry: QueuedMessagePayload): Charge => {
  const payload = recordOf(entry.payload);
  return entry.eventType === 'link-message' ? recordOf(payload['message']) : payload;
};

/** Ce qui porte un contenu sans être `content` ni une pièce : un scellement n'en laisse rien. */
const CARRIES_BESIDE_TEXT = ['metadata', 'location', 'sticker', 'encryptedContent', 'encryptedPayload'] as const;

/** Déjà scellée à l'enfilage (`withSealedQuote`) : elle dit la mort sans rien porter, elle part. */
const isSealed = (message: Charge, now: Date): boolean => {
  const { content, expiresAt, attachments } = message;
  if (CARRIES_BESIDE_TEXT.some((field) => message[field] != null)) return false;
  const deadline = expiresAt instanceof Date ? expiresAt : typeof expiresAt === 'string' ? new Date(expiresAt) : null;
  return content === '' && Array.isArray(attachments) && attachments.length === 0 && deadline !== null && deadline.getTime() <= now.getTime();
};

/** Ce que l'entrée cite : la ligne d'abord, la charge à défaut. `undefined` : rien ne permet de le dire. */
const citedBy = (entry: QueuedMessagePayload, facts: QueuedMessageFacts): string | null | undefined => {
  const row = facts.kind === 'read' ? facts.byId.get(entry.messageId) : undefined;
  if (row) return row.replyToId;
  const message = messageIn(entry);
  if (typeof message['replyToId'] === 'string') return message['replyToId'];
  if (facts.kind === 'read') return null;
  return 'content' in message ? null : undefined;
};

/**
 * #26183 — LE REJEU SUIT L'ÉCHÉANCE DU MESSAGE CITÉ.
 *
 * Une réponse mise en file quand le message cité vivait encore pour cet absent
 * attend jusqu'à 48 h. S'il est échu pour lui au retour, `GET …/messages` lui
 * refuse la réponse et le direct la lui scelle : la file ne la rejoue pas.
 *
 * Seules les entrées qui portent le TEXTE sont jugées, comme au plancher
 * d'historique ; un rappel ou une réaction passe. Une lecture qui ne prouve rien
 * retient les réponses, et elles seules : une réponse perdue se relit, un texte
 * servi ne se reprend pas.
 */
export async function dropQueuedRepliesDeadForReader(params: {
  readonly prisma: QuoteCascadePrisma & Pick<PrismaClient, 'participant'>;
  readonly reader: QueueReader;
  readonly entries: QueuedMessagePayload[];
  readonly facts: QueuedMessageFacts;
  readonly now?: Date;
}): Promise<{ readonly kept: QueuedMessagePayload[]; readonly refused: readonly DrainQuoteRefusal[] }> {
  const { prisma, reader, entries, facts, now = new Date() } = params;
  const cited = new Map(
    entries
      .filter((entry) => carriesMessageText(entry.eventType) && !isSealed(messageIn(entry), now))
      .map((entry) => [entry, citedBy(entry, facts)] as const)
      .filter(([, replyToId]) => replyToId !== null),
  );
  if (cited.size === 0) return { kept: entries, refused: [] };

  const replies = [...cited].flatMap(([entry, replyToId]) => (replyToId ? [{ id: entry.messageId, replyToId }] : []));
  const { dead, unproven } = await readRepliesDeadForReader(prisma, replies, reader, now);
  const reasonFor = (entry: QueuedMessagePayload): DrainQuoteReason | null => {
    if (!cited.has(entry)) return null;
    if (unproven.has(entry.messageId) || cited.get(entry) === undefined) return 'quote-unreadable';
    return dead.has(entry.messageId) ? 'quoted-message-died' : null;
  };
  return {
    kept: entries.filter((entry) => reasonFor(entry) === null),
    refused: entries.flatMap((entry) => {
      const reason = reasonFor(entry);
      return reason ? [{ entry, reason }] : [];
    }),
  };
}
