/**
 * Ce qu'un `where` demande de l'activité d'un membre ou d'une communauté (#21110), pour les doubles de Prisma qui
 * filtrent eux-mêmes : `true` les actifs (ou ouvertes), `false` les partis (ou fermées), `undefined` rien.
 *
 * Il reconnaît les filtres de `community-activity-reads.ts`, posés à plat ou sous `AND`, et eux seuls : un autre filtre
 * sur la date rend `undefined`, et la suite qui l'emploie le voit.
 */
import { activeMembers, closedCommunities, departedMembers, openCommunities } from '../../services/community-activity-reads';

type Where = Readonly<Record<string, unknown>>;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const asked = (where: unknown, column: string, present: Where & { readonly OR: unknown }, absent: Where): boolean | undefined => {
  if (typeof where !== 'object' || where === null) return undefined;
  const clause = where as Where;
  if (same(clause.OR, present.OR)) return true;
  if (same(clause[column], absent[column])) return false;
  const nested = Array.isArray(clause.AND) ? clause.AND : [];
  return nested.map((part) => asked(part, column, present, absent)).find((answer) => answer !== undefined);
};

export const activeMembersAsked = (where: unknown): boolean | undefined => asked(where, 'leftAt', activeMembers, departedMembers);
export const openCommunitiesAsked = (where: unknown): boolean | undefined => asked(where, 'deletedAt', openCommunities, closedCommunities);
