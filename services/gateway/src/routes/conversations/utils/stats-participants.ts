/**
 * Le classement des participants d'une conversation, avec un NOM (#19572).
 *
 * La clé de `participantStats` est `sender.userId || senderId` : le `User.id`
 * d'un inscrit, le `Participant.id` d'un invité sans compte. Résoudre toutes les
 * clés par `user.findMany` ne trouvait jamais un anonyme, et le champ `name` que
 * le schéma de réponse déclare n'était écrit par personne — les clients
 * (iOS, Android : `name ?? userId`) affichaient donc un ObjectId de 24
 * caractères, et le web un nom vide.
 *
 * Chaque entrée sort avec un `name` NON VIDE : le `displayName` du compte, sinon
 * son `username` ; pour un invité, le nom qu'il a donné à l'entrée, sinon son
 * pseudo (`resolveAnonymousSenderIdentity`, la règle de la bulle de message) ;
 * sinon, un repli — jamais l'identifiant. Les champs historiques sont conservés.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { resolveAnonymousSenderIdentity } from '@meeshy/shared/utils/participant-helpers';

export const UNKNOWN_PARTICIPANT_NAME = 'Anonymous User';

type NamedIdentity = {
  readonly name: string;
  readonly username: string | null;
  readonly displayName: string | null;
  readonly avatar: string | null;
};

const nonBlank = (value: string | null | undefined): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null;

export async function enrichParticipantStats(
  prisma: Pick<PrismaClient, 'user' | 'participant'>,
  params: { readonly conversationId: string; readonly participantStats: Readonly<Record<string, unknown>> },
): Promise<Array<Record<string, unknown>>> {
  const ids = Object.keys(params.participantStats);
  if (ids.length === 0) return [];

  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, username: true, displayName: true, avatar: true },
    take: ids.length,
  });
  const identities = new Map<string, NamedIdentity>();
  for (const user of users) {
    identities.set(user.id, {
      name: nonBlank(user.displayName) ?? nonBlank(user.username) ?? UNKNOWN_PARTICIPANT_NAME,
      username: user.username ?? null,
      displayName: user.displayName ?? null,
      avatar: user.avatar ?? null,
    });
  }

  const unresolved = ids.filter((id) => !identities.has(id));
  const unresolvedKeys = new Set(unresolved);
  if (unresolved.length > 0) {
    const participants = await prisma.participant.findMany({
      where: { conversationId: params.conversationId, OR: [{ id: { in: unresolved } }, { userId: { in: unresolved } }] },
      select: { id: true, userId: true, displayName: true, avatar: true, anonymousSession: { select: { profile: true } } },
      // Une clé désigne au plus deux lignes (le `Participant.id` ou le compte disparu).
      take: unresolved.length * 2,
    });
    for (const participant of participants) {
      const identity = resolveAnonymousSenderIdentity(participant);
      const resolved: NamedIdentity = {
        name: nonBlank(identity.displayName) ?? nonBlank(identity.username) ?? UNKNOWN_PARTICIPANT_NAME,
        username: nonBlank(identity.username),
        displayName: nonBlank(identity.displayName),
        avatar: participant.avatar ?? null,
      };
      for (const key of [participant.id, participant.userId]) {
        if (key && unresolvedKeys.has(key) && !identities.has(key)) identities.set(key, resolved);
      }
    }
  }

  return Object.entries(params.participantStats).map(([userId, stat]) => {
    const identity = identities.get(userId);
    return {
      userId,
      ...(stat as Record<string, unknown>),
      name: identity?.name ?? UNKNOWN_PARTICIPANT_NAME,
      username: identity?.username ?? null,
      displayName: identity?.displayName ?? null,
      avatar: identity?.avatar ?? null,
    };
  });
}
