import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS, SERVER_EVENTS, type UserIdentityUpdatedEventData } from '@meeshy/shared/types/socketio-events';

import type { ServerEmitIO } from '../../socketio/serverEmit';
import { logWarn } from '../../utils/logger';
import { resolveSocketIO } from '../../utils/socket-broadcast';
import { accountIdentityVersion } from '../appearance/authorProfileDecor';
import { profileChangedAudience } from './profile-changed';

/**
 * **UNE IDENTITÉ QUI CHANGE ATTEINT LES LISTES DÉJÀ EN CACHE** (#23310).
 *
 * Le delta de liste (`/sync`, `GET /conversations?updatedSince=`) se règle sur
 * `Conversation.updatedAt` : une conversation dont SEULE l'identité d'un participant
 * change (nom, pseudo, avatar, contour) n'y est jamais resservie, et le client garde
 * l'ancienne pour toujours. `user:identity-updated` porte l'identifiant et la NOUVELLE
 * version — celle que `GET /users/identities` sert, calculée par la même fonction — et
 * rien d'autre : le client compare à la sienne et relit par lot ce qui diffère.
 *
 * L'audience est celle de `user:profile-changed` (`profileChangedAudience`) : les liés de
 * niveau Connaissance ou plus et les partenaires de conversations DIRECTES, hors tout
 * blocage, jamais le sujet. Elle reçoit DÉJÀ un signal au même instant pour un geste de
 * décor ; ce signal-ci ne l'élargit pas, et un co-membre de groupe sans lien ne le reçoit
 * pas (le changement d'un contour est un geste silencieux, #19384). La version elle-même
 * ne dit rien que la route d'identités ne serve à ce lecteur.
 */
const IDENTITY_SELECT = { username: true, displayName: true, avatar: true, equippedAvatarRing: true } as const;

export { touchesIdentity } from './user-updated-payload';

/**
 * `readers` : l'audience DÉJÀ capturée, pour le seul appelant qui ne peut plus
 * la calculer — la purge d'un compte efface ses liens avant d'anonymiser son
 * identité, et `profileChangedAudience` ne nommerait alors plus personne
 * (#23314, `accountPurgeIdentityAnnounce.ts`). Absente, la loi est interrogée
 * ici, comme pour tout autre geste.
 */
export async function emitIdentityUpdated(
  deps: { readonly io: ServerEmitIO; readonly prisma: PrismaClient },
  params: { readonly userId: string; readonly readers?: readonly string[] },
): Promise<void> {
  const account = await deps.prisma.user.findUnique({ where: { id: params.userId }, select: IDENTITY_SELECT });
  const { identityVersion } = accountIdentityVersion(account);
  if (!identityVersion) return;
  const readers = params.readers ?? (await profileChangedAudience(deps.prisma, params.userId));
  const payload: UserIdentityUpdatedEventData = { userId: params.userId, identityVersion };
  readers.forEach((readerId) => deps.io.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.USER_IDENTITY_UPDATED, payload));
}

/**
 * Le geste des routes : un canal LATÉRAL. Sans Socket.IO, rien ; une lecture qui
 * échoue se journalise et l'écriture REST reste servie.
 */
export async function announceIdentityUpdated(
  fastify: FastifyInstance,
  params: { readonly userId: string },
): Promise<void> {
  const io = resolveSocketIO(fastify);
  if (!io) return;
  try {
    await emitIdentityUpdated({ io, prisma: fastify.prisma }, params);
  } catch (error) {
    logWarn(fastify.log, `[IDENTITY_UPDATED] emit failed (userId=${params.userId})`, error);
  }
}
