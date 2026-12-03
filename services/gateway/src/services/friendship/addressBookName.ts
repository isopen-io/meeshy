import type { FastifyInstance } from 'fastify';
import { logError } from '../../utils/logger';
import { writeConversationPreferences } from '../conversationPreferencesSync';

export const ADDRESS_BOOK_NAME_MAX = 80;

const FICHES_LUES = 5;

const nettoyer = (brut: string | null | undefined): string | null => {
  const net = (brut ?? '').replace(/\s+/g, ' ').trim();
  return net.length > 0 ? net.slice(0, ADDRESS_BOOK_NAME_MAX) : null;
};

const memeNom = (a: string, b: string | null | undefined): boolean =>
  a.toLocaleLowerCase() === (nettoyer(b) ?? '').toLocaleLowerCase();

type Paire = { readonly ownerId: string; readonly friendId: string; readonly conversationId: string };

async function nomDuCarnet(fastify: FastifyInstance, { ownerId, friendId }: Paire): Promise<string | null> {
  const fiches = await fastify.prisma.userContact.findMany({
    where: { ownerId, matchedUserId: friendId },
    orderBy: { updatedAt: 'desc' },
    take: FICHES_LUES,
    select: { displayName: true },
  });
  return fiches.map((fiche) => nettoyer(fiche.displayName)).find((nom): nom is string => nom !== null) ?? null;
}

async function nommerPour(fastify: FastifyInstance, paire: Paire): Promise<void> {
  const nom = await nomDuCarnet(fastify, paire);
  if (nom === null) return;

  const { ownerId, friendId, conversationId } = paire;
  const [preference, profil] = await Promise.all([
    fastify.prisma.userConversationPreferences.findUnique({
      where: { userId_conversationId: { userId: ownerId, conversationId } },
      select: { customName: true },
    }),
    fastify.prisma.user.findUnique({ where: { id: friendId }, select: { displayName: true } }),
  ]);
  if (nettoyer(preference?.customName) !== null) return;
  if (memeNom(nom, profil?.displayName)) return;

  await writeConversationPreferences(fastify, { userId: ownerId, conversationId, data: { customName: nom } });
}

/**
 * #21414 — à la naissance d'une amitié, chacun voit la conversation sous le
 * nom qu'il a donné à l'autre dans SON carnet d'adresses. Le nom est une
 * préférence personnelle (`customName`) : il se renomme ensuite comme toute
 * conversation, et un nom déjà choisi n'est jamais écrasé. Un échec se
 * journalise et ne défait rien.
 */
export async function nommerDepuisLeCarnet(
  fastify: FastifyInstance,
  { conversationId, userA, userB }: { readonly conversationId: string; readonly userA: string; readonly userB: string }
): Promise<void> {
  const paires: readonly Paire[] = [
    { ownerId: userA, friendId: userB, conversationId },
    { ownerId: userB, friendId: userA, conversationId },
  ];
  await Promise.all(paires.map((paire) =>
    nommerPour(fastify, paire).catch((error: unknown) =>
      logError(fastify.log, 'Error naming a new friend from the address book:', error))
  ));
}
