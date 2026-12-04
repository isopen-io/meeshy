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
 * | `interact-undo` | `canUserInteractWithThread` | **non** |
 *
 * `interact-undo` n'est pas une commodité : c'est la décision du porteur du
 * 2026-12-03 (#20721). **Retirer SA réaction reste permis** — le geste ne sert
 * rien du commentaire et défait ce que le lecteur avait posé avant le blocage.
 * Fondre les deux régimes d'interaction enfermerait une réaction qu'on ne peut
 * plus défaire ; les nommer séparément rend la divergence LISIBLE au site
 * d'appel, là où elle était un appel manquant qu'il fallait remarquer.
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
  if (mode === 'interact-undo' || viewerId === undefined) return thread;
  return (await threadContentAuthorsSeparatedFrom(prisma, thread, viewerId)) ? null : thread;
}
