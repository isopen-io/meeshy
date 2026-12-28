/**
 * QUI PEUT LIRE UNE PRÉSENCE DANS UNE CONVERSATION — les gardes que « est dans
 * la conversation » (`ConversationViewingHandler`, #8892) et « épie la
 * conversation » (`ConversationPeekingHandler`, #26256) partagent : le blocage
 * dans les deux sens, les réglages de présence de l'émetteur, et ses Sangs.
 *
 * Une seule écriture : une règle de confidentialité recopiée d'un signal à
 * l'autre est une règle que l'un des deux finira par ne plus avoir.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { PrivacyPreferencesService } from '../../services/PrivacyPreferencesService';
import { normalizeConversationId, type SocketUser } from '../utils/socket-helpers';
import { getBlockRelatedUserIds } from '../../utils/blocking';
import { conversationBloodReaders } from '../../services/traces/conversationBloodReaders';
import { bloodBondedAmong } from '../../services/traces/bloodBond';
import type { BloodViewingDeps } from './conversationViewingBlood';

export type ConversationPresencePrivacy = Pick<PrivacyPreferencesService, 'shouldShareTrace' | 'shouldShowOnlineStatus'>;

/**
 * LA PORTE DE L'ANNONCE (#25343) : la trace `conversationPresence` de la loi
 * du mode fantôme (`shouldShareTrace`, FERMÉE : des préférences illisibles la
 * retiennent), ET le statut en ligne, qui la gouvernait seul avant elle. La
 * loi laisserait passer `showConversationPresence: true` sous
 * `showOnlineStatus: false` ; l'union garde caché qui l'était.
 */
export async function sharesConversationPresence(
  privacy: ConversationPresencePrivacy,
  userId: string,
  isAnonymous: boolean,
): Promise<boolean> {
  const [trace, online] = await Promise.all([
    privacy.shouldShareTrace(userId, isAnonymous, 'conversationPresence'),
    privacy.shouldShowOnlineStatus(userId, isAnonymous),
  ]);
  return trace && online;
}

/**
 * L'ensemble des comptes qu'un blocage sépare de `userId`, dans un sens ou
 * dans l'autre — ou `null` quand la lecture N'A RIEN PROUVÉ (#16752).
 *
 * TROIS états, jamais deux (la distinction du cycle 127). Cette unité rendait
 * un `Set` VIDE sur une levée, et un ensemble vide ne se lit pas « je ne
 * sais pas » : il se lit **« personne à exclure »**. Une bascule de réplique
 * de vingt secondes publiait donc `viewing:snapshot` — la liste NOMINATIVE
 * des gens présents — aux pairs bloqués dans les deux sens.
 *
 * L'arbitrage du `unknown` se décide par ce qui est EN JEU, et ici c'est un
 * secret : chaque appelant se tait plutôt que d'élargir son audience. C'est
 * la posture que `start` tenait déjà, par accident de forme — il appelait la
 * loi partagée sans `catch`, si bien qu'une levée remontait au `.catch` de
 * `listen` et que rien ne partait. Une asymétrie entre deux appels de la
 * MÊME loi dans le MÊME fichier est le signe d'un oubli, pas d'un arbitrage ;
 * les deux passent désormais par ici.
 *
 * Un participant ANONYME n'a pas de ligne `User` : il ne peut ni bloquer ni
 * être bloqué, et l'ensemble vide est alors une PREUVE, pas une ignorance.
 */
export async function blockRelatedOf(input: {
  readonly prisma: PrismaClient;
  readonly connectedUsers: ReadonlyMap<string, SocketUser>;
  readonly userId: string;
  readonly onError: (error: unknown) => void;
}): Promise<ReadonlySet<string> | null> {
  if (input.connectedUsers.get(input.userId)?.isAnonymous) return new Set();
  try {
    return await getBlockRelatedUserIds(input.prisma, input.userId);
  } catch (error) {
    input.onError(error);
    return null;
  }
}

/** Les deux lectures du registre des Sangs (#25217) : qui lit un fantôme, et de qui un lecteur est du Sang. */
export function bloodAudience(
  prisma: PrismaClient,
  onError: (conversationId: string, error: unknown) => void,
): Pick<BloodViewingDeps, 'readersOf' | 'bondedTo'> {
  return {
    readersOf: (userId, conversationId) =>
      conversationBloodReaders(prisma, { subjectUserId: userId, conversationId, onError: error => onError(conversationId, error) }),
    bondedTo: (readerUserId, ghostUserIds) =>
      bloodBondedAmong(prisma, { anchorUserId: readerUserId, otherUserIds: ghostUserIds }),
  };
}

export const normalizedConversationId = (prisma: PrismaClient, conversationId: string): Promise<string> =>
  normalizeConversationId(conversationId, where => prisma.conversation.findUnique({ where, select: { id: true, identifier: true } }));
