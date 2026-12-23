import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { generateCompactConversationIdentifier } from '@meeshy/shared/utils/conversation-helpers';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import { FOUNDING_MEMBER_PERMISSIONS } from '../participantRights';
import { implicitConversationRegime } from './creationRegime';
import type { DirectPair } from './directPair';

export type CreateDirectConversationDeps = {
  readonly prisma: PrismaClient;
  readonly manager: { joinUserToConversationRoom(userId: string, conversationId: string): Promise<unknown> } | null | undefined;
  readonly report: (message: string, error: unknown) => void;
};

/**
 * `unspoken` : elle attend sa première ligne. `userId` en est le créateur et seul lui la voit (`emptyDirectVisibility`)
 * tant que personne n'y a parlé. `peerUnaware` (#26042) : l'autre n'en rejoint pas la room, et n'en apprend rien.
 */
export type DirectBirth = { readonly unspoken?: boolean; readonly peerUnaware?: boolean };

/**
 * Le tête-à-tête que la passerelle fait naître elle-même : une amitié acceptée (`friend-request-answer.ts`), ou un
 * Bring dont la paire n'a pas encore de conversation (#26042). L'appelant a déjà cherché celle qui existe.
 */
export async function createDirectConversation(
  deps: CreateDirectConversationDeps,
  { userId, peerId }: DirectPair,
  birth: DirectBirth = {},
): Promise<{ id: string; identifier: string; type: string }> {
  const select = { displayName: true, username: true, ...RECIPIENT_LANG_SELECT } as const;
  const [a, b] = await Promise.all([
    deps.prisma.user.findUnique({ where: { id: userId }, select }),
    deps.prisma.user.findUnique({ where: { id: peerId }, select }),
  ]);

  // #6080 — la table vient du site UNIQUE (`services/participantRights.ts`). Le littéral écrit ici fermait
  // `canSendVideos`/`canSendAudios`, ce que la garde de pièce jointe (#5151) lit comme un REFUS : deux amis ne
  // pouvaient s'envoyer ni vidéo, ni vocal, ni document dans le fil que leur amitié venait d'ouvrir.
  const permissions = { ...FOUNDING_MEMBER_PERMISSIONS };

  // 2026-11-01 — le serveur chiffre toujours au repos : ce fil naît `server`.
  const regime = await implicitConversationRegime(deps.prisma, { enabledBy: userId });

  const conversation = await deps.prisma.conversation.create({
    data: {
      ...regime,
      // Identifiant COMPACT (17 car.) : un identifiant public ne publie pas qui parle à qui.
      identifier: generateCompactConversationIdentifier(),
      type: 'direct',
      ...(birth.unspoken ? { firstMessageSentAt: null } : {}),
      participants: {
        create: [
          { userId, type: 'user', displayName: a?.displayName || a?.username || 'User', role: birth.unspoken ? 'creator' : 'member', language: recipientLanguage(a, 'fr'), permissions },
          { userId: peerId, type: 'user', displayName: b?.displayName || b?.username || 'User', role: 'member', language: recipientLanguage(b, 'fr'), permissions },
        ],
      },
    },
    select: { id: true, identifier: true, type: true },
  });

  // Rejoindre les sockets déjà connectés à la nouvelle room, sans quoi les deux
  // devraient se reconnecter pour recevoir `message:new`.
  for (const member of birth.peerUnaware ? [userId] : [userId, peerId]) {
    deps.manager?.joinUserToConversationRoom(member, conversation.id).catch((error: unknown) =>
      deps.report('Failed to auto-join member to new DM room:', error));
  }

  return conversation;
}
