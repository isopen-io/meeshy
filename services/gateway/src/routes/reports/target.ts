import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { HistoryReader } from '../../services/historyFloor';
import { openedByHistory } from '../../services/messaging/messageReadAccess';
import { amitieAcceptee } from '../../services/friendship';
import { circleAudienceAdmits } from '../../services/posts/postVisibility';

/**
 * La cible d'un signalement EXISTE-t-elle, et le signalant pouvait-il la voir ?
 *
 * ## Le défaut qu'elle ferme
 *
 * `POST /admin/reports` écrivait `reportedEntityId` tel quel : **on signalait
 * des ObjectId arbitraires**. Rien ne vérifiait ni l'existence de l'entité, ni
 * que le signalant y avait accès. Une ligne de modération pointant vers un
 * identifiant inventé coûte le temps d'un modérateur à chaque fois, et un
 * signalement massif d'identifiants tirés au hasard ensevelit la file.
 *
 * ## Le sens du refus
 *
 * Un signalement est un mécanisme de SÉCURITÉ : refuser un signalement
 * légitime est plus grave qu'en accepter un sur un contenu que le signalant
 * n'aurait vu qu'indirectement. La règle est donc « a-t-il pu ATTEINDRE cette
 * entité », pas « la voit-il en cet instant » — et elle reste néanmoins fermée
 * sur l'identifiant inventé, qui est le seul abus visé.
 *
 * On ne dit jamais LEQUEL des deux refus s'applique au client : distinguer
 * « cette entité n'existe pas » de « tu n'y as pas accès » transforme la route
 * en oracle d'existence, exactement ce que la garde de hiérarchie de #4154
 * refuse de faire.
 */

export type TypeSignale =
  | 'message'
  | 'user'
  | 'conversation'
  | 'community'
  | 'post'
  | 'story'
  | 'comment'
  | 'sound';

export type VerdictCible = { atteignable: true } | { atteignable: false; raison: 'introuvable' | 'inaccessible' };

const INTROUVABLE = { atteignable: false, raison: 'introuvable' } as const;
const INACCESSIBLE = { atteignable: false, raison: 'inaccessible' } as const;
const ATTEIGNABLE = { atteignable: true } as const;

/** Un ObjectId MongoDB — vérifié AVANT toute requête, qui lèverait sinon. */
function estObjectId(valeur: string): boolean {
  return /^[0-9a-fA-F]{24}$/.test(valeur);
}

/**
 * Le SIGNALANT, tel que le serveur le connaît — inscrit ou anonyme.
 *
 * Un participant anonyme (lien de partage) n'a pas de `userId` : sa
 * participation se lit sur l'identifiant de sa LIGNE `Participant`, que
 * `authContext.anonymousUser.id` porte. Sans cette seconde forme, la
 * vérification de cible refuserait tout signalement anonyme — une régression
 * silencieuse, puisque l'ancienne route les acceptait explicitement.
 */
export type Signalant = { userId?: string; participantId?: string };

async function participe(
  prisma: PrismaClient,
  conversationId: string,
  qui: Signalant
): Promise<boolean> {
  if (qui.userId) {
    const ligne = await prisma.participant.findFirst({
      where: { conversationId, userId: qui.userId, isActive: true },
      select: { id: true },
    });
    return ligne !== null;
  }

  if (qui.participantId) {
    const ligne = await prisma.participant.findFirst({
      where: { id: qui.participantId, conversationId, isActive: true },
      select: { id: true },
    });
    return ligne !== null;
  }

  return false;
}

/**
 * #21973 — une communauté PRIVÉE (ou dont la confidentialité n'est pas lue)
 * n'est atteignable que par qui y a laissé une trace : une ligne d'appartenance,
 * active OU quittée (on part souvent d'une communauté parce qu'on y a été
 * harcelé), ou une demande d'entrée, quel qu'en soit le sort (rare : une
 * privée refuse `join`, la demande date d'avant sa bascule en privée). Un
 * anonyme n'en a aucune, et la base n'est pas interrogée pour lui. Sans ce filtre, un identifiant deviné se signalait, et le 201 disait
 * qu'une communauté privée existait derrière lui.
 */
async function aAtteintLaCommunaute(prisma: PrismaClient, communityId: string, viewerId: string): Promise<boolean> {
  if (viewerId === '') return false;
  const [appartenance, demande] = await Promise.all([
    prisma.communityMember.findFirst({ where: { communityId, userId: viewerId }, select: { id: true } }),
    prisma.communityJoinRequest.findFirst({ where: { userId: viewerId, communityId }, select: { id: true } }),
  ]);
  return appartenance !== null || demande !== null;
}

function estAuteurDuMessage(
  message: { senderId?: string | null; sender?: { userId?: string | null } | null },
  qui: Signalant
): boolean {
  if (qui.userId) return message.sender?.userId === qui.userId;
  return qui.participantId !== undefined && message.senderId === qui.participantId;
}

/**
 * Un post ou une story est atteignable si sa visibilité le permet — la même
 * loi que la lecture, pas une seconde écrite ici.
 */
async function postAtteignable(
  prisma: PrismaClient,
  post: { authorId: string; visibility: string; visibilityUserIds: string[] },
  viewerId: string
): Promise<boolean> {
  if (post.authorId === viewerId) return true;

  // Un signalant anonyme n'a ni amitié ni appartenance : seul le PUBLIC lui est
  // atteignable. Ce n'est pas une restriction ajoutée ici, c'est la loi de
  // lecture — il ne peut voir que ça.
  if (!viewerId) return post.visibility === 'PUBLIC';

  switch (post.visibility) {
    case 'PUBLIC':
      return true;
    case 'PRIVATE':
      return false;
    case 'ONLY':
      return post.visibilityUserIds.includes(viewerId);
    case 'EXCEPT':
      return !post.visibilityUserIds.includes(viewerId)
        && (await amitieAcceptee(prisma, post.authorId, viewerId));
    case 'ACQUAINTANCES':
    case 'CLOSE':
    case 'BLOOD':
      return circleAudienceAdmits(prisma, post.authorId, viewerId, post.visibility);
    case 'FRIENDS':
    case 'COMMUNITY':
    default:
      return amitieAcceptee(prisma, post.authorId, viewerId);
  }
}

async function publicationAtteignable(
  prisma: PrismaClient,
  postId: string,
  viewerId: string,
  soiRefuse = false
): Promise<VerdictCible> {
  const post = await prisma.post.findUnique({
    where: { id: postId },
    select: { authorId: true, visibility: true, visibilityUserIds: true, deletedAt: true },
  });
  if (!post || post.deletedAt) return INTROUVABLE;
  // #14110 (contre-audit N2) — signaler SA publication n'a pas de sens. Le
  // commentaire d'un autre sous sa propre publication, lui, se signale.
  if (soiRefuse && viewerId !== '' && post.authorId === viewerId) return INACCESSIBLE;
  const vu = await postAtteignable(
    prisma,
    {
      authorId: post.authorId,
      visibility: String(post.visibility),
      visibilityUserIds: post.visibilityUserIds ?? [],
    },
    viewerId
  );
  return vu ? ATTEIGNABLE : INACCESSIBLE;
}

export async function verifierCible(options: {
  prisma: PrismaClient;
  signalant: Signalant;
  type: TypeSignale;
  entityId: string;
}): Promise<VerdictCible> {
  const { prisma, signalant, type, entityId } = options;
  const viewerId = signalant.userId ?? '';

  if (!estObjectId(entityId)) return INTROUVABLE;

  switch (type) {
    case 'user': {
      const cible = await prisma.user.findUnique({ where: { id: entityId }, select: { id: true } });
      if (!cible) return INTROUVABLE;
      // Se signaler soi-même n'a aucun sens et est le geste le moins cher à
      // répéter : c'est un refus, pas un cas limite. Un anonyme n'a pas de
      // compte, donc la question ne se pose pas pour lui.
      return viewerId !== '' && cible.id === viewerId ? INACCESSIBLE : ATTEIGNABLE;
    }

    case 'message': {
      const message = await prisma.message.findUnique({
        where: { id: entityId },
        select: { conversationId: true, createdAt: true, senderId: true, sender: { select: { userId: true } } },
      });
      if (!message) return INTROUVABLE;
      // #11220 — signaler son propre message n'a pas de sens, comme pour un
      // compte ou un commentaire. L'auteur se lit sur la LIGNE de participation
      // expéditrice : par son `userId` pour un inscrit, par son `id` pour un
      // invité, qui n'a pas de compte.
      if (estAuteurDuMessage(message, signalant)) return INACCESSIBLE;
      if (!(await participe(prisma, message.conversationId, signalant))) return INACCESSIBLE;
      const lecteur: HistoryReader = signalant.userId
        ? { kind: 'user', userId: signalant.userId }
        : { kind: 'anonymous', participantId: signalant.participantId as string };
      // #26334 — un message échu reste SIGNALABLE par qui a pu le lire : c'est l'objet même de sa conservation (#26336).
      return (await openedByHistory(prisma, lecteur, { ...message, lifetimeEndsAt: null })) ? ATTEIGNABLE : INTROUVABLE;
    }

    case 'conversation': {
      const conversation = await prisma.conversation.findUnique({
        where: { id: entityId },
        select: { id: true },
      });
      if (!conversation) return INTROUVABLE;
      // #14626 — une conversation n'a pas d'AUTEUR : celui qui ouvre un
      // tête-à-tête porte le rôle `creator`, et celui qui hérite d'un groupe
      // aussi. Le lui refuser retirait le signalement à la mineure qui a écrit
      // la première à son harceleur. Tout membre actif la signale, comme le
      // promet `conversation-action-policy` (`report`) aux trois clients.
      return (await participe(prisma, entityId, signalant)) ? ATTEIGNABLE : INACCESSIBLE;
    }

    case 'post':
    case 'story':
      return publicationAtteignable(prisma, entityId, viewerId, true);

    case 'comment': {
      // Un commentaire (de post, de réel ou de story — #8709) est atteignable
      // quand sa PUBLICATION l'est : on ne lit un commentaire que sous elle.
      // Signaler le sien n'a pas de sens, comme pour un compte.
      const commentaire = await prisma.postComment.findUnique({
        where: { id: entityId },
        select: { postId: true, authorId: true, deletedAt: true },
      });
      if (!commentaire || commentaire.deletedAt) return INTROUVABLE;
      if (viewerId !== '' && commentaire.authorId === viewerId) return INACCESSIBLE;
      return publicationAtteignable(prisma, commentaire.postId, viewerId);
    }

    case 'community': {
      const communaute = await prisma.community.findUnique({
        where: { id: entityId },
        select: { id: true, createdBy: true, isPrivate: true },
      });
      if (!communaute) return INTROUVABLE;
      if (viewerId !== '' && communaute.createdBy === viewerId) return INACCESSIBLE;
      if (communaute.isPrivate === false) return ATTEIGNABLE;
      return (await aAtteintLaCommunaute(prisma, entityId, viewerId)) ? ATTEIGNABLE : INACCESSIBLE;
    }

    case 'sound': {
      const son = await prisma.sound.findUnique({ where: { id: entityId }, select: { id: true, uploaderId: true } });
      if (!son) return INTROUVABLE;
      return viewerId !== '' && son.uploaderId === viewerId ? INACCESSIBLE : ATTEIGNABLE;
    }
  }
}
