/**
 * **UN COMPTE PURGÉ DISPARAÎT DES LISTES DÉJÀ EN CACHE** (#23314).
 *
 * `anonymizeUserIdentity` (`AccountPurgeService.ts`) remet le pseudo, le nom, la
 * photo, la bannière et le contour de la ligne `User` à la pierre tombale — et
 * n'annonçait RIEN. Le nom et l'avatar d'un compte effacé restaient donc dans
 * les listes déjà en cache des autres : une copie de donnée personnelle que la
 * purge est censée faire disparaître (RGPD art. 17), et qui ne tombait qu'à la
 * prochaine relecture complète — 15 min sur le web, 5 min sur iOS, jamais pour
 * une conversation que le delta ne resert pas (`Conversation.updatedAt`).
 *
 * **Aucun événement NEUF.** Une purge est un changement d'identité comme un
 * autre : elle voyage sur les deux canaux que les trois clients lisent déjà —
 * `user:updated` (#8889) porte le nom et la photo aux co-participants,
 * `user:identity-updated` (#23310) porte la nouvelle version à ceux qui gardent
 * la personne, qui relisent `GET /users/identities` et repeignent avatar et
 * contour. Rien à livrer côté client, et un ancien client en profite (#9223).
 *
 * **DEUX TEMPS, parce que la purge DÉTRUIT les deux audiences.**
 * `purgeAccountIsolatedData` efface `UserRelation` et `FriendRequest` : après
 * lui, `comptesLies` ne nomme plus personne et `profileChangedAudience` est
 * VIDE. L'audience se capture donc AVANT l'effacement
 * ({@link preparePurgedIdentityAnnounce}) et l'annonce part APRÈS l'écriture
 * qui anonymise — même forme que `prepareAccountExit` (#20805), pour la même
 * raison. Les deux audiences sont capturées, y compris celle que les lignes
 * `Participant` survivantes rendraient encore lisible : l'invariant du lot est
 * alors STRUCTUREL, au lieu de dépendre d'une liste de tables que la purge
 * n'atteint pas aujourd'hui.
 *
 * **L'annonce est FAIL-CLOSED sur la pierre tombale.** Elle relit la ligne et
 * ne dit rien tant que `username` n'est pas celui qu'`anonymizedUsername`
 * fabrique — son unique producteur, donc une DÉCLARATION et non un indice.
 * Sans cette garde, une anonymisation en échec (l'étape est best-effort) ferait
 * rediffuser à tous les co-participants le nom et la photo RÉELS de la
 * personne, sous un signal qui affirme que son identité vient de changer.
 *
 * Ce que l'annonce porte, elle le LIT : retaper `firstName: 'Compte'` ici
 * fabriquerait une jumelle de la pierre tombale, libre de diverger du seul site
 * qui l'écrit.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { UserUpdatedEventData } from '@meeshy/shared/types/socketio-events';

import type { ServerEmitIO } from '../socketio/serverEmit';
import { anonymizedUsername } from './AccountPurgeService';
import { emitIdentityUpdated } from './notifications/identity-updated';
import { profileChangedAudience } from './notifications/profile-changed';
import { emitUserUpdatedToPartners } from './notifications/user-updated-payload';
import { getDistinctConversationPartnerUserIds } from '../utils/conversation-partners';

export type PurgedIdentityDeps = {
  readonly io: ServerEmitIO | null | undefined;
  readonly prisma: PrismaClient;
  readonly report: (error: unknown) => void;
};

/** L'annonce rendue par {@link preparePurgedIdentityAnnounce} : à appeler APRÈS l'anonymisation. Ne lève jamais. */
export type PurgedIdentityAnnounce = () => Promise<void>;

/** Les champs que `user:updated` déclare publics, tels que la pierre tombale les a écrits. */
const TOMBSTONE_SELECT = {
  username: true,
  displayName: true,
  firstName: true,
  lastName: true,
  avatar: true,
  banner: true,
  profileAccentColor: true,
} as const;

type TombstoneRow = {
  readonly username: string | null;
  readonly displayName: string | null;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly avatar: string | null;
  readonly banner: string | null;
  readonly profileAccentColor: string | null;
};

const publicChangesOf = (row: TombstoneRow): UserUpdatedEventData['changes'] => ({
  username: row.username ?? undefined,
  displayName: row.displayName,
  firstName: row.firstName,
  lastName: row.lastName,
  avatar: row.avatar,
  banner: row.banner,
  profileAccentColor: row.profileAccentColor,
});

const attempt = async (deps: PurgedIdentityDeps, step: () => Promise<void>): Promise<void> => {
  try {
    await step();
  } catch (error) {
    deps.report(error);
  }
};

const NOTHING_TO_ANNOUNCE: PurgedIdentityAnnounce = async () => undefined;

/**
 * Capture les deux audiences du compte, AVANT que la purge n'efface ses liens,
 * et rend l'annonce à jouer APRÈS l'anonymisation de son identité. Sans
 * Socket.IO, ne lit rien et rend une annonce muette.
 */
export async function preparePurgedIdentityAnnounce(
  deps: PurgedIdentityDeps,
  userId: string,
): Promise<PurgedIdentityAnnounce> {
  const io = deps.io;
  if (!io) return NOTHING_TO_ANNOUNCE;
  let partners: readonly string[] = [];
  let identityReaders: readonly string[] = [];
  await attempt(deps, async () => {
    partners = await getDistinctConversationPartnerUserIds(deps.prisma, userId);
  });
  await attempt(deps, async () => {
    identityReaders = await profileChangedAudience(deps.prisma, userId);
  });

  return async () => {
    const row = await deps.prisma.user
      .findUnique({ where: { id: userId }, select: TOMBSTONE_SELECT })
      .catch((error: unknown) => {
        deps.report(error);
        return null;
      });
    if (!row || row.username !== anonymizedUsername(userId)) return;
    await attempt(deps, () =>
      emitUserUpdatedToPartners({ io, prisma: deps.prisma }, { userId, changes: publicChangesOf(row), readers: partners }),
    );
    await attempt(deps, () => emitIdentityUpdated({ io, prisma: deps.prisma }, { userId, readers: identityReaders }));
  };
}
