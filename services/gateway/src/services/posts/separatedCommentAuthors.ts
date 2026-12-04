/**
 * LES COMMENTAIRES D'UN AUTEUR SÉPARÉ DU LECTEUR NE SE SERVENT PAS (#20205).
 *
 * #16894 a retiré de l'APERÇU embarqué dans un post les commentaires d'un
 * auteur qu'un blocage sépare du lecteur ; la liste complète
 * (`GET /posts/:id/comments`) et les réponses d'un commentaire les servaient
 * encore, à un geste de distance. La séparation se lit par la même loi que les
 * fils (`blockedIdsAroundViewer`, les deux sens confondus) et se pose DANS la
 * requête : filtrée après lecture, une page reviendrait courte avec un
 * `hasMore` faux.
 *
 * Échec fermé : une lecture des blocages qui lève fait échouer la liste — on ne
 * sert pas un fil sans savoir ce qu'il doit taire.
 *
 * Les compteurs (`Post.commentCount`, `PostComment.replyCount`) restent BRUTS :
 * ils ne nomment personne, et un compte par lecteur coûterait une requête par
 * commentaire de la page. Un lecteur peut donc lire « 3 réponses » et en voir
 * deux — décision écrite, pas un oubli.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { blockedIdsAroundViewer } from '../ContactDirectoryService';
import { isBlockedWithAny } from '../../utils/blocking';

export async function separatedCommentAuthors(
  prisma: PrismaClient,
  viewerId: string | undefined,
): Promise<string[]> {
  return viewerId ? blockedIdsAroundViewer(prisma, viewerId) : [];
}

/** Rien à écarter ⇒ aucune clause : un `notIn: []` coûterait un niveau de plan pour rien. */
export function withoutSeparatedAuthors(separated: readonly string[]) {
  return separated.length > 0 ? [{ authorId: { notIn: [...separated] } }] : [];
}

/**
 * Une ACTION sur un commentaire (le traduire, y réagir) se refuse à qui un
 * blocage sépare d'un des DEUX auteurs du contenu qu'elle touche — celui du
 * COMMENTAIRE (#20216) et celui du POST qui le porte (#20721) —, dans un sens
 * ou dans l'autre : la liste tait ce commentaire, un identifiant gardé d'avant
 * le blocage ne le rouvre pas. Le refus prend la forme d'un commentaire absent.
 * Fermé : une lecture qui ne conclut pas répond « séparé ».
 *
 * ─── POURQUOI LES DEUX AUTEURS, ET POURQUOI ICI ───────────────────────────
 *
 * « On ne réagit que sur ce qu'on peut voir » (décision du porteur du
 * 2026-12-03, #20721). #20717 a fermé la LECTURE d'une publication chez
 * `canUserConsumePost` ; le verdict d'INTERACTION, lui, ne lit aucun blocage
 * (`canUserInteractWithPost` → `canUserViewPost`), donc réagir à un commentaire
 * sur la publication d'un auteur qui vous a bloqué restait ouvert — exactement
 * l'asymétrie inverse de la règle du dépôt (voir ⊇ interagir).
 *
 * La règle ne peut PAS vivre dans le verdict d'interaction, et c'est une
 * contrainte trouvée en énumérant ses appelants, pas un choix de style :
 * `canUserInteractWithThread` en a QUATRE, dont DEUX sont les chemins de
 * RETRAIT d'une réaction (`comment:reaction-remove`, `DELETE …/like`). Or
 * retirer SA réaction reste PERMIS — le geste ne sert rien du commentaire et
 * défait ce que le lecteur avait posé avant le blocage. L'y poser enfermerait
 * donc une réaction qu'on ne pourrait plus défaire.
 *
 * Elle vit ici, dans la loi des auteurs du FIL, que seuls les chemins d'AJOUT
 * et de LECTURE interrogent. Les deux emplacements rendent le même verdict sur
 * le cas nominal et divergent exactement sur le retrait.
 *
 * Le coût est d'au plus deux lectures indexées EN PARALLÈLE
 * (`@@index([blockedUserIds])`), une seule quand l'auteur commente son propre
 * post — le cas le plus fréquent d'un fil. Sur les chemins de LECTURE,
 * `canUserConsumeThread` lit déjà l'auteur du post : la redondance est ASSUMÉE,
 * parce qu'une garde qui s'appuie sur la lecture d'une voisine se rouvre en
 * silence le jour où la voisine change (§ « Une garde de confidentialité se
 * relit CHEZ ELLE »).
 */
export function threadContentAuthorsSeparatedFrom(
  prisma: Pick<PrismaClient, 'user'>,
  thread: {
    readonly authorId?: string | null;
    readonly post?: { readonly authorId?: string | null } | null;
  },
  viewerId: string,
): Promise<boolean> {
  return isBlockedWithAny(prisma, viewerId, [thread.authorId, thread.post?.authorId]);
}
