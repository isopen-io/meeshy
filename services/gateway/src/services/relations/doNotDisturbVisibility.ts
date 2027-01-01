/**
 * « NE PAS DÉRANGER » VISIBLE (#14107, PRE-07) — dès Connaissance, un lecteur
 * apprend qu'une personne est indisponible maintenant.
 *
 * #14479 — la valeur SERVIE ne révèle que si la fenêtre couvre le DÉBUT de
 * l'heure UTC courante : `inDndNow` juge `isWithinDnd` à l'instant tronqué à
 * l'heure UTC (`debutHeureUtc`), donc stable pendant toute l'heure. En sondant
 * en boucle, on ne déduit ni l'heure à la minute, ni le fuseau (jugé à cet
 * instant tronqué, comme les jours `dndDays`), ni une bascule intra-heure.
 * Résidu assumé : un échantillonnage patient, une fois par heure, sur une
 * semaine, borne encore la fenêtre et les jours à l'heure près — l'indéductibilité
 * absolue n'est pas garantie. La règle des notifications, elle, reste
 * `isWithinDnd` à l'instant réel : seule la valeur SERVIE est tronquée.
 *
 * `false` partout ailleurs, et c'est volontairement la même valeur que
 * « disponible » : sous Connaissance, bloqué, présence masquée par la cible
 * (`privacy.showOnlineStatus`), lecteur sans compte, préférence illisible —
 * rien ne distingue ces cas d'une personne disponible.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { NOTIFICATION_PREFERENCE_DEFAULTS, type NotificationPreference } from '@meeshy/shared/types/preferences';
import { isWithinDnd } from '@meeshy/shared/utils/notification-dnd';
import { loadPrivacyPreferencesCached } from '../preferences/privacy-cache';
import { pairAccessAmong, type PairAccessDb } from './pairAccess';

export type DoNotDisturbDb = PairAccessDb & Pick<PrismaClient, 'userPreferences' | 'user'>;

const notificationPrefsOf = (raw: unknown): NotificationPreference => ({
  ...NOTIFICATION_PREFERENCE_DEFAULTS,
  ...(raw && typeof raw === 'object' ? (raw as Partial<NotificationPreference>) : {}),
});

/** Le début de l'heure UTC courante : la valeur servie n'évolue qu'à l'heure. */
function debutHeureUtc(now: Date): Date {
  const truncated = new Date(now.getTime());
  truncated.setUTCMinutes(0, 0, 0);
  return truncated;
}

async function inDndNow(prisma: DoNotDisturbDb, ids: readonly string[], now: Date): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set();
  const [rows, privacy] = await Promise.all([
    prisma.userPreferences.findMany({ where: { userId: { in: [...ids] } }, select: { userId: true, notification: true } }),
    loadPrivacyPreferencesCached(prisma as unknown as PrismaClient, ids),
  ]);
  const armed = rows
    .filter((row) => privacy.get(row.userId)?.showOnlineStatus !== false)
    .map((row) => ({ userId: row.userId, prefs: notificationPrefsOf(row.notification) }))
    .filter(({ prefs }) => prefs.dndEnabled);
  if (armed.length === 0) return new Set();
  // #26131 — l'heure locale que l'appareil rapporte, comme pour les notifications.
  const users = await prisma.user.findMany({ where: { id: { in: armed.map(({ userId }) => userId) } }, select: { id: true, deviceTimeZone: true } });
  const zones = new Map(users.map((user) => [user.id, user.deviceTimeZone] as const));
  return new Set(armed.filter(({ userId, prefs }) => isWithinDnd(prefs, debutHeureUtc(now), zones.get(userId))).map(({ userId }) => userId));
}

/** Pour chaque cible : est-elle en Ne pas déranger MAINTENANT, telle que le lecteur a le droit de le savoir ? */
export async function servedDoNotDisturb(
  prisma: DoNotDisturbDb,
  params: { readonly viewerId: string | null; readonly targetIds: readonly string[]; readonly now?: Date },
): Promise<ReadonlyMap<string, boolean>> {
  const hidden = new Map(params.targetIds.map((id) => [id, false] as const));
  if (!params.viewerId) return hidden;

  try {
    const verdicts = await pairAccessAmong(prisma, {
      feature: 'presence.dnd',
      subjectId: params.viewerId,
      otherIds: params.targetIds,
      subjectIs: 'viewer',
    });
    const allowed = params.targetIds.filter((id) => verdicts.get(id)?.allowed === true);
    const unavailable = await inDndNow(prisma, allowed, params.now ?? new Date());
    return new Map(params.targetIds.map((id) => [id, unavailable.has(id)] as const));
  } catch {
    return hidden;
  }
}
