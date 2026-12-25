import { isValidMongoId } from '@meeshy/shared/utils/conversation-helpers';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { attachmentReplyKindFor, type AttachmentReplyTo } from './attachmentReplySnapshot';
import { refusesContentGesture } from './captureNoticeVisibility';
import { openedByHistory } from './messageReadAccess';

/**
 * PLAT, pas une union discriminée : le `tsconfig` du gateway pose
 * `strictNullChecks: false`, sous lequel un `if (!verdict.ok)` ne restreint PAS
 * une union sur un littéral booléen — le site d'appel ne verrait jamais
 * `reason`. Une forme qui ne compile pas sous le réglage RÉEL du projet n'est
 * pas plus sûre, elle est seulement absente.
 *
 * `ok: false` ⇒ `reason` porte le motif du refus. `ok: true` ⇒ `snapshot` porte
 * l'instantané ADMIS, ou `null` quand l'envoi ne nomme aucune pièce.
 */
export type AttachmentReplyAdmission = {
  readonly ok: boolean;
  readonly snapshot?: AttachmentReplyTo | null;
  readonly reason?: string;
};

/** Le strict nécessaire de Prisma : la ligne de la pièce, son porteur, et le message cité. */
type AttachmentOwnerReader = Pick<PrismaClient, 'participant' | 'conversationShareLink'> & {
  readonly messageAttachment: {
    findUnique: (args: {
      where: { id: string };
      select: { id: true; messageId: true; mimeType: true };
    }) => Promise<{ id: string; messageId: string; mimeType: string | null } | null>;
  };
  readonly message: {
    findUnique: (args: {
      where: { id: string };
      select: { id: true; conversationId: true; createdAt: true; deletedAt: true; messageType: true; metadata: true };
    }) => Promise<{ id: string; conversationId: string; createdAt: Date; deletedAt: Date | null; messageType: string | null; metadata: unknown } | null>;
  };
};

/**
 * LA GARDE D'ENVOI — site UNIQUE de la règle, wiré par transport.
 *
 * Elle lie DEUX choses, lues ensemble : le message CITÉ à la CONVERSATION de
 * l'envoi, et la PIÈCE au message cité. « Citer la pièce d'un message qu'on ne
 * cite pas, c'est citer la pièce d'une conversation qu'on ne lit peut-être pas »
 * (#6601) — les deux bornes se répondent, et aucune ne dispense de l'autre.
 *
 * La première s'applique à TOUT `replyToId`, avec ou sans pièce citée : un
 * appelant qui répond dans la conversation A à un message de la conversation B
 * lirait un texte, un auteur et des pièces jointes qu'il n'a pas le droit de
 * voir. Au moindre doute — message introuvable, supprimé, porté par une autre
 * conversation — on REFUSE l'envoi (fail-CLOSED), en distinguant la PREUVE
 * d'un rattachement fautif (le message existe, ailleurs) de l'ABSENCE de
 * preuve (rien n'a pu être confirmé) : même verdict ici — c'est une écriture,
 * pas une notification à laisser passer par prudence — mais un `reason` propre
 * à chacun (règle des trois états, `services/gateway/CLAUDE.md` § « Une garde
 * d'admission se pose sur CHAQUE chemin »).
 *
 * La seconde, inchangée depuis #6164 : au moindre doute sur le lien PIÈCE ↔
 * MESSAGE CITÉ — pièce introuvable, porteur différent, forme illisible — on
 * refuse aussi. Ce n'est PAS une faute de frappe qu'on tolérerait en retombant
 * sur le représentatif : l'identifiant gravé sert d'ancre à un saut, et chaque
 * service qui le relit ira chercher la ligne.
 *
 * La NATURE est DÉRIVÉE du MIME relu, jamais de ce que le client déclare :
 * `kind` est le seul fait descriptif qui survit à une protection posée plus
 * tard, donc c'est le seul que le client ne doit pas pouvoir forger. Un client
 * qui annonce `file` sur une piste audio verrait sinon sa citation dire
 * « un fichier » pour toujours.
 *
 * Un envoi qui ne cite ni message ni pièce ne coûte AUCUNE requête.
 */
export async function admitAttachmentReply(
  prisma: AttachmentOwnerReader,
  params: {
    readonly conversationId: string;
    /** `Participant.id` de qui cite : il ne cite que ce que son historique lui ouvre (#26215). */
    readonly senderParticipantId: string;
    readonly replyToId?: string | null;
    readonly attachmentReplyTo?: unknown;
  }
): Promise<AttachmentReplyAdmission> {
  const replyToId = params.replyToId?.trim() ?? '';

  // #6601 — la borne de CONVERSATION, lue avant toute autre chose : elle
  // s'applique à CHAQUE citation, pas seulement à celles qui nomment une pièce.
  if (replyToId.length > 0) {
    // #22270 — LA FORME AVANT LA LECTURE. Un identifiant qui n'est pas un
    // ObjectId fait LEVER le connecteur MongoDB (`Malformed ObjectID … "anike
    // yasmine"`, mesuré deux fois en production le 2026-12-06), et l'envoi
    // finissait en « Erreur interne lors de l'envoi du message » au lieu d'un
    // refus motivé — la réponse de l'agent, qui avait produit un NOM comme
    // `replyToId`, était perdue. Même motif qu'une citation introuvable : la
    // garde ne dit pas si l'identifiant EXISTE, elle dit que rien n'a pu être
    // confirmé. La JUMELLE le faisait déjà (`admitStoryReply`, #7882, qui se
    // décrit comme « la jumelle exacte de #6601 ») — la garde manquait à la
    // loi, pas à la copie.
    if (!isValidMongoId(replyToId)) {
      return { ok: false, reason: 'La lecture n’a pas confirmé le message cité' };
    }
    const cited = await prisma.message.findUnique({
      where: { id: replyToId },
      select: { id: true, conversationId: true, createdAt: true, deletedAt: true, messageType: true, metadata: true },
    });
    if (!cited || cited.deletedAt) {
      return { ok: false, reason: 'La lecture n’a pas confirmé le message cité' };
    }
    if (cited.conversationId !== params.conversationId) {
      return { ok: false, reason: 'Le message cité n’appartient pas à cette conversation' };
    }
    // Avant toute autre règle : un message que l'historique ne lui ouvre pas n'existe pas pour qui cite.
    if (!(await openedByHistory(prisma, { kind: 'anonymous', participantId: params.senderParticipantId }, cited))) {
      return { ok: false, reason: 'La lecture n’a pas confirmé le message cité' };
    }
    // #9629 — un avis de capture ne se cite pas : la citation le recopierait
    // dans la réponse, servie à des lecteurs hors de son audience.
    if (refusesContentGesture(cited)) {
      return { ok: false, reason: 'Un avis de capture ne se cite pas' };
    }
  }

  const declared = params.attachmentReplyTo;
  if (declared === undefined || declared === null) return { ok: true, snapshot: null };

  if (typeof declared !== 'object' || Array.isArray(declared)) {
    return { ok: false, reason: 'attachmentReplyTo doit être un objet { attachmentId }' };
  }
  const raw = (declared as Record<string, unknown>)['attachmentId'];
  const attachmentId = typeof raw === 'string' ? raw.trim() : '';
  if (attachmentId.length === 0) {
    return { ok: false, reason: 'attachmentReplyTo.attachmentId est requis' };
  }

  if (replyToId.length === 0) {
    return { ok: false, reason: 'Citer une pièce jointe exige de citer le message qui la porte' };
  }

  // #22270 — la même garde, sur le second identifiant de la même fonction : il
  // était nu lui aussi, quarante lignes sous le premier. Le motif est MOT POUR
  // MOT celui de la pièce introuvable, douze lignes plus bas : une forme
  // illisible et une pièce absente ne se distinguent pas pour l'appelant.
  if (!isValidMongoId(attachmentId)) {
    return { ok: false, reason: 'La pièce jointe citée n’appartient pas au message cité' };
  }

  const piece = await prisma.messageAttachment.findUnique({
    where: { id: attachmentId },
    select: { id: true, messageId: true, mimeType: true },
  });
  if (!piece || piece.messageId !== replyToId) {
    return { ok: false, reason: 'La pièce jointe citée n’appartient pas au message cité' };
  }

  return { ok: true, snapshot: { attachmentId: piece.id, kind: attachmentReplyKindFor(piece.mimeType) } };
}
