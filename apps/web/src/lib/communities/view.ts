import { colorForName } from '@meeshy/shared/utils/conversation-colors';
import type { InfiniteData } from '@tanstack/react-query';

import type { Conversation } from '@/lib/api/types';
import { searchTermOf, type CommunityConversation, type CommunityPage, type CommunitySummary } from '@/lib/api/communities';

/**
 * **LES RÈGLES PURES DES ÉCRANS DE COMMUNAUTÉ** (#6364) — ce que la liste, la
 * carte, le détail et la création affichent, sans DOM ni requête.
 */

export { compactCount } from '@/lib/view/compact-count';

/**
 * La teinte d'une communauté — miroir `APICommunity.toCommunity()`, qui la
 * dérive de son NOM par `DynamicColorGenerator.colorForName`. Même fonction,
 * même palette que la passerelle et Android (`@meeshy/shared`) : une même
 * communauté porte la même couleur sur les trois plateformes.
 */
export function communityAccent(name: string): string {
  return colorForName(name);
}

export const bannerBackground = (accent: string): string =>
  `linear-gradient(135deg, color-mix(in srgb, ${accent} 80%, var(--color-media-backdrop)), color-mix(in srgb, ${accent} 40%, var(--color-media-backdrop)))`;

export function conversationTitleOf(conversation: Pick<CommunityConversation, 'title' | 'identifier'>, untitled: string): string {
  return conversation.title ?? conversation.identifier ?? untitled;
}

/**
 * **LE DÉTAIL SE PEINT DEPUIS LA LISTE** — la carte déjà reçue, cherchée dans
 * toutes les listes en cache (la liste complète et chaque recherche), par id
 * ou par identifiant : l'adresse `/communities/mshy_…` est aussi valable que
 * `/communities/<id>` (`GET /communities/:id` accepte les deux). `undefined`
 * plutôt que `null` : c'est ce que `initialData` lit comme « rien en cache ».
 */
export function findCachedCommunity(
  lists: ReadonlyArray<InfiniteData<CommunityPage, number> | undefined>,
  communityId: string,
): CommunitySummary | undefined {
  return lists
    .flatMap((list) => list?.pages ?? [])
    .flatMap((page) => page.communities)
    .find((community) => community.id === communityId || community.identifier === communityId);
}

/**
 * **LA RECHERCHE SE PEINT DEPUIS LE CACHE** — la liste complète déjà reçue,
 * filtrée comme la passerelle filtre (nom ou identifiant, insensible à la
 * casse), sert de `placeholderData` pendant que la requête part. Taper « clu »
 * montre donc aussitôt « Club de lecture » ; la réponse serveur complète
 * ensuite ce que la première page ne portait pas. iOS, lui, vide la grille le
 * temps de la requête.
 */
export function cachedSearchPlaceholder(
  cached: InfiniteData<CommunityPage, number> | undefined,
  search: string,
): InfiniteData<CommunityPage, number> | undefined {
  const term = searchTermOf(search).toLowerCase();
  if (term === '' || cached === undefined) return undefined;
  const communities = cached.pages
    .flatMap((page) => page.communities)
    .filter((community) => community.name.toLowerCase().includes(term) || community.identifier.toLowerCase().includes(term));
  return { pages: [{ communities, nextOffset: null }], pageParams: [0] };
}

export type MembershipAction = 'join' | 'request' | 'requested' | 'declined' | 'leave' | 'none';

/**
 * **LE GESTE D'ADHÉSION QUE LE DÉTAIL OFFRE** (#6378) — miroir
 * `CommunityDetailView.actionsSection` : « Rejoindre » à un non-membre d'une
 * communauté PUBLIQUE (une privée ne s'ouvre que sur invitation, la passerelle
 * rendrait 403), « Quitter » à un membre qui ne l'a pas créée (la passerelle
 * refuse le départ du créateur), rien sinon. Une communauté qui valide chaque
 * entrée se DEMANDE, puis se lit « Demande envoyée » (#19868), puis « Demande refusée »
 * jusqu'à la fin du délai servi (#19879) — et rien tant que le rôle du
 * lecteur n'est pas SERVI : un bouton deviné serait un contrôle qui ment.
 */
export function membershipActionOf(community: CommunitySummary, viewerId: string | null, now: Date = new Date()): MembershipAction {
  if (viewerId === null || community.viewerRole === undefined) return 'none';
  if (community.createdBy === viewerId) return 'none';
  if (community.viewerRole !== null) return 'leave';
  if (community.isPrivate) return 'none';
  if (community.requiresJoinApproval !== true) return 'join';
  if (community.viewerJoinRequest === 'pending') return 'requested';
  const retryAt = community.viewerJoinRetryAt;
  return typeof retryAt === 'string' && Date.parse(retryAt) > now.getTime() ? 'declined' : 'request';
}

/** Qui peut inviter (#6376) — la règle de `POST /communities/:id/invite` : un membre invite ; dans une communauté privée, administrateurs et modérateurs seulement. */
export function canInviteOf(community: CommunitySummary): boolean {
  const role = community.viewerRole;
  if (role === null || role === undefined) return false;
  return !community.isPrivate || role === 'admin' || role === 'moderator';
}

/**
 * Qui publie DANS une communauté (#21454) — la règle de `mayPublishInCommunity`
 * (passerelle) : un membre actif, quel que soit son rôle, ou le créateur. Un
 * rôle non servi vaut « pas membre » : l'action ne s'offre qu'à qui la
 * passerelle acceptera, et la passerelle reste juge (403).
 */
export function canPublishIn(community: CommunitySummary, viewerId: string | null): boolean {
  if (viewerId === null) return false;
  if (community.createdBy === viewerId) return true;
  return community.viewerRole !== null && community.viewerRole !== undefined;
}

/**
 * Qui SIGNALE une communauté (#21975) — la règle de `verifierCible` (#21973) :
 * tout lecteur inscrit, sauf son créateur. La passerelle reste juge de la
 * portée d'une communauté privée (404 si le lecteur ne l'a jamais atteinte).
 */
export function canReportCommunity(community: CommunitySummary, viewerId: string | null): boolean {
  return viewerId !== null && community.createdBy !== viewerId;
}

/** Une arrivée par l'adresse PARTAGÉE de la communauté (`?via=link`, #20330) — toute autre ouverture est directe. */
export function arrivesThroughLink(search: URLSearchParams): boolean {
  return search.get('via') === 'link';
}

/**
 * Ce que l'écran dit sous le geste d'entrée (#20330) : l'échec du geste s'il y
 * en a un ; sinon, arrivé par un lien qu'un intendant a mis en pause, la pause
 * se dit AVANT le geste — le détail la sert à tout lecteur (#19661). Rien
 * d'avance sans lien, avec un lien actif ou un état non servi, ni à un membre.
 */
export function membershipNoticeOf<Failure extends string>({
  action,
  throughLink,
  community,
  failure,
}: {
  readonly action: MembershipAction;
  readonly throughLink: boolean;
  readonly community: CommunitySummary;
  readonly failure: Failure | null;
}): Failure | 'linkPaused' | null {
  if (failure !== null) return failure;
  const entering = action === 'join' || action === 'request';
  return entering && throughLink && community.joinLinkPaused === true ? 'linkPaused' : null;
}

const ADMINISTERS_CONVERSATION: ReadonlySet<string> = new Set(['creator', 'admin']);

/**
 * Qui ajoute une conversation à une communauté (#21932) — la règle de
 * `POST /communities/:id/conversations/:conversationId` : l'administrateur ou
 * le créateur de la communauté. La passerelle reste juge (403).
 */
export function canAddConversationsTo(community: CommunitySummary, viewerId: string | null): boolean {
  if (viewerId === null) return false;
  return community.createdBy === viewerId || community.viewerRole === 'admin';
}

/**
 * Ce que la feuille « Ajouter une conversation » propose (#21932) : les
 * conversations que le lecteur administre (rôle servi `creator` ou `admin`,
 * la seconde moitié de la règle de la passerelle), hors tête-à-tête et hors
 * celles déjà dans cette communauté. Celle d'une autre communauté est
 * proposée, son déplacement confirmé par la feuille ; la passerelle exige
 * d'administrer la source comme la cible.
 */
export function addableConversationsOf(conversations: readonly Conversation[], communityId: string): readonly Conversation[] {
  return conversations.filter(
    (conversation) =>
      ADMINISTERS_CONVERSATION.has(conversation.currentUserRole ?? '') &&
      conversation.type !== 'direct' &&
      conversation.communityId !== communityId,
  );
}

export function belongsToAnotherCommunity(conversation: Conversation, communityId: string): boolean {
  return (conversation.communityId ?? '') !== '' && conversation.communityId !== communityId;
}
