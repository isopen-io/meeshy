import type { FastifyInstance } from 'fastify';
import { logError } from '../../utils/logger';
import { writeConversationPreferences } from '../conversationPreferencesSync';
import { aliasOf, cleanAlias } from './contactAlias';

const sameName = (a: string, b: string | null | undefined): boolean =>
  a.toLocaleLowerCase() === (cleanAlias(b) ?? '').toLocaleLowerCase();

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
