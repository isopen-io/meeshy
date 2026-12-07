import { conversationEngagementForDay, type ConversationEngagementSnapshot } from '@meeshy/shared/types/engagement-scale';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';

/**
 * **LA LIGNE D'UN AMI** (#22495, A1–A9, iso `FriendRow` iOS) — lois pures, sans DOM ni requête : ce que la ligne
 * MONTRE et ce qu'elle DIT, à partir de ce qui est servi. Une donnée absente n'a pas d'élément : rien n'est deviné.
 *
 * - **La flamme** (A4) : la série en cours du DIRECT avec la personne, lue dans son instantané d'engagement (le cache
 *   de la liste des conversations, ou la socket), jamais une requête par ligne. Pas de série, pas de flamme.
 * - **Le détail** (A6) : le cercle · la distance, pour un Sang qui la partage · « Vu il y a … », hors ligne seulement.
 * - **La présence ne s'écrit pas** (A7) : le point de l'avatar la montre, la phrase lue la dit.
 * - **La phrase lue** (A9) : nom, cercle, présence, flamme, distance, batterie, écoute — ce qui est montré, rien d'autre.
 */

/** La série en cours aujourd'hui, en jours ; `null` sans série (aucun instantané, ou série tombée). */
export function friendFlameDays(snapshot: ConversationEngagementSnapshot | undefined, today: string): number | null {
  if (snapshot === undefined) return null;
  const days = conversationEngagementForDay(snapshot, today).streakDays;
  return days > 0 ? days : null;
}

/**
 * Une flamme À GARDER aujourd'hui (D2) : la série court encore (le dernier geste date d'hier, ou d'avant une coupure)
 * mais rien n'a été fait AUJOURD'HUI — sans geste avant minuit, elle s'éteint.
 */
export function flameToKeepToday(snapshot: ConversationEngagementSnapshot | undefined, today: string): boolean {
  if (snapshot === undefined || snapshot.day === null) return false;
  const shown = conversationEngagementForDay(snapshot, today);
  return shown.streakDays > 0 && snapshot.day !== today && shown.todayPoints === 0;
}

type DirectConversation = {
  readonly id: string;
  readonly type: string;
  readonly participants: readonly { readonly userId?: string | null | undefined }[];
  readonly lastMessageAt?: Instant;
  readonly updatedAt?: Instant;
  readonly createdAt?: Instant;
};

type Instant = string | Date | null | undefined;

const timeOf = (value: Instant): number => {
  const parsed = value === null || value === undefined ? Number.NaN : value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
};

const recencyOf = (conversation: DirectConversation): number =>
  Math.max(timeOf(conversation.lastMessageAt), timeOf(conversation.updatedAt), timeOf(conversation.createdAt));

/**
 * Le DIRECT le plus récent avec chaque personne, lu dans les conversations déjà en cache — un groupe n'en est pas
 * un. Le lecteur lui-même n'est la clé d'aucun direct.
 */
export function directsByPeer<C extends DirectConversation>(conversations: readonly C[], viewerId: string | null): ReadonlyMap<string, C> {
  const byPeer = new Map<string, C>();
  for (const conversation of conversations) {
    if (conversation.type !== 'direct') continue;
    const peer = conversation.participants.find((participant) => participant.userId != null && participant.userId !== '' && participant.userId !== viewerId)?.userId;
    if (peer === undefined || peer === null) continue;
    const known = byPeer.get(peer);
    if (known === undefined || recencyOf(conversation) > recencyOf(known)) byPeer.set(peer, conversation);
  }
  return byPeer;
}

/**
 * **LA PLACE DE LA LIGNE AUTOUR DE L'AVATAR** (A3, iso `FriendRowLayout` iOS) — l'orbite d'écoute déborde du cercle de
 * `reach` px. L'écart entre l'avatar et le nom, et le bord devant l'avatar, sont les MÊMES avec ou sans écoute : le nom
 * ne bouge pas quand l'orbite paraît, et les noms d'une liste restent alignés. Seuls le haut et le bas de la ligne
 * s'ouvrent pendant une écoute, pour que l'orbite ne morde pas sur la ligne voisine.
 */
export type FriendRowLayout = {
  /** Le bord devant l'avatar : l'orbite y tient (iOS `MeeshySpacing.xl`). */
  readonly leading: number;
  /** L'écart avatar–nom : la portée de l'orbite et un souffle (iOS `max(mdPlus, ⌈reach + xs⌉)`). */
  readonly gap: number;
  /** Le haut et le bas de la ligne : 8 au repos, la portée de l'orbite et un souffle pendant une écoute. */
  readonly block: number;
};

export function friendRowLayoutOf({ reach, listening }: { readonly reach: number; readonly listening: boolean }): FriendRowLayout {
  return {
    leading: 20,
    gap: Math.max(14, Math.ceil(reach + 4)),
    block: listening ? Math.max(8, Math.ceil(reach + 2)) : 8,
  };
}

/** Un cercle se montre : tout niveau servi au-dessus de Public. */
const CIRCLES: readonly RelationLevel[] = ['COMMUNITY', 'ACQUAINTANCE', 'FRIEND', 'CLOSE', 'BLOOD'];

export type FriendDetail = {
  readonly circle: RelationLevel | null;
  /** « à 3,2 km », déjà écrite — seulement pour un Sang qui la partage. */
  readonly distance: string | null;
  /** « Vu il y a 12 min », déjà écrit — seulement hors ligne, quand la passerelle sert le dernier passage. */
  readonly seen: string | null;
};

export function friendDetailOf(params: {
  readonly level: RelationLevel | null;
  readonly distance: string | null | undefined;
  readonly presence: UserPresenceStatus;
  readonly seen: string | null | undefined;
}): FriendDetail {
  const circle = params.level !== null && CIRCLES.includes(params.level) ? params.level : null;
  return {
    circle,
    distance: circle === 'BLOOD' && params.distance != null && params.distance !== '' ? params.distance : null,
    seen: params.presence === 'online' || params.seen == null || params.seen === '' ? null : params.seen,
  };
}

/** Le détail a-t-il quelque chose à montrer ? Sans rien, la ligne n'a pas de troisième ligne. */
export const hasFriendDetail = (detail: FriendDetail): boolean => detail.circle !== null || detail.distance !== null || detail.seen !== null;

/** Le mot de présence que la phrase lue porte : en ligne, absent ; hors ligne, aucun (le dernier passage le dit). */
export type FriendPresenceWord = 'online' | 'away';

export function friendPresenceWordOf(status: UserPresenceStatus): FriendPresenceWord | null {
  if (status === 'online') return 'online';
  return status === 'offline' ? null : 'away';
}

/** Les morceaux de la phrase lue, déjà traduits ; un morceau absent ne se dit pas. */
export type FriendSpeechParts = {
  readonly name: string;
  readonly circle?: string | undefined;
  readonly presence?: string | undefined;
  readonly seen?: string | undefined;
  readonly flame?: string | undefined;
  readonly distance?: string | undefined;
  readonly battery?: string | undefined;
  readonly listening?: string | undefined;
};

const SPEECH_ORDER = ['name', 'circle', 'presence', 'seen', 'flame', 'distance', 'battery', 'listening'] as const satisfies readonly (keyof FriendSpeechParts)[];

/** La phrase de la ligne, dans l'ordre d'iOS : nom, cercle, présence, flamme, distance, batterie, écoute. */
export function friendSpeechOf(parts: FriendSpeechParts): string {
  return SPEECH_ORDER.map((key) => parts[key])
    .filter((part): part is string => part !== undefined && part !== '')
    .join(', ');
}

/**
 * Les flammes d'amitié À GARDER aujourd'hui (D2) : parmi les directs avec un AMI (le panier `accepted`), ceux dont la
 * série court sans geste aujourd'hui. Tout vient du cache — aucune requête de son fait.
 */
export function flamesToKeepToday<C extends DirectConversation>(params: {
  readonly conversations: readonly C[];
  readonly friendIds: ReadonlySet<string>;
  readonly viewerId: string | null;
  readonly engagementOf: (conversation: C) => ConversationEngagementSnapshot | undefined;
  readonly today: string;
}): number {
  let count = 0;
  for (const [peer, conversation] of directsByPeer(params.conversations, params.viewerId)) {
    if (params.friendIds.has(peer) && flameToKeepToday(params.engagementOf(conversation), params.today)) count += 1;
  }
  return count;
}

/**
 * **D2 — LA FLAMME DE LA PORTE « AMIS »** : rien n'attend (ni demande, ni invitation en duo) et au moins une flamme
 * d'amitié est à garder aujourd'hui → la porte pose la flamme ambre, sans chiffre. Le duo en cours pose déjà la sienne :
 * une seule flamme.
 */
export function doorShowsKeepFlame({ pending, play, toKeep }: { readonly pending: number; readonly play: boolean; readonly toKeep: number }): boolean {
  return pending === 0 && !play && toKeep > 0;
}
