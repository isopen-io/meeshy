import type { InfiniteData, QueryClient } from '@tanstack/react-query';

import {
  changeMembership,
  COMMUNITIES_QUERY_PREFIX,
  communitiesQueryKey,
  communityConversationsQueryKey,
  communityPostsQueryKey,
  communityQueryKey,
  createCommunity,
  validateCommunityDraft,
  type CommunitiesDeps,
  type CommunityDraft,
  type CommunityPage,
  type CommunitySummary,
  type JoinDoor,
  type CommunityConversation,
  type CommunityConversationPage,
  decodeCommunityConversation,
} from './communities';
import * as communitiesEndpoints from '@meeshy/shared/api/endpoints/communities';
import { patchConversation } from './conversations';
import type { Conversation } from './types';
import { communityAdditionRefusalOf, type CommunityAdditionRefusal } from '@/lib/communities/addition-refusal';

/**
 * **CRÉER UNE COMMUNAUTÉ** (#6364) — miroir `CommunityCreateViewModel.createCommunity`.
 *
 * **Pas d'insertion optimiste, et c'est délibéré** (D-60). L'identité d'une
 * communauté est attribuée par la passerelle (son `id`, et son identifiant
 * `mshy_…` qu'un conflit peut refuser) : une carte posée avant la réponse
 * mènerait à un détail qui n'existe pas, et disparaîtrait sur un 409 — un
 * contrôle qui ment, le temps d'un aller-retour. Le retour instantané est
 * ailleurs : le bouton passe « Création… » au geste, et la réponse écrit
 * ENSEMBLE le détail (ouvert sans squelette) et la tête de la liste.
 *
 * Hors ligne, rien ne part : iOS non plus n'a pas de file pour cette écriture,
 * et le web n'a pas de file d'écriture du tout (#6325).
 */

export type CommunityActionDeps = CommunitiesDeps & {
  readonly queryClient: QueryClient;
  readonly isOnline: () => boolean;
};

export type CreateCommunityOutcome =
  | { readonly status: 'created'; readonly community: CommunitySummary }
  | { readonly status: 'invalid'; readonly field: keyof CommunityDraft }
  | { readonly status: 'conflict'; readonly field: 'identifier' }
  | { readonly status: 'offline' }
  | { readonly status: 'error' };

const prepend = (data: InfiniteData<CommunityPage, number>, community: CommunitySummary): InfiniteData<CommunityPage, number> => ({
  ...data,
  pages: data.pages.map((page, index) =>
    index === 0 ? { ...page, communities: [community, ...page.communities.filter((row) => row.id !== community.id)] } : page,
  ),
});

export async function performCreateCommunity({
  draft,
  deps,
}: {
  readonly draft: CommunityDraft;
  readonly deps: CommunityActionDeps;
}): Promise<CreateCommunityOutcome> {
  const validated = validateCommunityDraft(draft);
  if (!validated.ok) return { status: 'invalid', field: validated.field };
  if (!deps.isOnline()) return { status: 'offline' };

  const result = await createCommunity(deps, draft);
  if (!result.ok) return result.status === 409 ? { status: 'conflict', field: 'identifier' } : { status: 'error' };

  const community = result.data;
  deps.queryClient.setQueryData(communityQueryKey(community.id), community);
  const list = deps.queryClient.getQueryData<InfiniteData<CommunityPage, number>>(communitiesQueryKey(''));
  if (list !== undefined) deps.queryClient.setQueryData(communitiesQueryKey(''), prepend(list, community));
  void deps.queryClient.invalidateQueries({ queryKey: [...COMMUNITIES_QUERY_PREFIX, 'list'], refetchType: 'none' });
  return { status: 'created', community };
}

/**
 * **REJOINDRE ET QUITTER** (#6378) — miroir `CommunityDetailViewModel.joinCommunity`
 * / `leaveCommunity`, mais OPTIMISTE, comme le veut le web : rejoindre bascule
 * le détail au geste (rôle et compteur) ; quitter garde au détail la bande
 * « Quitter » occupée jusqu'à la réponse (jamais un « Rejoindre » pendant le
 * départ) et ne le patche qu'au succès, mais retire la carte de CHAQUE liste en cache
 * (la complète et chaque recherche), rejoindre la met en tête de « mes
 * communautés ». Une réponse qui refuse rend EXACTEMENT ce qui était en cache.
 *
 * Le détail est cherché par l'`id` de la communauté dans TOUTES les entrées
 * `['communities', 'detail', …]` : l'écran est indexé par l'adresse, qui peut
 * être l'identifiant `mshy_…` aussi bien que l'id.
 *
 * Deux réponses « en erreur » sont des succès, parce qu'elles décrivent l'état
 * VISÉ : 409 à la jonction (déjà membre), 404 au départ (déjà parti) — un
 * double geste sur deux onglets ne doit pas rendre une erreur qui ment.
 */

export type JoinCommunityOutcome = { readonly status: 'joined' | 'requested' | 'refused' | 'cooldown' | 'linkPaused' | 'offline' | 'error' };
export type LeaveCommunityOutcome = { readonly status: 'left' | 'offline' | 'error' };

type CacheEntry = readonly [readonly unknown[], unknown];

const DETAIL_PREFIX = [...COMMUNITIES_QUERY_PREFIX, 'detail'] as const;
const LIST_PREFIX = [...COMMUNITIES_QUERY_PREFIX, 'list'] as const;

const snapshotOf = (queryClient: QueryClient): readonly CacheEntry[] => [
  ...queryClient.getQueriesData({ queryKey: DETAIL_PREFIX }),
  ...queryClient.getQueriesData({ queryKey: LIST_PREFIX }),
];

const restore = (queryClient: QueryClient, snapshot: readonly CacheEntry[]) =>
  snapshot.forEach(([key, data]) => queryClient.setQueryData(key, data));

const isCommunitySummary = (value: unknown): value is CommunitySummary =>
  typeof value === 'object' && value !== null && 'id' in value && 'memberCount' in value;

const patchDetail = (queryClient: QueryClient, communityId: string, patch: (community: CommunitySummary) => CommunitySummary) =>
  queryClient
    .getQueriesData({ queryKey: DETAIL_PREFIX })
    .forEach(([key, data]) => {
      if (isCommunitySummary(data) && data.id === communityId) queryClient.setQueryData(key, patch(data));
    });

const withoutCommunity = (data: InfiniteData<CommunityPage, number>, communityId: string): InfiniteData<CommunityPage, number> => ({
  ...data,
  pages: data.pages.map((page) => ({ ...page, communities: page.communities.filter((row) => row.id !== communityId) })),
});

const removeFromLists = (queryClient: QueryClient, communityId: string) =>
  queryClient.getQueriesData<InfiniteData<CommunityPage, number>>({ queryKey: LIST_PREFIX }).forEach(([key, data]) => {
    if (data !== undefined) queryClient.setQueryData(key, withoutCommunity(data, communityId));
  });

/**
 * **DEMANDER À ENTRER** (#19868) — une communauté qui valide chaque entrée
 * (`requiresJoinApproval`) reçoit une DEMANDE : au geste, le détail passe à
 * « Demande envoyée » sans compter personne de plus ni donner de rôle, et la
 * carte n'entre PAS dans « mes communautés ». La RÉPONSE fait foi sur le
 * cache : un 202 `pending` sur une communauté crue à entrée directe (cache
 * périmé) défait l'entrée optimiste et pose la demande ; un 403
 * `COMMUNITY_JOIN_COOLDOWN` (refus de moins de sept jours) rend le cache
 * d'avant et se dit.
 */
const COOLDOWN = 'COMMUNITY_JOIN_COOLDOWN';
/** Arrivé par le lien qu'un intendant a mis en pause (#19661, #20330) : refusé avant toute adhésion ou demande. */
const LINK_PAUSED = 'COMMUNITY_LINK_PAUSED';

const forbiddenOutcomeOf = (code: string | undefined): JoinCommunityOutcome => ({
  status: code === COOLDOWN ? 'cooldown' : code === LINK_PAUSED ? 'linkPaused' : 'refused',
});

const settleRequested = (queryClient: QueryClient, snapshot: readonly CacheEntry[], communityId: string): JoinCommunityOutcome => {
  restore(queryClient, snapshot);
  patchDetail(queryClient, communityId, (cached) => ({ ...cached, viewerRole: null, requiresJoinApproval: true, viewerJoinRequest: 'pending' }));
  return { status: 'requested' };
};

export async function performJoinCommunity({
  community,
  deps,
  via,
}: {
  readonly community: CommunitySummary;
  readonly deps: CommunityActionDeps;
  readonly via?: JoinDoor;
}): Promise<JoinCommunityOutcome> {
  if (!deps.isOnline()) return { status: 'offline' };
  const { queryClient } = deps;
  const snapshot = snapshotOf(queryClient);
  const validating = community.requiresJoinApproval === true;
  if (validating) {
    patchDetail(queryClient, community.id, (cached) => ({ ...cached, viewerJoinRequest: 'pending' }));
  } else {
    patchDetail(queryClient, community.id, (cached) => ({ ...cached, viewerRole: 'member', memberCount: cached.memberCount + 1 }));
  }

  const result = await changeMembership(deps, community.id, 'join', via);
  if (result.ok && result.data === 'pending') return settleRequested(queryClient, snapshot, community.id);
  if (!result.ok && result.status !== 409) {
    restore(queryClient, snapshot);
    if (result.status !== 403) return { status: 'error' };
    return forbiddenOutcomeOf(result.code);
  }
  if (!result.ok || validating) {
    restore(queryClient, snapshot);
    patchDetail(queryClient, community.id, (cached) => ({ ...cached, viewerRole: 'member', viewerJoinRequest: null }));
    void queryClient.invalidateQueries({ queryKey: [...DETAIL_PREFIX] });
  }
  const joined: CommunitySummary = { ...community, viewerRole: 'member', viewerJoinRequest: null, memberCount: community.memberCount + 1 };
  const list = queryClient.getQueryData<InfiniteData<CommunityPage, number>>(communitiesQueryKey(''));
  if (list !== undefined) queryClient.setQueryData(communitiesQueryKey(''), prepend(list, joined));
  void queryClient.invalidateQueries({ queryKey: [...LIST_PREFIX], refetchType: 'none' });
  void queryClient.invalidateQueries({ queryKey: communityConversationsQueryKey(community.id) });
  void queryClient.invalidateQueries({ queryKey: communityPostsQueryKey(community.id) });
  return { status: 'joined' };
}

export async function performLeaveCommunity({
  community,
  deps,
}: {
  readonly community: CommunitySummary;
  readonly deps: CommunityActionDeps;
}): Promise<LeaveCommunityOutcome> {
  if (!deps.isOnline()) return { status: 'offline' };
  const { queryClient } = deps;
  const snapshot = snapshotOf(queryClient);
  removeFromLists(queryClient, community.id);

  const result = await changeMembership(deps, community.id, 'leave');
  if (!result.ok && result.status !== 404) {
    restore(queryClient, snapshot);
    return { status: 'error' };
  }
  patchDetail(queryClient, community.id, (cached) => ({ ...cached, viewerRole: null, memberCount: Math.max(0, cached.memberCount - 1) }));
  queryClient.removeQueries({ queryKey: communityConversationsQueryKey(community.id) });
  queryClient.removeQueries({ queryKey: communityPostsQueryKey(community.id) });
  void queryClient.invalidateQueries({ queryKey: [...LIST_PREFIX], refetchType: 'none' });
  return { status: 'left' };
}

/**
 * **AJOUTER UNE CONVERSATION À LA COMMUNAUTÉ** (#21932) — miroir
 * `CommunityAddChannelViewModel.addConversation`, OPTIMISTE : la ligne entre
 * en tête des conversations de la communauté et `conversationCount` monte au
 * geste ; la réponse de la passerelle remplace la ligne provisoire, un refus
 * (403, 404, 409) ou une panne rend exactement le cache d'avant. Hors ligne,
 * rien ne part.
 */
export type AddConversationOutcome = { readonly status: 'added' | 'refused' | 'offline' | 'error' } | CommunityAdditionRefusal;

const REFUSALS: ReadonlySet<number> = new Set([403, 404, 409]);

type ConversationsData = InfiniteData<CommunityConversationPage, number>;

const provisionalRowOf = (conversation: Conversation): CommunityConversation => ({
  id: conversation.id,
  identifier: conversation.identifier ?? null,
  title: conversation.title ?? null,
  type: conversation.type,
  avatar: conversation.avatar ?? null,
  description: null,
  memberCount: conversation.memberCount,
  lastMessageAt: null,
});

const withRow = (data: ConversationsData, row: CommunityConversation): ConversationsData => ({
  ...data,
  pages: data.pages.map((page, index) =>
    index === 0 ? { ...page, conversations: [row, ...page.conversations.filter((known) => known.id !== row.id)] } : { ...page, conversations: page.conversations.filter((known) => known.id !== row.id) },
  ),
});

async function addConversationToCommunity(deps: CommunityActionDeps, communityId: string, conversationId: string) {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true as const, data: null };
  return deps.transport.request<unknown>({ method: 'POST', path: communitiesEndpoints.byIdConversationsByConversationId(communityId, conversationId) });
}

export async function performAddConversationToCommunity({
  community,
  conversation,
  deps,
}: {
  readonly community: CommunitySummary;
  readonly conversation: Conversation;
  readonly deps: CommunityActionDeps;
}): Promise<AddConversationOutcome> {
  if (!deps.isOnline()) return { status: 'offline' };
  const { queryClient } = deps;
  const key = communityConversationsQueryKey(community.id);
  const snapshot: readonly CacheEntry[] = [...snapshotOf(queryClient), [key, queryClient.getQueryData(key)]];
  void queryClient.cancelQueries({ queryKey: key });
  const listed = queryClient.getQueryData<ConversationsData>(key);
  if (listed !== undefined) queryClient.setQueryData(key, withRow(listed, provisionalRowOf(conversation)));
  patchDetail(queryClient, community.id, (cached) => ({ ...cached, conversationCount: cached.conversationCount + 1 }));

  const result = await addConversationToCommunity(deps, community.id, conversation.id);
  if (!result.ok) {
    restore(queryClient, snapshot);
    return communityAdditionRefusalOf(result) ?? { status: REFUSALS.has(result.status) ? 'refused' : 'error' };
  }
  const served = result.data === null ? null : decodeCommunityConversation(result.data);
  const now = queryClient.getQueryData<ConversationsData>(key);
  if (served !== null && now !== undefined) queryClient.setQueryData(key, withRow(now, served));
  patchConversation(queryClient, conversation.id, (known) => ({ ...known, communityId: community.id }));
  void queryClient.invalidateQueries({ queryKey: [...LIST_PREFIX], refetchType: 'none' });
  return { status: 'added' };
}
