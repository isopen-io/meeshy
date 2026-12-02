/**
 * Ce qu'il faut savoir d'un DESTINATAIRE pour lui pousser un appel entrant —
 * extrait de `CallEventsHandler.ts` (#7632, budget de taille).
 *
 * Une responsabilité, et une seule question par fonction : dans quelle LANGUE
 * lui parler, depuis quel PAYS il décroche (conformité CallKit en Chine), et
 * son appareil sait-il seulement recevoir un push VoIP.
 *
 * Ce qui les tient ensemble n'est pas leur forme — trois `findMany` bornés —
 * mais leur DOCTRINE D'ÉCHEC, et elle est écrite dans chacune : **aucune ne
 * rejette, aucune ne fait tomber le push.** Une carte vide, un `Set` complet :
 * le repli de chaque fonction est celui qui laisse la sonnerie partir. C'est
 * l'inverse d'une garde de confidentialité, et c'est délibéré — un appel qu'on
 * ne reçoit pas ne se rattrape pas.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { logger } from '../utils/logger';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../utils/recipient-language';

/**
 * Langue de CADRAGE de chaque callee d'un push d'appel (« X vous appelle »,
 * Répondre / Refuser) — la descente du site unique `recipient-language.ts`,
 * sa projection comprise. Un seul findMany ; toute erreur retourne une Map
 * vide — notificationString(undefined) retombe sur 'fr', le push part toujours.
 */
export async function resolveNotificationLangs(prisma: PrismaClient, userIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (userIds.length === 0) return out;
  try {
    const users = await prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, ...RECIPIENT_LANG_SELECT },
    });
    for (const u of users) {
      out.set(u.id, recipientLanguage(u, 'fr'));
    }
  } catch (error) {
    logger.error('Notification language resolution failed — falling back to fr', { error });
  }
  return out;
}

/**
 * Guideline 5 (MIIT) CallKit-in-China compliance — deviceCountry resolved
 * per callee for an incoming-call push. A single findMany; any error
 * returns an empty Map so the caller conservatively falls back to the
 * (CallKit-eligible) 'voip' push type rather than silently dropping it.
 */
export async function resolveDeviceCountries(prisma: PrismaClient, userIds: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  if (userIds.length === 0) return out;
  try {
    const users = await prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, deviceCountry: true },
    });
    for (const u of users) {
      out.set(u.id, u.deviceCountry);
    }
  } catch (error) {
    logger.error('Device country resolution failed — falling back to voip push', { error });
  }
  return out;
}

/**
 * GW6(b) — users with at least one ACTIVE `voip` push token. A callee
 * without one (iOS-app-on-Mac, expired/never-registered PushKit token)
 * would get a `voip` send that dies on `No active tokens found` — the call
 * is totally silent app-killed. Those callees fall back to a standard
 * `apns` alert with the SAME payload (data.type 'call' + callId +
 * iceServers) so tapping the banner drives the existing
 * `.incomingCallAlert` navigation. Fail-open toward `voip` (historical
 * behavior) on query error.
 */
export async function resolveVoipCapableUsers(prisma: PrismaClient, userIds: string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  try {
    const rows = await prisma.pushToken.findMany({
      where: { userId: { in: userIds }, type: 'voip', isActive: true },
      select: { userId: true, sessionId: true },
    });
    return await usersWithLiveVoipTokens(prisma, rows);
  } catch (error) {
    logger.error('VoIP token resolution failed — assuming voip-capable', { error });
    return new Set(userIds);
  }
}

/**
 * #19224 — un jeton ne compte que s'il vit avec une session valide, la même règle que l'envoi
 * (`keepTokensOfLiveSessions`, `services/pushTokenSessions.ts`) : sans elle, un jeton resté après une
 * déconnexion fait choisir VoIP et l'envoi n'a plus rien à réveiller. Un jeton sans `sessionId` (client
 * ancien) compte tant que son compte garde une session valide. UNE lecture pour tous les callees ; en
 * échec, le verdict des jetons seuls reste celui d'avant, conformément à la doctrine du module.
 */
async function usersWithLiveVoipTokens(
  prisma: PrismaClient,
  rows: ReadonlyArray<{ readonly userId: string; readonly sessionId?: string | null }>
): Promise<Set<string>> {
  if (rows.length === 0) return new Set();
  const sessionIds = [...new Set(rows.flatMap((row) => (row.sessionId ? [row.sessionId] : [])))];
  const unboundUserIds = [...new Set(rows.flatMap((row) => (row.sessionId ? [] : [row.userId])))];
  try {
    const live = await prisma.userSession.findMany({
      where: {
        isValid: true,
        expiresAt: { gt: new Date() },
        OR: [{ id: { in: sessionIds } }, { userId: { in: unboundUserIds } }],
      },
      select: { id: true, userId: true },
    });
    const liveSessionKeys = new Set(live.map((session) => `${session.userId}:${session.id}`));
    const usersWithLiveSession = new Set(live.map((session) => session.userId));
    return new Set(rows
      .filter((row) => (row.sessionId ? liveSessionKeys.has(`${row.userId}:${row.sessionId}`) : usersWithLiveSession.has(row.userId)))
      .map((row) => row.userId));
  } catch (error) {
    logger.error('VoIP session resolution failed — keeping token verdict', { error });
    return new Set(rows.map((row) => row.userId));
  }
}
