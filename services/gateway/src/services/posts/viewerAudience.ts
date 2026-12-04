/**
 * L'audience d'un VIEWER pour la visibilité d'un post — sortie de
 * `PostService` le 2026-09-02 (le fichier avait grossi de huit lignes sur `dev`
 * au-dessus de sa dette gelée, cliquet #4426 ; on extrait par responsabilité,
 * jamais par tranche).
 *
 * Miroir de `PostFeedService.buildVisibilityFilter` : l'audience FRIENDS/EXCEPT
 * est friends ∪ contacts DM, pour que la lecture d'un post seul, l'enregistrement
 * d'une vue et le fil appliquent LA MÊME règle (G5, divergence story-sota §4).
 * Sans cet alignement, un contact DM non-ami voyait une story dans son fil mais
 * son `POST /view` était rejeté : aucun `PostView`, aucun `story:viewed`, et
 * l'auteur ne voyait jamais cette vue.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { PostVisibility } from '@meeshy/shared/prisma/client';
import { buildPostVisibilityOrFilter } from './postVisibility';
import { getCommunityCoMemberIds, getReadableCommunityIds } from './communityVisibility';
import { loadFeedCircles, loadFeedFriendIds } from './feedFriends';
import { blockedIdsAroundViewer } from '../ContactDirectoryService';

/** Le fragment Prisma `where` qui impose la visibilité d'un post à un viewer. */
export async function buildViewerVisibilityFilter(prisma: PrismaClient, viewerUserId?: string) {
  if (!viewerUserId) {
    return { visibility: PostVisibility.PUBLIC };
  }
  const [friendIds, dmContactIds, communityCoMemberIds, circles, readableCommunityIds, separatedAuthorIds] = await Promise.all([
    loadFeedFriendIds({ prisma, userId: viewerUserId }),
    directConversationContactIds(prisma, viewerUserId),
    getCommunityCoMemberIds(prisma, viewerUserId),
    loadFeedCircles({ prisma, userId: viewerUserId }),
    getReadableCommunityIds(prisma, viewerUserId),
    blockedIdsAroundViewer(prisma, viewerUserId),
  ]);
  const audienceIds = [...new Set([...friendIds, ...dmContactIds])];
  /* LE BLOCAGE EST POSÉ ICI DEPUIS #20720, ET LA DÉCISION DE #7184 EST RENVERSÉE.
     Ce filtre garde QUATRE accès, et lui seul : `PostService.getPostById`,
     `recordMediaDownloads`, `recordView` et `recordEngagementBatch`. Aucun
     d'eux n'appelle `canUserConsumePost` — mesuré le 2026-11-27 : `PostService`
     n'importe de `postVisibility` que `isEphemeralPostType` et `RepostPassage`.
     La phrase de #7184 qui déléguait la règle au verdict de consommation disait
     une INTENTION, jamais un état, et #20717 l'a rendue PLUS crédible en faisant
     enfin recevoir la règle au délégataire — sans qu'aucun de ces quatre
     appelants l'appelle pour autant.

     Les deux raisons écrites du refus de #7184 ne tiennent plus :
     — « une règle d'audience de LISTE sur le chemin d'un post nommé » : la
       séparation N'EST PAS une règle d'audience. C'est un refus d'accès, qui
       vaut quelle que soit la visibilité, `PUBLIC` comprise ;
     — « deux lectures à chaque suppression » : `deletePost` n'appelle PAS ce
       filtre (il lit la ligne nue et exige l'auteur ou un rôle de plateforme).
       Le coût invoqué portait sur un appel qui n'existe pas.

     `deletePost` reste donc SANS règle de blocage, et c'est écrit chez lui :
     supprimer SA publication ne concerne aucun blocage, et un modérateur n'est
     pas un lecteur.

     Le coût ici est de deux lectures de PLUS, dans le `Promise.all` qui en fait
     déjà cinq : la latence ne bouge pas. Et la clause que le filtre pose fait ce
     qu'un contrôle d'auteur écrit à la main sur le chemin unitaire ne ferait
     pas — elle retire aussi la COPIE d'un contenu éphémère par
     `snapshotAuthorId`.

     FERMÉ : `blockedIdsAroundViewer` propage son échec. L'appelant répond 500,
     jamais un contenu. */
  return buildPostVisibilityOrFilter(viewerUserId, audienceIds, communityCoMemberIds, separatedAuthorIds, circles, readableCommunityIds);
}

/**
 * Contacts DM (autres membres actifs des conversations directes du viewer).
 * Miroir de `PostFeedService.getDirectConversationContactIds` sans le cache
 * Redis : le seul appelant chaud est `recordView`, une fois par vue.
 */
export async function directConversationContactIds(prisma: PrismaClient, userId: string): Promise<string[]> {
  try {
    const myMemberships = await prisma.participant.findMany({
      where: { userId, isActive: true, conversation: { type: 'direct' } },
      select: { conversationId: true },
    });
    const conversationIds = myMemberships.map((m) => m.conversationId);
    if (conversationIds.length === 0) return [];

    const otherMembers = await prisma.participant.findMany({
      where: {
        conversationId: { in: conversationIds },
        userId: { not: userId },
        isActive: true,
      },
      select: { userId: true },
    });
    return [...new Set(otherMembers.map((m) => m.userId).filter(Boolean) as string[])];
  } catch {
    return [];
  }
}
