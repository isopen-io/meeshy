/**
 * **L'ÉTIQUETTE DE SESSION D'UN SOCKET** — `UserSession.id` rangé sur
 * `socket.data`, et c'est tout ce que cette unité fait.
 *
 * Extraite d'`AuthHandler` par #23701 (budget de taille, #4426) : le lot qui a
 * posé le retrait des créances a fait franchir à ce fichier le seuil de 1 000
 * lignes, et la règle du dépôt est d'EXTRAIRE d'abord. Le découpage complet du
 * handler reste #23763 ; celui-ci en prend la responsabilité la plus détachable
 * — une lecture, une écriture sur `socket.data`, aucun état.
 *
 * ─── CE QU'ELLE RANGE, ET DANS QUEL ORDRE ───────────────────────────────────
 *
 * D'abord le `sid` du JWT, VÉRIFIÉ par l'appelant (session nommée, valide, non
 * expirée, de cet utilisateur) ; à défaut, la session du jeton transmis au
 * handshake (audit #9608, P3 : seul le jeton était lu, et un client qui ne
 * l'envoie pas gardait son socket ouvert après la révocation de sa session —
 * `disconnectSession` filtre sur cette étiquette).
 *
 * **Best-effort et SILENCIEUSE en cas d'absence** : un client sans `sid` ni
 * jeton garde un socket sans identifiant. C'est le repli assumé de
 * `disconnectSession` — la révocation en base, elle, est déjà effective. Et une
 * session non résolue ne doit jamais empêcher une connexion : le temps réel
 * n'est pas conditionné à la traçabilité de l'appareil.
 *
 * **La lecture est bornée à l'utilisateur AUTHENTIFIÉ** : un jeton de session
 * appartenant à quelqu'un d'autre ne peut pas étiqueter ce socket, faute de
 * quoi une personne pourrait faire couper le socket d'une autre en présentant
 * un jeton qu'elle aurait intercepté.
 *
 * ─── ELLE LIT LA CRÉANCE, DONC ELLE COURT AVANT LE RETRAIT ──────────────────
 *
 * `extractSessionToken` lit `handshake.auth.sessionToken`, que
 * `scrubHandshakeCredentials` efface en sortant de la porte d'authentification
 * (#23701). Cette unité ne peut donc courir QUE pendant cette porte : appelée
 * après, elle ne trouverait plus rien et étiquetterait silencieusement zéro
 * socket.
 *
 * **Le cliquet des lecteurs du handshake ne la voit PAS, et c'est à dire** : il
 * balaie les fichiers qui touchent `handshake.auth` / `headers` / `query` dans
 * le CODE, or cette unité lit par `extractSessionToken` — dont le site, lui, est
 * déclaré `pendant-auth` dans l'inventaire. La garde porte donc sur l'EXTRACTEUR,
 * pas sur ses appelants, et ce commentaire est le seul endroit où la contrainte
 * de cette unité soit écrite.
 */

import type { Socket } from 'socket.io';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { SOCKET_SESSION_ID } from '../disconnectSession';
import { extractSessionToken } from '../utils/socket-helpers';
import { liveSessionFilter } from './live-session-gate';
import { hashSessionToken } from '../../utils/session-token';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'AuthHandler' });

const tag = (socket: Socket, sessionId: string): void => {
  (socket.data as Record<string, unknown>)[SOCKET_SESSION_ID] = sessionId;
};

export async function attachSocketSessionId(params: {
  readonly prisma: PrismaClient;
  readonly socket: Socket;
  readonly userId: string;
  readonly verifiedSid?: string;
}): Promise<void> {
  const { prisma, socket, userId, verifiedSid } = params;
  try {
    if (verifiedSid) return tag(socket, verifiedSid);

    const sessionToken = extractSessionToken(socket);
    if (!sessionToken) return;

    const session = await prisma.userSession.findFirst({
      // `isValid` seul ne suffit pas : 140 sessions EXPIRÉES le portaient en
      // production (#5712). Étiqueter un socket avec une session morte ferait
      // croire à une traçabilité qui n'existe plus.
      where: liveSessionFilter(userId, hashSessionToken(sessionToken)),
      select: { id: true },
    });

    if (session) tag(socket, session.id);
  } catch (error: unknown) {
    logger.warn('failed to attach sessionId to socket', { userId, error });
  }
}
