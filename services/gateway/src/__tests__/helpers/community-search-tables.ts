/**
 * Les tables que lit `GET /communities/search`, tirées des communautés d'un témoin : ses `members` deviennent
 * des adhésions et des comptes, son `_count` les effectifs groupés. Un double qui servirait encore `members` et
 * `_count` DANS la communauté décrirait une lecture que la route ne fait plus.
 *
 * Le départ (`leftAt`) est honoré sur les adhésions, et absent il vaut « active » ; une ligne ne sort que par les colonnes demandées (`select`).
 * La recherche d'un membre par son nom ne trouve personne : `community-search-mongod.test.ts` la prouve.
 */
import { jest } from '@jest/globals';
import { activeMembersAsked } from './community-activity-asked';

type Row = Record<string, unknown>;
export type SearchedCommunity = Row & {
  readonly id: string;
  readonly members?: readonly Row[];
  readonly _count?: { readonly members: number; readonly Conversation: number };
};

const projected = (row: Row, select?: Row): Row =>
  select === undefined ? row : Object.fromEntries(Object.keys(select).filter((key) => select[key] && key in row).map((key) => [key, row[key]]));

const inIds = (filter: unknown): readonly unknown[] | null => (filter as { in?: readonly unknown[] } | undefined)?.in ?? null;

export function communitySearchTables(communities: readonly SearchedCommunity[]) {
  const membersOf = (id: unknown) => communities.filter((community) => community.id === id).flatMap((community) => community.members ?? []);
  const grouped = (count: 'members' | 'Conversation') => async ({ where }: { where: Row }) =>
    communities
      .filter((community) => inIds(where.communityId)?.includes(community.id) === true && (community._count?.[count] ?? 0) > 0)
      .map((community) => ({ communityId: community.id, _count: { _all: community._count?.[count] } }));
  return {
    community: {
      findMany: jest.fn(async (_args: Row) => communities.map(({ members: _members, _count, ...community }) => community)),
      count: jest.fn(async (_args: Row) => communities.length),
    },
    user: {
      findMany: jest.fn(async ({ where, select }: { where: Row; select?: Row }) => {
        const asked = inIds(where.id);
        const profiles = communities.flatMap((community) => community.members ?? []).map((member) => member.user as Row);
        return asked === null ? [] : profiles.filter((profile, rank) => asked.includes(profile.id) && profiles.findIndex((other) => other.id === profile.id) === rank).map((profile) => projected(profile, select));
      }),
    },
    communityMember: {
      findMany: jest.fn(async ({ where, select, take }: { where: Row; select?: Row; take?: number }) =>
        membersOf(where.communityId).filter((member) => activeMembersAsked(where) === undefined || ((member.leftAt ?? null) === null) === activeMembersAsked(where)).slice(0, take).map((member) => projected(member, select))),
      groupBy: jest.fn(grouped('members')),
    },
    conversation: { groupBy: jest.fn(grouped('Conversation')) },
  };
}
