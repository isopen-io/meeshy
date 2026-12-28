import { hashKey, type QueryClient } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';

import type { RelationLevel } from '@meeshy/shared/types/relation';

import { RELATION_LINKS_QUERY_KEY } from '@/lib/api/friends-keys';
import { appQueryClient } from '@/lib/api/query-client';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';

import type { AvatarCircle } from '@/components/avatar-circle-badge';

import { relationLevelIcon, relationLevelLabel } from './level-labels';

/**
 * **LE CERCLE D'UNE PERSONNE, PRÊT À POSER SUR SON AVATAR** (spec 2026-12-06 § 3, iso `AvatarCircleLevels` iOS) —
 * le niveau EFFECTIF servi de mon lien avec elle, lu dans le cache de « Mes cercles » (`GET /relations`, persisté) :
 * l'avatar REGARDE ce cache (jamais une requête de son fait) et ne se repeint que quand le niveau de SA personne
 * change. Hors cercle (Public, aucun lien servi) : rien.
 *
 * Il ne s'y inscrit pas par `useQuery` : une relecture part de la DERNIÈRE fonction posée sur l'entrée, et la sienne ne
 * pouvait que rendre le cache à lui-même — la relecture qu'un événement demandait ne partait plus (#26653).
 */

type ServedLink = { readonly userId: string; readonly effectiveLevel: RelationLevel };

const RANK: Readonly<Record<RelationLevel, number>> = { PUBLIC: 0, COMMUNITY: 1, ACQUAINTANCE: 2, FRIEND: 3, CLOSE: 4, BLOOD: 5 };

export function avatarCircleOf(links: readonly ServedLink[] | undefined, userId: string | undefined, language: InterfaceLanguage): AvatarCircle | undefined {
  if (userId === undefined || userId === '') return undefined;
  const level = links?.find((link) => link.userId === userId)?.effectiveLevel;
  if (level === undefined || !(level in RANK) || RANK[level] <= RANK.PUBLIC) return undefined;
  return { level, icon: relationLevelIcon(level), spoken: relationLevelLabel(language, level) };
}

const LINKS_HASH = hashKey(RELATION_LINKS_QUERY_KEY);

export function useAvatarCircle(userId: string | undefined, client: QueryClient = appQueryClient): AvatarCircle | undefined {
  const subscribe = useCallback(
    (listener: () => void) => client.getQueryCache().subscribe(({ query }) => (query.queryHash === LINKS_HASH ? listener() : undefined)),
    [client],
  );
  const read = (): RelationLevel | undefined =>
    avatarCircleOf(client.getQueryData<readonly ServedLink[]>(RELATION_LINKS_QUERY_KEY), userId, currentInterfaceLanguage())?.level;
  const level = useSyncExternalStore(subscribe, read, read);
  return level === undefined ? undefined : avatarCircleOf([{ userId: userId ?? '', effectiveLevel: level }], userId, currentInterfaceLanguage());
}
