import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { OBJECT_ID_PATTERN } from '@meeshy/shared/utils/object-id';
import { enhancedLogger } from '../../utils/logger-enhanced';

const log = enhancedLogger.child({ module: 'LiveActorAvatars' });
const ACCOUNT_ID = new RegExp(OBJECT_ID_PATTERN);

type WithActor = { readonly actor?: Prisma.JsonValue | null };

const actorIdOf = ({ actor }: WithActor): string | undefined => {
  if (typeof actor !== 'object' || actor === null || Array.isArray(actor)) return undefined;
  return typeof actor.id === 'string' && ACCOUNT_ID.test(actor.id) ? actor.id : undefined;
};

/**
 * `Notification.actor` est une photo prise à la création : l'avatar qu'elle porte est périmé dès que l'auteur en change.
 * L'avatar servi est celui d'aujourd'hui, relu en une requête pour toute la page. Un auteur sans compte (invité, compte
 * supprimé) garde sa photo ; une relecture en panne aussi — la liste ne dépend jamais d'elle.
 */
export async function withLiveActorAvatars<Row extends WithActor>(prisma: Pick<PrismaClient, 'user'>, rows: readonly Row[]): Promise<readonly Row[]> {
  const actorIds = [...new Set(rows.flatMap((row) => actorIdOf(row) ?? []))];
  if (actorIds.length === 0) return rows;

  try {
    const accounts = await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, avatar: true } });
    const avatarOf = new Map(accounts.map(({ id, avatar }) => [id, avatar ?? null]));
    return rows.map((row) => {
      const actorId = actorIdOf(row);
      if (actorId === undefined || !avatarOf.has(actorId)) return row;
      return { ...row, actor: { ...(row.actor as Prisma.JsonObject), avatar: avatarOf.get(actorId) ?? null } };
    });
  } catch (error) {
    log.warn('Live actor avatars unavailable, serving the snapshots', { error });
    return rows;
  }
}
