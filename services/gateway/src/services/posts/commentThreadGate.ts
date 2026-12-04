/**
 * LA PORTE D'UN COMMENTAIRE NOMMÉ — une seule, pour que la loi des auteurs du
 * fil ne puisse plus être OUBLIÉE par un site (#21498).
 *
 * Avant ce module, chaque geste qui nomme un commentaire chargeait sa tranche
 * ACL (`loadCommentPostAcl`), interrogeait son verdict d'audience, puis
 * appelait — ou pas — `threadContentAuthorsSeparatedFrom`. Sept sites, la même
 * suite de trois appels, et le troisième manquait à
 * `GET …/comments/:commentId/replies` : la liste des réponses d'un commentaire
 * qu'un blocage tait était servie, avec son contenu et la confirmation que le
 * parent existe.
 *
 * > **Une loi qu'on applique en l'APPELANT par son nom à chaque site est une
 * > loi qu'un site finira par ne pas appeler** — c'est le § « Toute nouvelle
 * > surface qui sert un participant l'appelle » du `CLAUDE.md` de la
 * > passerelle, rencontré sur une garde d'accès au lieu d'un sérialiseur. La
 * > réparation durable n'est pas le troisième appel : c'est de n'avoir plus
 * > qu'UN endroit où il puisse manquer.
 *
 * ─── LES TROIS RÉGIMES, ET POURQUOI LE TROISIÈME EXISTE ───────────────────
 *
 * | régime | verdict d'audience | loi des auteurs du fil |
 * |---|---|---|
 * | `read` | `canUserConsumeThread` | oui |
 * | `interact` | `canUserInteractWithThread` | oui |
 * | `interact-undo` | `canUserInteractWithThread` | oui, **mais seulement pour refuser un geste qui ne défait RIEN** |
 *
 * `interact-undo` n'est pas une commodité : c'est la décision du porteur du
 * 2026-12-03 (#20721). **Retirer SA réaction reste permis** — le geste ne sert
 * rien du commentaire et défait ce que le lecteur avait posé avant le blocage.
 * Fondre les deux régimes d'interaction enfermerait une réaction qu'on ne peut
 * plus défaire ; les nommer séparément rend la divergence LISIBLE au site
 * d'appel, là où elle était un appel manquant qu'il fallait remarquer.
 *
 * ─── « DÉFAIRE CE QU'ON N'A JAMAIS POSÉ » N'EST PAS DÉFAIRE (#21495, #21496) ─
 *
 * La phrase de la décision — « le geste ne sert rien du commentaire » — n'est
 * vraie **que lorsqu'il y a quelque chose à défaire.** Quand il n'y a RIEN à
 * retirer, le chemin REST sert l'agrégat du commentaire (`likeCount`, la carte
 * emoji → compte), diffuse un événement social qui NOMME le lecteur, et écrit ;
 * et les deux accusés du chemin socket distinguaient « rien à retirer » d'un
 * « introuvable » — **un bit d'existence par requête**, donc la surveillance
 * d'un identifiant détenu d'avant le blocage, contre la doctrine de #20216
 * (« la liste le tait, un identifiant gardé d'avant le blocage ne le rouvre
 * pas »).
 *
 * Séparé, ce régime ne passe donc que si le lecteur a RÉELLEMENT une réaction à
 * défaire. La décision est préservée mot pour mot ; ce qui disparaît est le
 * geste qui ne défait rien — et il disparaît en prenant la forme d'un
 * commentaire ABSENT, la seule qui n'ajoute pas d'oracle en retirant une fuite.
 *
 * **La lecture ne se paie que là où elle décide** : pas de blocage ⇒ pas de
 * question, donc aucune requête de plus sur le cas nominal, et aucune sur les
 * deux autres régimes.
 *
 * **La loi ne se pose que sur un viewer NOMMÉ.** Un lecteur sans compte
 * (`viewerId === undefined`, admis sur les chemins de `read`) n'a aucun blocage
 * à lire : la séparation est une relation entre deux comptes, et la loi exige
 * un `viewerId: string`. L'exclure n'ouvre rien — l'anonyme passe par le
 * verdict d'audience comme avant.
 *
 * **`null` se sert comme un commentaire ABSENT**, jamais comme un refus : un
 * `404` qui distingue « caché » d'« inexistant » ferait de chaque route un
 * oracle d'existence.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  canUserConsumeThread,
  canUserInteractWithThread,
  loadCommentPostAcl,
  type CommentThreadAcl,
} from './postVisibility';
import { threadContentAuthorsSeparatedFrom } from './separatedCommentAuthors';

export type CommentThreadGateMode = 'read' | 'interact' | 'interact-undo';

export async function admitCommentThread(
  prisma: PrismaClient,
  commentId: string,
  viewerId: string | undefined,
  mode: CommentThreadGateMode,
): Promise<CommentThreadAcl | null> {
  const thread = await loadCommentPostAcl(prisma, commentId);
  if (!thread) return null;
  const audience = mode === 'read'
    ? await canUserConsumeThread(prisma, thread, viewerId)
    : await canUserInteractWithThread(prisma, thread, viewerId);
  if (!audience) return null;
  if (viewerId === undefined) return thread;
  if (!(await threadContentAuthorsSeparatedFrom(prisma, thread, viewerId))) return thread;
  if (mode !== 'interact-undo') return null;
  return (await hasOwnReaction(prisma, commentId, viewerId)) ? thread : null;
}

/**
 * Ce lecteur a-t-il quelque chose à défaire sur ce commentaire ?
 *
 * Interrogée UNIQUEMENT quand la séparation est établie et que le geste est un
 * retrait : c'est le seul cas où la réponse change un verdict. Fermée sur
 * l'échec — une lecture qui ne conclut pas répond « rien à défaire », donc
 * refuse, parce qu'un retrait refusé se rejoue et qu'une confirmation
 * d'existence servie ne se reprend pas.
 */
async function hasOwnReaction(prisma: PrismaClient, commentId: string, viewerId: string): Promise<boolean> {
  try {
    const own = await prisma.commentReaction.findFirst({ where: { commentId, userId: viewerId }, select: { id: true } });
    return own !== null;
  } catch {
    return false;
  }
}
