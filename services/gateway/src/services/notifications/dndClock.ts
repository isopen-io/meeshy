import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isWithinDnd, type DndPreferences } from '@meeshy/shared/utils/notification-dnd';

/**
 * « Ne pas déranger », MAINTENANT, pour une personne (#26131). La fenêtre se juge dans le fuseau que son appareil
 * rapporte à chaque changement (`User.deviceTimeZone`), donc elle suit un voyage et l'heure d'été sans qu'aucun réglage
 * ne soit rouvert ; sans fuseau connu, ou s'il est illisible, dans `dndUtcOffsetMinutes`. Rien n'est lu quand la fenêtre
 * est désactivée.
 */
export async function isInDndNow(
  prisma: Pick<PrismaClient, 'user'>,
  userId: string,
  prefs: DndPreferences,
  now: Date = new Date(),
): Promise<boolean> {
  if (!prefs.dndEnabled) return false;
  return isWithinDnd(prefs, now, await deviceTimeZoneOf(prisma, userId));
}

async function deviceTimeZoneOf(prisma: Pick<PrismaClient, 'user'>, userId: string): Promise<string | null> {
  try {
    const row = await prisma.user.findUnique({ where: { id: userId }, select: { deviceTimeZone: true } });
    return row?.deviceTimeZone ?? null;
  } catch {
    return null;
  }
}
