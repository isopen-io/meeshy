import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { HISTORY_FLOOR_PARTICIPANT_SELECT, type HistoryFloorJoin } from '../historyFloor.js';
import { hiddenFromParticipation } from './messageReadAccess.js';
import { captureNoticeOf } from './captureNoticeVisibility.js';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { isPrivilegedPlatformRole } from '@meeshy/shared/utils/platform-privilege';

/**
 * L'unique énoncé de « qui peut supprimer ce message ».
 *
 * Jumeau d'`admitMessageEdit`. Les cycles 33/34 ont unifié l'édition et laissé
 * la suppression recopiée à TROIS endroits, où les trois copies avaient déjà
 * divergé — chacune dans une direction différente :
 *
 * | entrée                                    | auteur | rôle CONVERSATION | rôle GLOBAL          | appartenance ACTIVE exigée |
 * |-------------------------------------------|--------|-------------------|----------------------|----------------------------|
 * | socket `message:delete`                   | oui    | oui               | MODERATOR/ADMIN/BIGBOSS | non                     |
 * | `DELETE /messages/:messageId`             | oui    | oui               | + **`CREATOR`** (mort)  | **non — membre INACTIF admis** |
 * | `DELETE /conversations/:id/messages/:mid` | oui    | **non**           | MODERATOR/ADMIN/BIGBOSS | **oui**                    |
 *
 * Trois défauts distincts en sortaient :
 *
 *  1. **La route conversation-scopée ignorait le rôle de CONVERSATION.** Son
 *     commentaire annonçait « modérateurs/admins/créateurs de cette
 *     conversation », mais le code lisait `membership.user.role` — le rôle
 *     GLOBAL. Un admin de conversation qui n'est qu'un `USER` global voyait donc
 *     sa suppression réussir depuis Android et depuis le composer web, et
 *     échouer en 403 depuis son iPhone et depuis la vue web : même personne,
 *     même message, trois réponses. C'est le patron de la leçon 88b — un
 *     commentaire qui affirme une règle que le code n'applique pas survit à la
 *     revue parce qu'on le lit comme un fait.
 *  2. **`DELETE /messages/:messageId` joignait les participants sans
 *     `isActive: true`.** Une ligne inactive gardée après un départ conservait
 *     indéfiniment le droit de supprimer : quitter une conversation ne retirait
 *     pas le pouvoir de modération qu'on y avait.
 *  3. **`CREATOR` n'appartient pas à l'enum `UserRole`** (USER, ADMIN,
 *     MODERATOR, BIGBOSS, AUDIT, ANALYST, AGENT). La branche ne pouvait jamais
 *     être vraie et donnait à lire une permission inexistante.
 *
 * ─── QUI APPELLE QUOI ────────────────────────────────────────────────────────
 *
 * Vérifié dans les QUATRE langages du dépôt (leçon 88 : « aucun appelant » ne se
 * conclut jamais d'une recherche sur un seul client). **Aucune entrée n'est
 * morte.**
 *
 * | entrée                                    | client                                                          |
 * |-------------------------------------------|-----------------------------------------------------------------|
 * | socket `message:delete`                   | web — `services/socketio/messaging.service.ts:422`              |
 * | `DELETE /messages/:messageId`             | Android — `core/network/.../api/MessageApi.kt:40`               |
 * | `DELETE /conversations/:id/messages/:mid` | iOS — `MeeshySDK/Services/MessageService.swift:138`             |
 * |                                           | web — `services/message.service.ts:75`                          |
 *
 * ─── CE QUE LA RÈGLE UNIFIÉE RETIENT ─────────────────────────────────────────
 *
 * L'UNION des trois intentions, jamais leur intersection : les trois copies
 * voulaient admettre le rôle de conversation (deux le faisaient, la troisième
 * l'annonçait), et deux admettaient le rôle global sans appartenance. Unifier
 * vers l'union ne retire donc aucune capacité vivante — seul le membre INACTIF
 * et le `CREATOR` mort disparaissent, et ni l'un ni l'autre n'était voulu.
 *
 * **Asymétrie assumée avec l'édition** : `admitMessageEdit` EXIGE une
 * appartenance active du non-auteur, la suppression non. Les deux sont
 * défendables — corriger le texte d'autrui à distance est plus intrusif que
 * retirer un contenu signalé — mais l'écart mérite un arbitrage produit, pas une
 * décision silencieuse de cette unité. Il est consigné dans `tasks/todo.md`.
 * Aucune fenêtre de 24h ici : aucune des trois copies n'en portait, et en
 * ajouter une retirerait à un auteur le droit de retirer son propre message.
 */

/** `Participant.role` — en MINUSCULES, contrairement à `User.role`. Confondre les deux a déjà produit un bypass mort. */
const PRIVILEGED_CONVERSATION_ROLES = new Set(['admin', 'moderator', 'creator']);

/**
 * Les conversations où un TIERS peut retirer le message d'un autre (#11149,
 * directive porteur 2026-10-20 : « groupe et plus ouvert »). Une conversation
 * directe reste à ses deux membres — aucun rôle, même plateforme, n'y retire
 * les mots de l'autre.
 */
const MODERATED_CONVERSATION_TYPES = new Set(['group', 'public', 'global', 'broadcast']);

/**
 * Les deux seules lectures que la décision peut demander, en structural : le
 * double de test reste trivial et l'unité n'importe pas `PrismaClient`.
 *
 * La ligne participant rend le rôle de CONVERSATION **et** le rôle GLOBAL de son
 * utilisateur en UNE lecture — c'est la forme que la route conversation-scopée
 * employait déjà. La conserver garantit qu'un non-auteur MEMBRE ne coûte jamais
 * plus d'un aller-retour, quelle que soit la branche qui l'admet.
 */
export interface DeleteAdmissionReader {
  user: {
    findUnique(args: {
      where: { id: string };
      select: { role: true };
    }): Promise<{ role?: string | null } | null>;
  };
  participant: {
    findFirst(args: {
      where: { conversationId: string; userId: string } & typeof PARTICIPATION_VIVANTE;
      select: { id: true } & typeof HISTORY_FLOOR_PARTICIPANT_SELECT;
    }): Promise<LiveMember | null>;
  };
  /** Le plancher peut dépendre du lien d'entrée (#26215). */
  conversationShareLink: PrismaClient['conversationShareLink'];
  conversation: {
    findUnique(args: { where: { id: string }; select: { type: true } }): Promise<{ type?: string | null } | null>;
  };
  /** Lu pour un avis de capture SEULEMENT : l'auteur du message qu'il nomme peut le retirer (#9641). */
  message?: {
    findUnique(args: { where: { id: string }; select: { senderId: true } }): Promise<{ senderId?: string | null } | null>;
  };
}

export interface MessageDeleteAdmission {
  readonly admitted: boolean;
  /**
   * Le `Participant.id` de l'ACTEUR, quand la décision a eu à lire sa ligne.
   *
   * Il n'est pas un sous-produit gratuit qu'on expose par commodité : la file de
   * rejeu hors ligne exclut l'acteur dans les DEUX monnaies d'identité (cycle
   * 37), et sans cette valeur son appelant devrait refaire exactement la lecture
   * qu'on vient de faire — ou, pire, retomber sur `message.senderId`, qui
   * désigne l'AUTEUR et non l'acteur dès qu'un modérateur supprime.
   *
   * `undefined` pour l'auteur (aucune lecture — son `Participant.id` est
   * `message.senderId`, que l'appelant tient déjà) et pour l'admin GLOBAL non
   * participant (aucune ligne à lire). Dans les deux cas l'exclusion par
   * `User.id` suffit.
   */
  readonly actorParticipantId?: string;
  /**
   * Le retrait est un acte de MODÉRATION : un tiers l'a décidé au titre de son
   * rôle. Le transport exige alors un motif, journalise et prévient l'auteur
   * (`services/moderation/contentRemoval.ts`). Absent pour l'auteur et pour
   * l'auteur d'une capture qui retire l'avis qui la nomme.
   */
  readonly byModeration?: true;
  /** #26215 — l'historique de l'acteur lui cache ce message : le transport répond comme à un identifiant inconnu. */
  readonly hidden?: true;
}

type LiveMember = HistoryFloorJoin & { readonly id?: string | null };

export interface MessageDeleteAdmissionParams {
  prisma: DeleteAdmissionReader;
  /** `User.id` de l'acteur, tiré du contexte d'AUTHENTIFICATION — jamais de l'objet muté. */
  deleterUserId: string;
  message: {
    /** `User.id` de l'auteur — PAS le `Participant.id` que porte `senderId`. `null` pour un expéditeur anonyme. */
    authorUserId: string | null | undefined;
    conversationId: string;
    /** REQUIS : le plancher de l'acteur se juge à cette date, AVANT son rôle (#26215). */
    createdAt: Date | string | null | undefined;
    /**
     * Le type et la métadonnée du message — REQUIS, comme l'état terminal de
     * l'édition : un avis de capture se reconnaît à eux, et un transport qui
     * les oublierait rendrait l'avis effaçable par celui qui a capturé (#9641).
     */
    messageType: string | null | undefined;
    metadata: unknown;
  };
  onError?: (error: unknown) => void;
}

/**
 * La règle, une fois :
 *
 * - **L'auteur** supprime son message, sans limite de temps et sans aucune
 *   lecture — le chemin nominal ne touche pas la base. Parti ou banni, il garde
 *   ce droit : retirer ses mots n'est pas écrire (#26215).
 * - **Quelqu'un d'autre** supprime s'il porte un rôle privilégié, de
 *   CONVERSATION (`admin`/`moderator`/`creator`, ce qui suppose une appartenance
 *   active) ou GLOBAL (`MODERATOR`/`ADMIN`/`BIGBOSS`, qui n'en suppose aucune),
 *   ET que la conversation est de groupe ou plus ouverte — jamais `direct`
 *   (#11149). L'admission le dit `byModeration` : le transport exige un motif.
 *
 * Coût : zéro lecture pour l'auteur, une pour un non-auteur membre, deux pour un
 * non-auteur non-membre. Les trois transports en faisaient au moins une, sur
 * TOUS les chemins y compris celui de l'auteur.
 *
 * Toute lecture échoue FERMÉE, et une lecture d'appartenance en échec ne dégrade
 * pas vers le rôle global : une base illisible ne fabrique ni privilège ni
 * appartenance, et ne doit pas non plus ouvrir un second chemin qui répondrait.
 */
export async function admitMessageDelete(
  params: MessageDeleteAdmissionParams
): Promise<MessageDeleteAdmission> {
  const { prisma, deleterUserId, message, onError } = params;

  // #9641 — l'avis de capture porte la capture de SON auteur : celui-ci ne le
  // retire pas, quel que soit son rang. Une métadonnée abîmée reste un avis.
  const capture = captureNoticeOf({ id: '', conversationId: message.conversationId, senderId: '', ...message });
  const isAuthor = Boolean(message.authorUserId) && message.authorUserId === deleterUserId;
  if (isAuthor) return REFUSED_OR_ADMITTED(capture === null);

  let membership: LiveMember | null;
  try {
    membership = await prisma.participant.findFirst({
      where: { conversationId: message.conversationId, userId: deleterUserId, ...PARTICIPATION_VIVANTE },
      select: { id: true, ...HISTORY_FLOOR_PARTICIPANT_SELECT },
    });
    if (membership && (await hiddenFromParticipation(prisma, membership, message.createdAt))) return { admitted: false, hidden: true };
  } catch (error) {
    onError?.(error);
    return REFUSED_OR_ADMITTED(false);
  }

  if (membership) {
    const actorParticipantId = membership.id ?? undefined;
    const conversationRole = membership.role ?? undefined;
    const globalRole = membership.user?.role ?? undefined;
    const privileged =
      (Boolean(conversationRole) && PRIVILEGED_CONVERSATION_ROLES.has(conversationRole)) ||
      isPrivilegedPlatformRole(globalRole);
    if (privileged) return moderationAdmission(prisma, message.conversationId, actorParticipantId, onError);

    const admitted =
      capture !== null && (await authorsCapturedMessage(prisma, capture.capturedMessageId, actorParticipantId, onError));
    return admitted ? { admitted, actorParticipantId } : REFUSED_OR_ADMITTED(false);
  }

  try {
    const record = await prisma.user.findUnique({ where: { id: deleterUserId }, select: { role: true } });
    const globalRole = record?.role ?? undefined;
    if (!isPrivilegedPlatformRole(globalRole)) return REFUSED_OR_ADMITTED(false);
  } catch (error) {
    onError?.(error);
    return REFUSED_OR_ADMITTED(false);
  }
  return moderationAdmission(prisma, message.conversationId, undefined, onError);
}

/**
 * Un tiers privilégié n'est admis que dans une conversation de groupe ou plus
 * ouverte (#11149). Le type se lit SEULEMENT ici — l'auteur et le simple membre
 * n'en paient pas la lecture — et une conversation introuvable ou illisible
 * n'admet personne.
 */
async function moderationAdmission(
  prisma: DeleteAdmissionReader,
  conversationId: string,
  actorParticipantId: string | undefined,
  onError?: (error: unknown) => void,
): Promise<MessageDeleteAdmission> {
  try {
    const conversation = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { type: true } });
    const type = conversation?.type ?? undefined;
    if (!type || !MODERATED_CONVERSATION_TYPES.has(type)) return REFUSED_OR_ADMITTED(false);
  } catch (error) {
    onError?.(error);
    return REFUSED_OR_ADMITTED(false);
  }
  return actorParticipantId === undefined
    ? { admitted: true, byModeration: true }
    : { admitted: true, actorParticipantId, byModeration: true };
}

/**
 * L'auteur du message qu'un avis de capture nomme — par sa ligne `Participant`
 * dans CETTE conversation, que la décision vient de lire. Une lecture qui lève
 * n'admet personne.
 */
async function authorsCapturedMessage(
  prisma: DeleteAdmissionReader,
  capturedMessageId: string | null,
  actorParticipantId: string | undefined,
  onError?: (error: unknown) => void,
): Promise<boolean> {
  if (!capturedMessageId || !actorParticipantId || !prisma.message) return false;
  try {
    const captured = await prisma.message.findUnique({ where: { id: capturedMessageId }, select: { senderId: true } });
    return captured?.senderId === actorParticipantId;
  } catch (error) {
    onError?.(error);
    return false;
  }
}

/** Une décision sans `Participant.id` : l'auteur, l'admin global non membre, tout refus. */
const REFUSED_OR_ADMITTED = (admitted: boolean): MessageDeleteAdmission => ({ admitted });
