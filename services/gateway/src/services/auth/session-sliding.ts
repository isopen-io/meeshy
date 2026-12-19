/**
 * Une session UTILISÉE ne se ferme plus (#23996).
 *
 * Un rafraîchissement réussi repousse l'échéance de la session que le jeton
 * nomme, de la durée de SA classe (`sessionLifetimeDays`, loi unique de
 * `SessionService`). Une session de navigateur gardait son échéance de
 * naissance et se fermait à date fixe, même ouverte chaque jour ; seule une
 * session de confiance présentée par son jeton de session glissait.
 *
 * L'écriture est CONDITIONNELLE et BORNÉE :
 *
 *  - elle ne touche qu'une ligne du porteur, encore valide et encore vivante à
 *    l'instant de l'écrire : glisser ne ressuscite rien ;
 *  - elle n'a lieu que si l'échéance y gagne plus de
 *    {@link SESSION_SLIDE_MIN_GAIN_MS} : au plus une écriture par jour et par
 *    session, et jamais un raccourcissement. La borne est tenue deux fois — en
 *    mémoire sur l'échéance lue (aucune requête), et dans le `where` pour
 *    toutes les instances.
 *
 * Une échéance illisible n'écrit rien : sans elle, le gain ne se prouve pas.
 * Ne lève jamais — un glissement manqué se retente au rafraîchissement
 * suivant, il ne refuse pas celui en cours.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { sessionLifetimeDays, type SessionClassRow } from '../SessionService';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'SessionSliding' });

const DAY_MS = 24 * 60 * 60 * 1000;

export const SESSION_SLIDE_MIN_GAIN_MS = DAY_MS;

export type SlidableSession = SessionClassRow & {
  readonly id: string;
  readonly expiresAt?: Date | null;
};

export function slidExpiry(session: SlidableSession, now: Date): Date | null {
  if (!(session.expiresAt instanceof Date)) return null;
  const next = new Date(now.getTime() + sessionLifetimeDays(session) * DAY_MS);
  return next.getTime() - session.expiresAt.getTime() > SESSION_SLIDE_MIN_GAIN_MS ? next : null;
}

/**
 * Un jeton plus vieux que la durée de la classe de sa session ne se rafraîchit
 * plus. Le rafraîchissement lit un jeton EXPIRÉ par construction ; sans borne,
 * un jeton exfiltré il y a un an restait rafraîchissable tant que son
 * propriétaire tenait la session en vie. Un client légitime tient toujours un
 * jeton plus jeune : chaque rafraîchissement lui en rend un neuf, et sans
 * rafraîchissement pendant cette durée la session serait échue. Un `iat`
 * illisible ne prouve aucun âge : refusé.
 */
export function tokenOutlivedSessionClass(
  token: { readonly iat?: unknown },
  session: SessionClassRow,
  now: Date
): boolean {
  const iat = token.iat;
  if (typeof iat !== 'number' || !Number.isFinite(iat)) return true;
  return now.getTime() - iat * 1000 > sessionLifetimeDays(session) * DAY_MS;
}

export async function slideSessionExpiry(
  prisma: Pick<PrismaClient, 'userSession'>,
  params: { readonly session: SlidableSession; readonly userId: string; readonly now: Date }
): Promise<void> {
  const { session, userId, now } = params;
  const next = slidExpiry(session, now);
  if (!next) return;

  try {
    await prisma.userSession.updateMany({
      where: {
        id: session.id,
        userId,
        isValid: true,
        expiresAt: { gt: now, lt: new Date(next.getTime() - SESSION_SLIDE_MIN_GAIN_MS) },
      },
      data: { expiresAt: next, adoptedExpiresAt: null, lastActivityAt: now },
    });
  } catch (error: unknown) {
    logger.warn('Échéance de session non glissée — retentée au prochain rafraîchissement', {
      sessionId: session.id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
