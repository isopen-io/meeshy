import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { Message } from '@meeshy/shared/types/index';
import { attachmentForwardPreviewSelect, MESSAGE_ATTACHMENT_ORDER } from '../../services/attachments/attachmentIncludes';
import { hoistLocationOnto, sharedPlaceFromMetadata } from '../../services/location/sharedPlace';
import { resolveMentionedUsers } from '../../services/MentionService';
import { serveNewMessagePostReply } from '../../services/messaging/servedPostReply';
import { buildMessageNewPayload } from '../messageNewPayload';
import { serializeMessageAttachmentsForSocket } from '../serializeAttachmentForSocket';

/**
 * D'où vient un message transféré. Une lecture tombée ne retient jamais l'envoi : le message part sans sa provenance.
 * `metadata` est lue pour hisser le lieu d'un message géolocalisé.
 */
async function forwardParts(prisma: PrismaClient, message: Message) {
  if (!message.forwardedFromId) return {};
  const [source, conversation] = await Promise.all([
    prisma.message.findUnique({
      where: { id: message.forwardedFromId },
      select: {
        id: true, content: true, senderId: true, messageType: true, createdAt: true, metadata: true,
        sender: { select: { id: true, userId: true, displayName: true, avatar: true, type: true } },
        attachments: { select: attachmentForwardPreviewSelect, orderBy: MESSAGE_ATTACHMENT_ORDER, take: 1 },
      },
    }),
    message.forwardedFromConversationId
      ? prisma.conversation.findUnique({
          where: { id: message.forwardedFromConversationId },
          select: { id: true, title: true, identifier: true, type: true, avatar: true },
        })
      : Promise.resolve(null),
  ]).catch(() => [null, null] as const);
  return {
    ...(source ? { forwardedFrom: hoistLocationOnto(source as unknown as Record<string, unknown>) } : {}),
    ...(conversation ? { forwardedFromConversation: conversation } : {}),
  };
}

/** Les personnes que le texte nomme, avec leur nom. Une lecture tombée ne retient pas l'envoi. */
async function mentionParts(prisma: PrismaClient, message: Message) {
  if (!message.content) return {};
  const mentionedUsers = await resolveMentionedUsers(prisma, [message.content], { validated: message.validatedMentions ?? [] }).catch(() => []);
  return mentionedUsers.length > 0 ? { mentionedUsers } : {};
}

/** Les liens suivis du texte (`[{ url, token }]`) : le client ouvre `/l/<token>` en gardant l'adresse et son aperçu. */
function trackingParts(metadata: unknown): { readonly trackingLinks?: unknown[] } {
  if (!metadata || typeof metadata !== 'object') return {};
  const { trackingLinks } = metadata as { readonly trackingLinks?: unknown };
  return Array.isArray(trackingLinks) && trackingLinks.length > 0 ? { trackingLinks } : {};
}

/**
 * Le message cité, dans la réunion des deux formes que les clients lisaient selon le transport : la ligne telle que lue
 * et le nom de son auteur à plat. Ce que la citation a le droit de dire est décidé ensuite, une seule fois, par
 * `buildMessageNewPayload` (`servedQuotedMessage`).
 */
function quoteOf(message: Message, conversationId: string): unknown {
  const quoted = message.replyTo;
  if (!quoted) return quoted;
  const { sender } = quoted;
  return hoistLocationOnto({
    ...quoted,
    conversationId,
    originalLanguage: quoted.originalLanguage || 'fr',
    messageType: quoted.messageType || 'text',
    createdAt: quoted.createdAt || new Date(),
    sender: sender ? {
      ...sender,
      displayName: sender.nickname || sender.displayName,
      username: sender.user?.username,
      firstName: sender.user?.firstName || '',
      lastName: sender.user?.lastName || '',
    } : undefined,
  } as unknown as Record<string, unknown>);
}

/**
 * La charge de `message:new`, la même quel que soit le chemin d'envoi (#26466).
 *
 * Le socket et REST la composaient chacun de son côté : un transfert, une mention ou un lien suivi envoyés par REST
 * arrivaient incomplets jusqu'au rechargement. Type de retour INFÉRÉ : annoter large retirerait à l'émission son contrat.
 */
export async function buildNewMessagePayload(
  prisma: PrismaClient,
  message: Message,
  { conversationId, translations }: { readonly conversationId: string; readonly translations: unknown }
) {
  const [forward, postReply, mentions] = await Promise.all([
    forwardParts(prisma, message),
    // Le snapshot figé du post cité : la citation survit à l'expiration du post, pas à son retrait (#7950).
    serveNewMessagePostReply(prisma, message),
    mentionParts(prisma, message),
  ]);
  const place = sharedPlaceFromMetadata(message.metadata);
  return {
    ...buildMessageNewPayload(message, {
      conversationId,
      translations,
      attachments: serializeMessageAttachmentsForSocket(message.attachments),
      replyTo: quoteOf(message, conversationId),
    }),
    ...forward,
    ...postReply,
    ...mentions,
    ...trackingParts(message.metadata),
    ...(place ? { location: place } : {}),
  };
}
