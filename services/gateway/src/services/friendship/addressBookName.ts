import type { FastifyInstance } from 'fastify';
import { logError } from '../../utils/logger';
import { writeConversationPreferences } from '../conversationPreferencesSync';
import { directConversationIdsOf } from '../conversations/directPair';
import { aliasOf, cleanAlias, sameName } from './contactAlias';

type Paire = { readonly ownerId: string; readonly friendId: string; readonly conversationId: string; readonly unannounced: boolean };

async function nommerPour(fastify: FastifyInstance, { ownerId, friendId, conversationId, unannounced }: Paire): Promise<void> {
  const nom = await aliasOf(fastify.prisma, ownerId, friendId);
  if (nom === null) return;

  const [preference, profil] = await Promise.all([
    fastify.prisma.userConversationPreferences.findUnique({
      where: { userId_conversationId: { userId: ownerId, conversationId } },
      select: { customName: true },
    }),
    fastify.prisma.user.findUnique({ where: { id: friendId }, select: { displayName: true } }),
  ]);
  if (cleanAlias(preference?.customName) !== null) return;
  if (sameName(nom, profil?.displayName)) return;

  await writeConversationPreferences(fastify, { userId: ownerId, conversationId, data: { customName: nom }, unannounced });
}

/**
 * #21414, #21416 — une conversation directe qui naît s'affiche, pour chacun,
 * sous le nom personnel qu'il donne à l'autre (celui de SON carnet à la
 * réconciliation, ou celui qu'il a choisi depuis). C'est une préférence
 * (`customName`) : elle se renomme ensuite comme toute conversation, et un nom
 * déjà choisi n'est jamais écrasé. Un échec se journalise et ne défait rien.
 *
 * `notYetVisibleTo` nomme ceux pour qui la conversation ne se voit pas encore
 * (le pair d'un tête-à-tête sans premier message) : leur nom est écrit sans
 * être annoncé, et leur arrive avec la conversation.
 */
export async function nommerDepuisLeCarnet(
  fastify: FastifyInstance,
  { conversationId, userA, userB, notYetVisibleTo = [] }: {
    readonly conversationId: string; readonly userA: string; readonly userB: string; readonly notYetVisibleTo?: readonly string[];
  }
): Promise<void> {
  const paires: readonly Paire[] = [
    { ownerId: userA, friendId: userB, conversationId, unannounced: notYetVisibleTo.includes(userA) },
    { ownerId: userB, friendId: userA, conversationId, unannounced: notYetVisibleTo.includes(userB) },
  ];
  await Promise.all(paires.map((paire) =>
    nommerPour(fastify, paire).catch((error: unknown) =>
      logError(fastify.log, 'Error naming a direct conversation from the contact alias:', error))
  ));
}

/**
 * Un contact rapproché APRÈS l'amitié (#21416) : les tête-à-tête que le
 * propriétaire du carnet a déjà avec lui prennent le nom qui vient d'être posé,
 * sous les mêmes règles — un nom de conversation déjà choisi ne bouge pas.
 */
export async function nommerLesTeteATete(
  fastify: FastifyInstance,
  { ownerId, friendIds }: { readonly ownerId: string; readonly friendIds: readonly string[] }
): Promise<void> {
  await Promise.all(friendIds.map(async (friendId) => {
    try {
      const conversationIds = await directConversationIdsOf(fastify.prisma, { userId: ownerId, peerId: friendId });
      await Promise.all(conversationIds.map((conversationId) => nommerPour(fastify, { ownerId, friendId, conversationId, unannounced: false })));
    } catch (error) {
      logError(fastify.log, 'Error naming existing direct conversations from the contact alias:', error);
    }
  }));
}
