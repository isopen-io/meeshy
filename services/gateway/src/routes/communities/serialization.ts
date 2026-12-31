/**
 * Mise en forme des communautés pour la réponse HTTP.
 */
import { userMinimalSchema } from '@meeshy/shared/types/api-schemas';
import { unescapeSerializedText } from '../../utils/serialized-text';
import { activeMembers, servedCommunity } from '../../services/community-activity-reads';

type CommunityWithCount = {
  _count: { members: number; Conversation: number };
  deletedAt: Date | null;
  members?: unknown;
  [key: string]: unknown;
};

/**
 * Aplatit l'agrégat Prisma `_count` vers les champs `memberCount` /
 * `conversationCount` que `communitySchema` déclare.
 *
 * Toute route qui rend une communauté DOIT passer par ici avant `reply.send` :
 * fast-json-stringify sérialise strictement contre le schéma de réponse et
 * laisse tomber sans bruit l'objet brut `_count`, qu'aucun schéma ne déclare —
 * sans l'aplatissement le client lit toujours 0. `members` est retiré au
 * passage : `communitySchema` ne le porte pas, le sérialiseur l'effacerait de
 * toute façon.
 *
 * C'est la même loi que celle qui vidait `creator` et `members[]` en `{}` sur
 * `GET /communities/search` (§ « Un schéma de réponse sans `properties`
 * EFFACE » dans le CLAUDE.md de la passerelle) : le schéma de réponse décide
 * seul de ce qui sort, et un champ que la requête produit sous un autre NOM
 * n'existe pas pour lui.
 *
 * `isActive` y est dérivé de `deletedAt` (#21110) : la colonne de même nom ne se sert plus.
 */
export function flattenCommunityCounts(community: CommunityWithCount) {
  const { _count, members: _members, ...rest } = community;
  return {
    ...communityTextAsWritten(servedCommunity(rest)),
    memberCount: _count.members,
    conversationCount: _count.Conversation
  };
}

/**
 * Le nom et la description d'une communauté TELS QU'ÉCRITS (#20063). Avant #16786, une entrée qui portait un `<`
 * était stockée sérialisée par DOMPurify (« Tom &amp; Jerry &lt;3 ») ; les écritures depuis sont telles
 * qu'écrites, mais les lignes anciennes gardent leurs entités. Les servir décodées, à chaque porte qu'un client
 * lit, répare les trois clients — applications déjà installées comprises — sans migration de données. Une seule
 * passe (`unescapeSerializedText`) : « &amp;lt; » se lit « &lt; », jamais « < ». Un champ absent ou non textuel
 * sort inchangé.
 */
export function communityTextAsWritten<T extends object>(community: T): T {
  const text = community as { readonly name?: unknown; readonly description?: unknown };
  return {
    ...community,
    ...(typeof text.name === 'string' ? { name: unescapeSerializedText(text.name) } : {}),
    ...(typeof text.description === 'string' ? { description: unescapeSerializedText(text.description) } : {}),
  };
}

/**
 * Schéma de réponse d'UNE conversation de communauté — la liste FERMÉE que
 * servent `GET /communities/:id/conversations` (par élément) et
 * `POST /communities/:id/conversations/:conversationId` (l'objet rendu).
 *
 * Les deux handlers chargent la conversation par le MÊME `include`
 * (`participants`, dont `user` en `select`), et un `include` rend TOUTES les
 * colonnes scalaires de `Participant` : sa propre présence (`isOnline`,
 * `lastActiveAt` de la ligne), mais aussi `sessionTokenHash` — le SHA-256 du
 * jeton de session anonyme — et le composite `anonymousSession` (adresse IP,
 * empreinte d'appareil). Seule une liste fermée les retient à la
 * sérialisation : la route POST a servi `additionalProperties: true` jusqu'au
 * 2026-08-26 et publiait tout cela à l'admin qui rattachait la conversation.
 * Un site UNIQUE, pour que la seconde route ne puisse plus rouvrir ce que la
 * première ferme.
 *
 * Le handler produit `participants`, jamais `members` (le schéma d'origine
 * déclarait l'inverse), et `user` doit porter `userMinimalSchema` : un
 * `{ type: 'object' }` nu est vidé en `{}` par fast-json-stringify.
 */
export const communityConversationSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    identifier: { type: 'string', nullable: true },
    title: { type: 'string', nullable: true },
    type: { type: 'string', nullable: true },
    description: { type: 'string', nullable: true },
    avatar: { type: 'string', nullable: true },
    banner: { type: 'string', nullable: true },
    isActive: { type: 'boolean', nullable: true },
    memberCount: { type: 'number', nullable: true },
    lastMessageAt: { type: 'string', format: 'date-time', nullable: true },
    communityId: { type: 'string' },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
    participants: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          userId: { type: 'string', nullable: true },
          displayName: { type: 'string', nullable: true },
          role: { type: 'string', nullable: true },
          isActive: { type: 'boolean', nullable: true },
          user: { ...userMinimalSchema, nullable: true }
        }
      }
    },
    _count: {
      type: 'object',
      properties: {
        messages: { type: 'number' },
        participants: { type: 'number' }
      }
    }
  }
} as const;

/**
 * Ce que `GET /communities/:id` charge (#6378) : le créateur, les compteurs, et
 * la SEULE ligne d'adhésion ACTIVE du lecteur — jamais la liste des membres.
 *
 * La route chargeait `members` en entier (avec la présence de chacun) pour
 * savoir si le lecteur en était, puis le jetait à la sérialisation : un
 * parcours de toute la communauté à chaque ouverture, et une ligne
 * laissée par un départ suffisait à rouvrir une communauté
 * privée. Le compteur, lui, comptait les partis.
 */
export function communityDetailInclude(viewerId: string) {
  return {
    creator: { select: { id: true, username: true, displayName: true, avatar: true } },
    members: { where: activeMembershipOf(viewerId), select: { role: true }, take: 1 },
    _count: { select: COMMUNITY_ACTIVE_COUNTS },
  } as const;
}

/**
 * LE prédicat « membre » d'une communauté (#16603) : une ligne
 * `CommunityMember` ACTIVE. Un départ (`POST /leave`) ou un retrait laisse la
 * ligne, datée de `leftAt` ; décider sur la seule EXISTENCE de la ligne
 * rouvrait à un ancien membre la liste, les salons et l'administration d'une
 * communauté PRIVÉE. Toute route qui demande « est-il membre ? » passe ce
 * `where`, dans un `some`, un `include` ou un `findFirst` — jamais une boucle
 * sur `members[]`.
 */
export function activeMembershipOf(userId: string) {
  return { userId, ...activeMembers } as const;
}

/** Les compteurs servis : les seuls membres ACTIFS (#16603) et les seuls salons ACTIFS — ni fermés, ni rendus obsolètes (#19541). */
export const COMMUNITY_ACTIVE_COUNTS = { members: { where: activeMembers }, Conversation: { where: { isActive: true } } } as const;

/**
 * Une communauté telle que la voit `viewerId` : compteurs aplatis et rôle
 * actif du lecteur. Site UNIQUE de la liste et du détail, pour que les deux ne
 * puissent plus diverger sur ce qu'est un membre.
 */
export function communityForViewer<T extends CommunityWithCount & { readonly createdBy: string; readonly members: readonly { readonly role: string }[] }>(
  community: T,
  viewerId: string,
) {
  const currentUserRole = viewerCommunityRole({
    isCreator: community.createdBy === viewerId,
    activeRole: community.members[0]?.role ?? null,
  });
  return {
    ...flattenCommunityCounts(community),
    ...joinLinkStateFor(community.joinLinkPausedAt, currentUserRole),
    currentUserRole,
  };
}

const STEWARD_ROLES: ReadonlySet<string> = new Set(['admin', 'moderator']);

/**
 * L'état du lien d'entrée tel que le lecteur a le droit de le lire (#19661) : tout lecteur sait si le lien est en
 * pause (`joinLinkPaused`) ; seul un intendant (rôle admin ou modérateur actif, ou créateur, servi `admin`) lit
 * l'INSTANT de la pause — pour les autres, il dirait quand un geste de modération a eu lieu.
 */
export function joinLinkStateFor(pausedAt: unknown, currentUserRole: string | null) {
  const paused = pausedAt instanceof Date || typeof pausedAt === 'string';
  const steward = currentUserRole !== null && STEWARD_ROLES.has(currentUserRole);
  return { joinLinkPaused: paused, joinLinkPausedAt: steward && paused ? pausedAt : null };
}

/**
 * Le rôle que le lecteur TIENT dans la communauté, servi en `currentUserRole`
 * (#6378) : sa ligne active, sinon `admin` s'il l'a créée, sinon `null` — le
 * même mot que `Conversation.currentUserRole`. C'est ce champ, pas
 * `members[]` (jamais servi), qui décide « Rejoindre » ou « Quitter » chez les
 * clients.
 */
export function viewerCommunityRole({ isCreator, activeRole }: { readonly isCreator: boolean; readonly activeRole: string | null }): string | null {
  return activeRole ?? (isCreator ? 'admin' : null);
}

/** Le refus unique d'une communauté qui n'existe pas POUR CE LECTEUR (#21978) : le même mot qu'un identifiant inventé. */
export const COMMUNITY_NOT_FOUND = 'Community not found';

/**
 * Une communauté PRIVÉE n'existe pas pour qui n'en est ni membre actif ni créateur (#21978).
 *
 * Toute route qui lui répondait 403 (« elle existe, mais pas pour toi ») là où
 * un identifiant inventé rend 404 servait un ORACLE d'existence : essayer un
 * identifiant suffisait à savoir qu'une communauté privée vivait derrière.
 * `members` est la ligne ACTIVE du lecteur (`activeMembershipOf`) : un ancien
 * membre est un étranger.
 * Une communauté publique n'est jamais cachée : son existence n'est pas un
 * secret, et ses refus explicites restent.
 */
export function hiddenFromViewer(
  community: { readonly isPrivate: boolean; readonly createdBy: string; readonly members: readonly unknown[] },
  viewerId: string,
): boolean {
  return community.isPrivate && community.createdBy !== viewerId && community.members.length === 0;
}
