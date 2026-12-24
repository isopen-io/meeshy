/**
 * L'unique énoncé de « qui peut éditer ce message, et jusqu'à quand ».
 *
 * La règle a vécu recopiée à QUATRE endroits — le handler socket
 * `message:edit`, `PUT /conversations/:id/messages/:messageId`,
 * `PUT /messages/:messageId` (transport du client iOS) et
 * `PATCH /messages/:messageId`. Les quatre copies avaient divergé, chacune
 * dans une direction différente :
 *
 * | entrée   | fenêtre 24h | modérateur admis | appartenance |
 * |----------|-------------|------------------|--------------|
 * | socket   | oui         | **non**          | implicite    |
 * | PUT conv | oui         | oui              | oui          |
 * | PUT msg  | **non**     | **non**          | **non**      |
 * | PATCH    | **non**     | **non**          | oui          |
 *
 * Un iPhone éditait donc un message vieux de trois ans que le web refusait
 * d'éditer, et le modérateur que l'UI web autorise à corriger un message se
 * voyait refuser dès qu'il passait par le composer (socket). Une règle de
 * permission recopiée n'est pas une règle : c'est quatre règles qui se
 * ressemblent le jour où on les écrit.
 *
 * ─── QUI APPELLE QUOI ────────────────────────────────────────────────────────
 *
 * Ces quatre entrées existent parce que quatre clients ont chacun choisi la
 * leur. **Aucune n'est morte.** Avant d'en retirer une, relire ce tableau — et
 * le re-vérifier, dans les QUATRE langages :
 *
 * | entrée                                    | client                                                              |
 * |-------------------------------------------|---------------------------------------------------------------------|
 * | socket `message:edit`                     | web (composer) — transport PRIMAIRE                                 |
 * | `PUT /conversations/:id/messages/:msgId`  | web (vue d'édition, porte un sélecteur de langue)                   |
 * | `PUT /messages/:messageId`                | iOS — `MeeshySDK/Services/MessageService.swift:133`                 |
 * | `PATCH /messages/:messageId`              | Android — `sdk-core/.../outbox/OutboxFlushWorker.kt:161`            |
 * |                                           | (rejeu des éditions faites HORS LIGNE)                              |
 *
 * Le cycle 35 a conclu que `PATCH` n'avait « aucun appelant de production »
 * après avoir cherché côté web seulement, et a recommandé de la retirer. La
 * déclaration Retrofit qui l'appelle — `@PATCH("messages/{id}")`,
 * `core/network/.../api/MessageApi.kt:34` — n'a ni slash initial ni
 * interpolation : elle échappe à tout motif écrit pour du TypeScript. La
 * retirer aurait transformé chaque flush d'édition offline d'Android en 404,
 * sans écran pour le dire. Voir `tasks/lessons.md`, leçon 88.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { HISTORY_FLOOR_PARTICIPANT_SELECT, type HistoryFloorJoin } from '../historyFloor.js';
import { hiddenFromParticipation } from './messageReadAccess.js';
import { isDeclaredMinor } from '@meeshy/shared/utils/age';
import { AUTHOR_EDIT, type MessageEditorColumns } from '@meeshy/shared/utils/message-edit-attribution';
import { editContentRefusal, type EditContentRefusal } from '@meeshy/shared/utils/message-action-policy';
import { sharedTranslationServerReadsMessage } from '@meeshy/shared/utils/shared-translation-eligibility';
import { messageContentKind } from '@meeshy/shared/utils/message-content-kind';
import { GLOBAL_CONVERSATION_TYPE } from '@meeshy/shared/utils/global-minor-restriction';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { isPrivilegedPlatformRole } from '@meeshy/shared/utils/platform-privilege';
import { captureNoticeOf } from './captureNoticeVisibility.js';
import {
  isConversationClosed,
  MINOR_GLOBAL_REFUSAL_MESSAGE,
  type ConversationTerminalStateRow,
} from './conversationWriteAdmission.js';
import {
  E2EE_PLAINTEXT_REFUSAL_MESSAGE,
  E2EE_PLAINTEXT_REFUSED,
  messageRowSealedFromServer,
} from './e2eePlaintextAdmission.js';

/**
 * L'état du conteneur que l'édition lit : son état TERMINAL, et son TYPE — la
 * règle des 13-17 ans (#9927) ne vaut que dans Meeshy Global. `type` est une
 * clé EXIGÉE (même raison que `conversation` ci-dessous) : un transport qui
 * l'oublierait dans son `select` ne compilerait pas, au lieu de rendre la
 * règle inerte chez lui.
 */
export type ConversationEditStateRow = ConversationTerminalStateRow & {
  readonly type: string | null | undefined;
  /**
   * #11216 — le régime de chiffrement, EXIGÉ pour la même raison que `type` :
   * aucun transport d'édition ne porte de chiffré de bout en bout, donc une
   * édition dans une conversation `e2ee` écrirait du clair à la place d'un
   * message chiffré. Au repos (`server`/`hybrid`), les transports rescellent le
   * texte modifié (`atRestEdit`, décision porteur du 2026-11-01).
   */
  readonly encryptionMode: string | null | undefined;
};

/** 24 heures. La fenêtre ne vaut QUE pour l'auteur (voir `admitMessageEdit`). */
export const MESSAGE_EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;

export type MessageEditRefusal =
  /** #26215 — l'historique de l'éditeur lui cache ce message : le transport répond comme à un identifiant inconnu. */
  | 'hidden-by-history'
  | 'not-author'
  | 'not-a-member'
  | 'edit-window-expired'
  /** Le conteneur porte son état terminal — son contenu est gelé pour tous. */
  | 'conversation-closed'
  /** #9927 — l'éditeur est un mineur déclaré (13-17 ans) et le conteneur est Meeshy Global. */
  | 'minor-global'
  /** #11216 — la conversation est chiffrée de bout en bout : le serveur n'écrit aucun clair. */
  | 'end-to-end-encrypted'
  /**
   * #12792 — le CONTENU du message refuse toute édition, quel que soit l'éditeur :
   * `view-once` · `encrypted-message` · `not-editable-kind` (avis système, résumé
   * d'appel, lieu, sondage, sticker). La loi partagée (`editContentRefusal`) les
   * nomme ; cette unité les répète telles quelles, sans les réécrire.
   */
  | EditContentRefusal;

export type MessageEditAdmission =
  | {
      readonly admitted: true;
      /** L'éditeur n'est pas l'auteur : il édite au titre de son rôle global. */
      readonly asModerator: boolean;
      /** #11375 — ce rôle global, posé sur la seule branche `asModerator` : il est ENREGISTRÉ avec la modification. */
      readonly editorRole?: string;
      /** L'auteur a dépassé 24h et son rôle global lui a ouvert la porte. */
      readonly windowBypassed: boolean;
    }
  | { readonly admitted: false; readonly reason: MessageEditRefusal };

export type MessageEditRefused = Extract<MessageEditAdmission, { admitted: false }>;

/**
 * Ce qu'on DIT quand le conteneur est terminé — en UN exemplaire, et c'est déjà
 * la phrase du dépôt : `sharing.ts` et `participants.ts` refusent l'entrée dans
 * un fil clos avec ces mots exacts depuis le cycle 70. Même état, même phrase,
 * quel que soit le verbe refusé.
 *
 * Les autres motifs gardent le vocabulaire de LEUR transport, délibérément :
 * `PUT /messages/:messageId` rend un 404 volontairement indistinct pour ne pas
 * devenir un oracle d'existence (cf. `admitMessageEdit`), et unifier ses phrases
 * avec celles des routes conversation-scopées lui retirerait cette propriété.
 */
export const CONVERSATION_CLOSED_EDIT_MESSAGE = 'Cette conversation est terminée';

/**
 * Le gateway compile en `strict: false`, où TypeScript ne rétrécit PAS une
 * union sur un discriminant littéral booléen : `if (!admission.admitted)` laisse
 * le type entier, et `admission.reason` ne compile pas. Ce prédicat rend le
 * rétrécissement explicite — plutôt que d'affaiblir l'union en rendant `reason`
 * optionnel partout, ce qui autoriserait un refus SANS motif.
 */
export const isEditRefused = (admission: MessageEditAdmission): admission is MessageEditRefused =>
  !admission.admitted;

/**
 * Les deux seules lectures que la décision peut demander, en structural : le
 * double de test reste trivial et l'unité n'importe pas `PrismaClient`.
 *
 * Le rôle lu est le rôle **GLOBAL** (`User.role` : USER/MODERATOR/ADMIN/
 * BIGBOSS), jamais le rôle de conversation (`Participant.role` :
 * admin/moderator/member, en minuscules). Confondre les deux a déjà produit un
 * bypass mort — la comparaison minuscule/majuscule ne matchait jamais.
 */
export interface EditAdmissionReader {
  user: {
    findUnique(args: {
      where: { id: string };
      select: { birthDate: true };
    }): Promise<{ birthDate?: Date | null } | null>;
  };
  /**
   * Appartenance ET rôle en UNE lecture — c'est la forme que la route
   * conversation-scopée employait déjà (`include: { user: { select: { role } } }`).
   * La conserver garantit que l'unification n'ajoute aucun aller-retour : la
   * branche modérateur coûte exactement ce qu'elle coûtait.
   */
  participant: {
    findFirst(args: {
      where: { conversationId: string; userId: string } & typeof PARTICIPATION_VIVANTE;
      select: { id: true } & typeof HISTORY_FLOOR_PARTICIPANT_SELECT;
    }): Promise<(HistoryFloorJoin & { id: string }) | null>;
  };
  /** Le plancher peut dépendre du lien d'entrée (#26215). */
  conversationShareLink: PrismaClient['conversationShareLink'];
}

export interface MessageEditAdmissionParams {
  prisma: EditAdmissionReader;
  editorUserId: string;
  message: {
    /** `User.id` de l'auteur — PAS le `Participant.id` que porte `senderId`. */
    authorUserId: string | null | undefined;
    conversationId: string;
    /**
     * L'état TERMINAL du conteneur — **exigé**, jamais optionnel.
     *
     * Les quatre transports d'édition chargent déjà le message ; élargir leur
     * `select` de deux colonnes ne coûte aucun aller-retour. Le rendre optionnel
     * rendrait la règle silencieusement INERTE chez le transport qui l'oublie —
     * et chez le CINQUIÈME, qui n'existe pas encore. Requis, il fait échouer la
     * compilation de toute entrée qui n'y répond pas (cf. le paramètre jumeau de
     * `resolveConversationEntry`, cycle 70).
     *
     * `null` reste permissif : une conversation absente de la projection de
     * l'appelant ne ferme rien — même contrat qu'`isConversationClosed`.
     */
    conversation: ConversationEditStateRow | null | undefined;
    createdAt: Date | string | null | undefined;
    /** Le type et la métadonnée — REQUIS : un avis de capture ne s'édite pas par celui qui a capturé (#9641). */
    messageType: string | null | undefined;
    metadata: unknown;
  } & MessageEditContentRow;
  /** Injectable pour les tests ; `Date.now()` en production. */
  now?: number;
  onError?: (error: unknown) => void;
}

/**
 * #12792 — ce que `editContentRefusal` lit du message pour trancher « ce contenu
 * se modifie-t-il ? ». Chaque clé est EXIGÉE, comme `conversation` : un transport
 * qui en oublierait une dans son `select` ne compilerait pas, au lieu de laisser
 * passer en silence la vue unique ou le chiffré qu'il n'a pas lus.
 *
 * Les pièces portent leur PROPRE protection (`attachmentProtectionSelect`) : une
 * photo à vue unique dans un message ordinaire est un message à vue unique.
 */
export type MessageEditContentRow = {
  isViewOnce: boolean | null | undefined;
  effectFlags: number | null | undefined;
  /**
   * #12881 — ce que la LIGNE porte, EXIGÉ comme `conversation` : un message
   * scellé sous e2ee reste chiffré après une désactivation, et le régime
   * courant de sa conversation ne le dit plus.
   */
  isEncrypted: boolean | null | undefined;
  encryptionMode: string | null | undefined;
  attachments:
    | ReadonlyArray<{
        readonly mimeType?: string | null;
        readonly isViewOnce?: boolean | null;
        readonly effectFlags?: number | null;
      }>
    | null
    | undefined;
};

const REFUSE = (reason: MessageEditRefusal): MessageEditAdmission => ({ admitted: false, reason });

/**
 * La même descente que `messageActionsFor` : `messageContentKind` puis
 * `editContentRefusal`. L'identifiant n'entre que dans le drapeau `optimistic`
 * (`cid_…`), sans objet pour une ligne lue en base.
 */
function contentRefusalOf(message: MessageEditAdmissionParams['message']): EditContentRefusal | null {
  return editContentRefusal(
    messageContentKind({
      id: '',
      messageType: message.messageType,
      metadata: message.metadata,
      isViewOnce: message.isViewOnce,
      effectFlags: message.effectFlags,
      isEncrypted: message.isEncrypted,
      encryptionMode: message.encryptionMode,
      attachments: message.attachments,
    })
  );
}

type PlacedForEdit = Pick<MessageEditAdmissionParams['message'], 'conversationId' | 'createdAt'>;
type LiveMembership = { readonly globalRole: string | undefined; readonly hidden: boolean };

/** La participation VIVANTE de l'éditeur, son rôle global compris : active ET non bannie. */
async function readLiveMembership(prisma: EditAdmissionReader, message: PlacedForEdit, userId: string): Promise<LiveMembership | null> {
  const membership = await prisma.participant.findFirst({
    where: { conversationId: message.conversationId, userId, ...PARTICIPATION_VIVANTE },
    select: { id: true, ...HISTORY_FLOOR_PARTICIPANT_SELECT },
  });
  if (!membership) return null;
  return { globalRole: membership.user?.role ?? undefined, hidden: await hiddenFromParticipation(prisma, membership, message.createdAt) };
}

async function readLiveMembershipOrNone(
  prisma: EditAdmissionReader,
  message: PlacedForEdit,
  userId: string,
  onError?: (error: unknown) => void
): Promise<LiveMembership | null> {
  try {
    return await readLiveMembership(prisma, message, userId);
  } catch (error) {
    onError?.(error);
    return null;
  }
}

/**
 * La règle, une fois :
 *
 * - **L'auteur** édite son message pendant 24 heures, tant qu'il est membre
 *   VIVANT de la conversation (ni parti, ni banni). Au-delà des 24 heures, seul un rôle
 *   global privilégié rouvre la porte.
 * - **Quelqu'un d'autre** n'édite que s'il est membre ACTIF de la conversation
 *   ET qu'il y porte un rôle global privilégié — les deux en UNE lecture. La
 *   fenêtre de 24h ne le concerne pas : un modérateur corrige précisément ce
 *   qui traîne depuis longtemps.
 * - **Personne**, quel que soit son rang, quand le CONTENEUR porte son état
 *   terminal (§ ci-dessous).
 * - **Personne**, auteur compris, quand le CONTENU refuse l'édition (#12792) :
 *   vue unique, message chiffré, avis système ou d'appel, lieu, sondage,
 *   sticker — exactement ce que `messageActionsFor` n'offre pas. Avant #11375 la
 *   règle n'était tenue que par l'interface ; ouvrir la porte du modérateur sur
 *   le message d'autrui l'a rendue exploitable par l'API directe. Comme la
 *   clôture, elle ne se tranche que sur une décision qui allait être admise :
 *   elle ne renseigne personne d'autre sur le message.
 *
 * Chaque branche coûte UNE lecture, qui rend la participation et le rôle. Elle
 * échoue FERMÉE : une base illisible ne fabrique ni privilège ni appartenance.
 *
 * Un `createdAt` absent ou illisible n'a jamais bloqué personne (`NaN > w` est
 * faux) et ne bloque toujours pas : la comparaison est écrite dans ce sens
 * exprès, et la borne est inclusive (« 24h pile » est encore éditable).
 *
 * ─── L'ÉTAT TERMINAL PASSE EN DERNIER, ET C'EST DE LA SÉCURITÉ ───────────────
 *
 * `admitConversationWriteFor` tranche la clôture EN PREMIER ; cette unité la
 * tranche EN DERNIER, sur la seule décision qui allait être admise. L'écart est
 * délibéré, et tient au périmètre de l'appelant : le point de convergence de
 * l'envoi ne s'atteint qu'avec une conversation déjà résolue et une
 * appartenance déjà prouvée, quand `PUT /messages/:messageId` s'atteint avec un
 * `messageId` NU.
 *
 * Cette route rend **404** sur tout refus non temporel EXPRÈS, pour ne pas
 * devenir un oracle d'existence à qui sonde des ObjectIds. Trancher la clôture
 * avant l'autorisation lui rendrait exactement cet oracle — « ce message
 * existe, et son fil est clos » — à un inconnu, et le lui rendrait sur les
 * QUATRE transports d'un coup. Placée en dernier, la clôture ne se révèle qu'à
 * qui aurait été admis sans elle : aucun transport n'a de vocabulaire à
 * inventer pour la cacher, et chacun peut en dire le vrai motif.
 */
const conversationReadByServer = (mode: string | null | undefined): boolean =>
  sharedTranslationServerReadsMessage({ conversationEncryptionMode: mode, messageIsEncrypted: false, messageEncryptionMode: null });

export async function admitMessageEdit(
  params: MessageEditAdmissionParams
): Promise<MessageEditAdmission> {
  const decision = await decideMessageEdit(params);

  if (!decision.admitted) return decision;
  if (isConversationClosed(params.message.conversation)) return REFUSE('conversation-closed');
  // Un régime que le serveur ne LIT pas — `e2ee` quelle que soit sa forme, ou
  // un mode inconnu — refuse : la même loi que la traduction partagée, fermée
  // par défaut. Rescellé ou en clair, seul un régime lu peut recevoir le texte.
  if (!conversationReadByServer(params.message.conversation?.encryptionMode)) return REFUSE('end-to-end-encrypted');
  if (messageRowSealedFromServer(params.message)) return REFUSE('end-to-end-encrypted');
  const contentRefusal = contentRefusalOf(params.message);
  if (contentRefusal) return REFUSE(contentRefusal);
  if (await editorIsMinorInGlobal(params)) return REFUSE('minor-global');

  return decision;
}

/**
 * #9927 — un mineur déclaré ne réécrit rien dans Meeshy Global : éditer un
 * message posté avant sa déclaration serait y écrire. Comme la clôture, la
 * règle n'est posée que sur une décision qui allait être ADMISE (aucun oracle
 * d'existence), et ne coûte une lecture que dans Global. Aucun rôle n'en
 * dispense. La lecture n'est pas enveloppée : une base illisible fait échouer
 * l'édition (500 du transport), elle n'admet pas un mineur.
 */
async function editorIsMinorInGlobal(params: MessageEditAdmissionParams): Promise<boolean> {
  if (params.message.conversation?.type !== GLOBAL_CONVERSATION_TYPE) return false;
  const editor = await params.prisma.user.findUnique({
    where: { id: params.editorUserId },
    select: { birthDate: true },
  });
  return isDeclaredMinor(editor?.birthDate, new Date(params.now ?? Date.now()));
}

export const VIEW_ONCE_EDIT_REFUSAL_MESSAGE = 'Un message à vue unique ne se modifie pas';
export const NOT_EDITABLE_KIND_REFUSAL_MESSAGE = 'Ce type de message ne se modifie pas';
export const ENCRYPTED_MESSAGE_EDIT_REFUSAL_MESSAGE = 'Ce message est chiffré : le serveur n’en réécrit pas le contenu en clair';

/**
 * #12792 — les refus que le CONTENU oppose à l'édition, hors chiffrement (qui a
 * son code stable, voir `editRefusalCode`). Les transports REST les servent en
 * 403 : seul un éditeur qui aurait été admis les reçoit, et il n'y a rien à
 * réessayer.
 */
export function isContentEditRefusal(reason: MessageEditRefusal): boolean {
  return reason === 'view-once' || reason === 'not-editable-kind';
}

/**
 * La phrase d'un refus d'édition sur le transport SOCKET — en un exemplaire,
 * pour que le handler n'empile plus de ternaire à chaque motif ajouté.
 */
export function describeEditRefusalForSocket(reason: MessageEditRefusal): string {
  switch (reason) {
    case 'conversation-closed':
      return CONVERSATION_CLOSED_EDIT_MESSAGE;
    case 'edit-window-expired':
      return 'You can no longer edit this message (24-hour limit exceeded)';
    case 'minor-global':
      return MINOR_GLOBAL_REFUSAL_MESSAGE;
    case 'end-to-end-encrypted':
      return E2EE_PLAINTEXT_REFUSAL_MESSAGE;
    case 'encrypted-message':
      return ENCRYPTED_MESSAGE_EDIT_REFUSAL_MESSAGE;
    case 'view-once':
      return VIEW_ONCE_EDIT_REFUSAL_MESSAGE;
    case 'not-editable-kind':
      return NOT_EDITABLE_KIND_REFUSAL_MESSAGE;
    default:
      return 'Message not found or you are not authorized to edit it';
  }
}

/**
 * #11375 — CE QUE L'ÉCRITURE ENREGISTRE comme auteur de la modification.
 *
 * Décision porteur du 2026-10-24 : un modérateur de plateforme modifie le
 * message d'un autre À VISAGE DÉCOUVERT. Les quatre transports d'édition
 * répandent ce résultat dans leur écriture (`thirdPartyEditorId` / `thirdPartyEditorRole`) :
 * le tiers est enregistré avec son rôle, et l'AUTEUR qui réécrit remet les deux
 * colonnes à `null` — la mention dit qui a écrit la DERNIÈRE version. Un refus
 * n'enregistre personne.
 */
export function editAttributionOf(admission: MessageEditAdmission, editorUserId: string): MessageEditorColumns {
  if (isEditRefused(admission) || !admission.asModerator) return AUTHOR_EDIT;
  return { thirdPartyEditorId: editorUserId, thirdPartyEditorRole: admission.editorRole ?? null };
}

/** Le code STABLE d'un refus d'édition, quand il en a un — les transports le servent à côté de la phrase. */
export function editRefusalCode(reason: MessageEditRefusal): string | undefined {
  return reason === 'end-to-end-encrypted' || reason === 'encrypted-message' ? E2EE_PLAINTEXT_REFUSED : undefined;
}

async function decideMessageEdit(
  params: MessageEditAdmissionParams
): Promise<MessageEditAdmission> {
  const { prisma, editorUserId, message, now = Date.now(), onError } = params;

  const isAuthor = Boolean(message.authorUserId) && message.authorUserId === editorUserId;

  // #9641 — l'avis porte la capture de son auteur : il ne la réécrit pas.
  if (isAuthor && captureNoticeOf({ id: '', conversationId: message.conversationId, senderId: '', ...message })) {
    return REFUSE('not-author');
  }

  if (!isAuthor) {
    const membership = await readLiveMembershipOrNone(prisma, message, editorUserId, onError);
    if (!membership) return REFUSE('not-a-member');
    if (membership.hidden) return REFUSE('hidden-by-history');

    const role = membership.globalRole;
    if (!isPrivilegedPlatformRole(role)) return REFUSE('not-author');

    return { admitted: true, asModerator: true, windowBypassed: false, editorRole: role };
  }

  // Parti ou banni, l'auteur ne réécrit plus rien dans la conversation. Sa lecture PROPAGE : une panne est une erreur à
  // rejouer (500), jamais un refus définitif qui ferait perdre l'édition à la file d'envoi du client.
  const membership = await readLiveMembership(prisma, message, editorUserId);
  if (!membership) return REFUSE('not-a-member');

  const ageMs = now - new Date(message.createdAt ?? NaN).getTime();
  if (!(ageMs > MESSAGE_EDIT_WINDOW_MS)) {
    return { admitted: true, asModerator: false, windowBypassed: false };
  }

  if (!isPrivilegedPlatformRole(membership.globalRole)) return REFUSE('edit-window-expired');

  return { admitted: true, asModerator: false, windowBypassed: true };
}
