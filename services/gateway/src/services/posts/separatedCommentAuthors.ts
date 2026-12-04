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
import { isBlockedWithContentAuthors } from './contentAuthorBlock';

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
 * Elle vit ici, dans la loi des auteurs du FIL. Les deux emplacements rendent le
 * même verdict sur le cas nominal et divergent exactement sur le retrait.
 *
 * **Les chemins qui l'interrogent, et l'énumération ne se recopie pas :** AJOUT
 * — `POST …/comments/:id/like`, `comment:reaction-add` ; LECTURE — `POST
 * …/comments/:id/translate`, `comment:reaction-request-sync`, et
 * `GET …/comments/:id/replies` (ajouté par #21498, que la première rédaction de
 * cette phrase avait manqué en affirmant une exhaustivité qu'elle n'avait pas
 * vérifiée). Les deux chemins de RETRAIT ne l'interrogent pas, par décision.
 *
 * > Une énumération de chemins porte DEUX affirmations : « ces chemins
 * > appliquent la règle » — vérifiable — et « ce sont les chemins où elle
 * > s'applique » — presque jamais vérifiée. Avant de se fier à celle-ci,
 * > demander : quel autre GESTE prend ce commentaire pour argument ?
 *
 * Le coût est d'au plus deux lectures indexées EN PARALLÈLE
 * (`@@index([blockedUserIds])`), une seule quand l'auteur commente son propre
 * post — le cas le plus fréquent d'un fil. Sur les chemins de LECTURE,
 * `canUserConsumeThread` lit déjà l'auteur du post : la redondance est ASSUMÉE,
 * parce qu'une garde qui s'appuie sur la lecture d'une voisine se rouvre en
 * silence le jour où la voisine change (§ « Une garde de confidentialité se
 * relit CHEZ ELLE »).
 *
 * ─── ET LE CONTENU QUE LE FIL PORTE, PAS SEULEMENT CELUI QU'IL NOMME ──────
 *
 * Les deux auteurs ci-dessus sont ceux que le fil NOMME. Sur une REPUBLICATION
 * SIMPLE, cela ne suffit pas, et l'audit adversarial du lot l'a mesuré : le fil
 * d'une republication est le sien (#9584), son audience de LECTURE exige AUSSI
 * la racine (`isRepostRootOpen` → `canUserConsumePost`, qui lit le blocage
 * depuis #20717), et l'auteur de la RACINE n'entrait dans aucune des deux
 * lectures du chemin d'AJOUT :
 *
 *     Alice publie. Bob republie. Alice bloque Carol.
 *     `canUserConsumeThread` refuse · le chemin d'AJOUT admettait.
 *
 * C'est-à-dire l'asymétrie que le porteur vient d'abroger, survivante un cran
 * plus loin dans le lot qui la fermait.
 *
 * > Un correctif qui ferme une porte sur le contenu qu'un objet NOMME laisse
 * > ouvert le contenu qu'il PORTE. La question n'est pas « quels auteurs ce fil
 * > cite-t-il ? » mais « de qui est le contenu qu'on touche ? » — et un repost,
 * > une citation, une copie d'éphémère répondent autrement que `authorId`.
 *
 * La loi appelée est `isBlockedWithContentAuthors` (#14242, #14247), celle que
 * les portes de republication, de citation et de partage emploient déjà :
 * l'auteur du post, ceux de sa source et de sa racine, et l'auteur d'ORIGINE
 * d'un contenu copié (`snapshotAuthorId`, seul champ qui nomme encore cet
 * auteur quand la source éphémère a été nettoyée). **Jamais une quatrième
 * réécriture** de la règle — `postVisibility.ts` écrit que le dépôt l'a déjà
 * payée trois fois.
 *
 * Elle n'est interrogée QUE si le fil porte effectivement le contenu d'un autre
 * (`carriesAnotherAuthorsContent`, trois champs de la tranche ACL déjà en main) :
 * une publication ordinaire — l'immense majorité — garde le coût exact d'avant,
 * et le lecteur qui relit son propre contenu ne paie toujours RIEN.
 *
 * Ce volet ne ferme ces auteurs que pour les portes du FIL. `canUserConsumePost`
 * ne les lit toujours pas — c'est **#20723**, qui reste ouverte.
 */
/**
 * Ce fil PORTE-t-il le contenu de quelqu'un d'autre ? Trois champs répondent, et
 * le troisième seul reste quand la source éphémère a été nettoyée.
 *
 * C'est ce prédicat qui garde la publication ORDINAIRE — l'immense majorité — au
 * coût exact d'avant #20721 bis : zéro lecture de plus, et aucune du tout quand
 * le lecteur est l'auteur du commentaire et du post.
 */
function carriesAnotherAuthorsContent(post: ThreadContentPost | null | undefined): boolean {
  return Boolean(post?.repostOfId) || Boolean(post?.originalRepostOfId) || Boolean(post?.snapshotAuthorId);
}

type ThreadContentPost = {
  readonly authorId?: string | null;
  readonly repostOfId?: string | null;
  readonly originalRepostOfId?: string | null;
  readonly snapshotAuthorId?: string | null;
};

export function threadContentAuthorsSeparatedFrom(
  prisma: Pick<PrismaClient, 'user' | 'post'>,
  thread: {
    /**
     * REQUIS, et requis EXPRÈS (#21492). La première rédaction le laissait
     * optionnel et court-circuitait la loi des auteurs portés quand il manquait
     * — « l'absence DÉSARME la garde », exactement la polarité que ce dépôt
     * interdit (`postVisibility.ts` § `PostConsumptionOptions` :
     * « L'ABSENCE fait LIRE, elle ne désarme pas ») et que le lot voisin de la
     * même PR venait d'argumenter en sens inverse pour
     * `ReferenceAccessPost.authorId`. Requis, c'est le COMPILATEUR qui tient la
     * liste des sites ; optionnel, c'est un commentaire — et un cinquième
     * appelant qui l'oublierait n'aurait rien rougi.
     *
     * `CommentThreadAcl` le fournit déjà partout : le rendre requis n'a touché
     * aucun site de production, et c'est la mesure qui le dit.
     */
    readonly postId: string;
    readonly authorId?: string | null;
    readonly post?: ThreadContentPost | null;
  },
  viewerId: string,
): Promise<boolean> {
  const named = isBlockedWithAny(prisma, viewerId, [thread.authorId, thread.post?.authorId]);
  if (!carriesAnotherAuthorsContent(thread.post)) return named;
  return Promise.all([
    named,
    isBlockedWithContentAuthors(prisma, { actorId: viewerId, postId: thread.postId }),
  ]).then(([byName, byCarriedContent]) => byName || byCarriedContent);
}
