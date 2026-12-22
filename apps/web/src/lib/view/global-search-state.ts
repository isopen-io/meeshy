import type { CommunitySummary } from '@/lib/api/communities';

export type SearchState = 'idle' | 'loading' | 'error' | 'offline' | 'ready';

/**
 * L'ÉTAT D'UNE RECHERCHE GÉNÉRALE (#14619, #14620) — lu par la section
 * « Messages » de la liste et par les onglets de `/search`. Une requête
 * sous le seuil n'interroge rien : l'état est le REPOS, jamais un vide qui
 * accuserait la recherche.
 */
export function searchStateOf(input: {
  readonly query: string | null;
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly online: boolean;
}): SearchState {
  if (input.query === null) return 'idle';
  if (input.isError) return input.online ? 'error' : 'offline';
  return input.isPending ? 'loading' : 'ready';
}

/**
 * UNE COMMUNAUTÉ TROUVÉE (#25788) — miroir `GlobalSearchCommunityResult`
 * (iOS, #24500). `isMember` : elle est des MIENNES, la seule source qui
 * puisse nommer une communauté privée.
 */
export type CommunitySearchResult = {
  readonly id: string;
  readonly name: string;
  readonly identifier: string;
  readonly avatar: string | null;
  readonly isPrivate: boolean;
  readonly memberCount: number;
  readonly isMember: boolean;
};

const folded = (text: string): string => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase();

const matches = (community: CommunitySummary, needle: string): boolean =>
  [community.name, community.identifier].some((field) => folded(field).includes(needle));

const resultOf = (community: CommunitySummary, isMember: boolean): CommunitySearchResult => ({
  id: community.id,
  name: community.name,
  identifier: community.identifier,
  avatar: community.avatar,
  isPrivate: community.isPrivate,
  memberCount: community.memberCount,
  isMember,
});

/**
 * Les MIENNES d'abord, filtrées sur place (nom, identifiant ; sans casse ni
 * accents), puis les publiques servies par la passerelle, sans doublon. Une
 * privée servie est écartée : seule mon appartenance la laisse paraître.
 */
export function communitySearchResults(input: {
  readonly query: string | null;
  readonly mine: readonly CommunitySummary[];
  readonly served: readonly CommunitySummary[];
}): readonly CommunitySearchResult[] {
  const needle = folded(input.query?.trim() ?? '');
  if (needle === '') return [];
  const memberOf = new Set(input.mine.map((community) => community.id));
  const own = input.mine.filter((community) => matches(community, needle)).map((community) => resultOf(community, true));
  const shown = new Set(own.map((row) => row.id));
  const open = input.served.filter((community) => !community.isPrivate && !shown.has(community.id)).map((community) => resultOf(community, memberOf.has(community.id)));
  return [...own, ...open];
}
