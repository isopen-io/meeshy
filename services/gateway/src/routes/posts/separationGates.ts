/**
 * LES PORTES DE SÉPARATION DES GESTES DONT UN CONTENU EST L'ARGUMENT.
 *
 * Trois règles vivent ici, et elles sont ensemble parce qu'elles répondent à la
 * MÊME question sous trois formes. L'audit adversarial du lot #20721 l'a
 * formulée mieux que le lot lui-même :
 *
 * > #20721 a fermé les portes qui NOMMENT un commentaire — réagir, liker,
 * > traduire, synchroniser son roster. Il a laissé ouvertes celles qui le
 * > DÉSIGNENT sans le nommer : la liste de ses réponses, une réponse sous lui,
 * > le retrait d'une réaction qu'on n'a jamais posée. L'énumération des
 * > appelants d'un verdict trouve les premières ; elle ne peut pas trouver les
 * > secondes, qui n'appellent pas le verdict. La question qui les attrape est
 * > **« quels sont tous les gestes dont ce contenu est l'ARGUMENT ? »**.
 *
 * Elles sont sorties des deux fichiers de routes le 2026-12-04 parce que ceux-ci
 * étaient à 999 lignes — une sous le plafond de 1 000 du cliquet #4426 — et que
 * la règle du dépôt est d'EXTRAIRE avant d'ajouter. L'extraction se fait par
 * responsabilité : ces trois portes sont une responsabilité, pas une tranche.
 *
 * ─── L'EXEMPTION DU RETRAIT N'EST PAS UNE EXEMPTION D'ORACLE ──────────────
 *
 * Le porteur a tranché, le 2026-12-03, que retirer SA réaction reste permis sur
 * le fil d'un auteur qui vous a bloqué : « le geste ne sert rien du contenu et
 * défait ce que le lecteur avait posé avant le blocage ». Cette décision est
 * intacte — et elle ne dit PAS « répondre à qui n'a RIEN posé reste permis ».
 *
 * Quand il n'y a rien à défaire, les deux chemins de retrait rendaient pourtant
 * l'agrégat du contenu (`likeCount`, `reactionSummary`), sa confirmation
 * d'existence, et le chemin COMMENTAIRE diffusait en prime un événement qui
 * NOMME le lecteur. La garde se pose donc sur la seule branche où il n'y a rien
 * à enfermer, et la lecture de séparation ne coûte que sur un geste sans effet.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { CommentThreadAcl } from '../../services/posts/postVisibility';
import { threadContentAuthorsSeparatedFrom } from '../../services/posts/separatedCommentAuthors';
import { isBlockedWithContentAuthors } from '../../services/posts/contentAuthorBlock';

/**
 * LISTER LES RÉPONSES D'UN COMMENTAIRE est le TROISIÈME chemin de lecture
 * (#21498), et il ne gardait que l'audience du post. La loi des auteurs du fil
 * manquait, donc les réponses des TIERS au commentaire d'un auteur séparé
 * étaient servies — `withoutSeparatedAuthors` n'écarte que les lignes de cet
 * auteur lui-même — avec, en prime, la confirmation d'existence du parent.
 *
 * Un lecteur sans identité ne passe pas `requiredAuth` ; et s'il passait,
 * l'audience du fil l'aurait déjà borné au PUBLIC et il n'aurait aucun blocage à
 * lire. C'est la raison de la garde, pas une absence qui la désarmerait
 * (cf. `resolveReferenceAccess`).
 */
export async function threadReadSeparated(
  prisma: PrismaClient,
  thread: CommentThreadAcl,
  viewerId: string | undefined,
): Promise<boolean> {
  if (viewerId === undefined) return false;
  return threadContentAuthorsSeparatedFrom(prisma, thread, viewerId);
}

/**
 * RETIRER UNE RÉACTION D'UN COMMENTAIRE QU'ON N'A JAMAIS POSÉE (#21495).
 *
 * `unlikeComment` ne rend `null` que pour un commentaire ABSENT : présent +
 * acteur sans aucune réaction, il rend un objet TRUTHY portant `likeCount` et
 * `reactionSummary`, que la route servait à un lecteur à qui la LISTE tait ce
 * commentaire depuis #20205.
 *
 * `removedEmoji` non nul ⇒ la décision du porteur s'applique et rien n'est lu.
 */
export async function idleCommentRemovalSeparated(
  prisma: PrismaClient,
  thread: CommentThreadAcl,
  viewerId: string,
  removedEmoji: string | null | undefined,
): Promise<boolean> {
  if (removedEmoji) return false;
  return threadContentAuthorsSeparatedFrom(prisma, thread, viewerId);
}

/**
 * RETIRER UNE RÉACTION D'UNE PUBLICATION QU'ON N'A JAMAIS POSÉE (#21501) — le
 * jumeau du précédent, un niveau plus haut, et le défaut y est plus net : la
 * publication est fermée par #20717 et #20720, et cette porte était la seule
 * qu'ils avaient laissée ouverte, EXPRÈS.
 *
 * La loi appelée est celle des auteurs PORTÉS (`isBlockedWithContentAuthors`),
 * pour que la republication du contenu d'un auteur séparé réponde comme son
 * original.
 *
 * La diffusion de ce chemin était DÉJÀ gardée sur `removedEmoji` — « Rien retiré
 * ⇒ rien annoncé. Un `unreacted` décrit une TRANSITION. » Le site avait compris
 * que « rien retiré » n'est pas un ÉVÉNEMENT ; il n'en avait pas tiré que ce
 * n'est pas non plus une RÉPONSE.
 */
export async function idlePostRemovalSeparated(
  prisma: PrismaClient,
  actorId: string,
  postId: string,
  removedEmoji: string | null | undefined,
): Promise<boolean> {
  if (removedEmoji) return false;
  return isBlockedWithContentAuthors(prisma, { actorId, postId });
}
