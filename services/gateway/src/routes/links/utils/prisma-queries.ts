import { messageLifetimeOpen } from '@meeshy/shared/utils/message-lifetime';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isValidMongoId } from '@meeshy/shared/utils/conversation-helpers';
import { attachmentMediaSelect, attachmentSideContentSelect, MESSAGE_ATTACHMENT_ORDER } from '../../../services/attachments/attachmentIncludes';
import { MESSAGE_SIDE_PROTECTION_SELECT } from '../../../services/attachments/mediaSideContent';
import { applyHistoryFloor } from '../../../services/historyFloor';
import { withOrphanedSenderRepair } from '../../../services/messaging/withOrphanedSenderRepair';

import { PARTICIPATION_VIVANTE } from '../../conversations/utils/access-control';
/**
 * Plafond d'affichage des listes membres / participants anonymes d'un lien de
 * partage (#4165). Aligné sur le plafond de `validatePagination` (≤ 100) : au
 * -delà, `totalMembers`/`totalAnonymousParticipants` (comptés à part, JAMAIS
 * dérivés de la longueur du tableau affiché) disent au client qu'il y en a
 * plus — c'est `membersHasMore`/`anonymousParticipantsHasMore` côté route.
 */
export const LINK_PARTICIPANT_DISPLAY_CAP = 100;

/** Sous-ensemble de `ParticipantPermissions` (schema.prisma) que `retrieval.ts` lit. */
type LinkParticipantPermissions = {
  canSendMessages: boolean;
  canSendFiles: boolean;
  canSendImages: boolean;
};

/** Sous-ensemble d'`AnonymousProfile` (schema.prisma) que `retrieval.ts` lit. */
type LinkAnonymousProfile = {
  username: string;
  firstName: string;
  lastName: string;
};

const senderInclude = {
  select: {
    id: true,
    displayName: true,
    avatar: true,
    type: true,
    language: true,
    isOnline: true,
    user: {
      select: {
        id: true,
        username: true,
        firstName: true,
        lastName: true,
        displayName: true,
        avatar: true,
        systemLanguage: true
      }
    }
  }
};

/**
 * Projection RACINE pour récupérer un lien de partage (#4166, critère 1).
 *
 * Remplace l'ancien `shareLinkIncludeStructure` : un `include` SANS `select`
 * à la racine charge toute colonne du modèle `ConversationShareLink` — les
 * compteurs de session (`maxUniqueSessions`, `currentUniqueSessions`),
 * `allowedCountries`/`allowedLanguages`/`allowedIpRanges`, `createdAt`/
 * `updatedAt` — pour n'en servir qu'une quinzaine. `findShareLinkByIdentifier`
 * est appelée par un SEUL site (`routes/links/retrieval.ts`, vérifié) : les
 * champs ci-dessous sont exactement ceux que ce site lit sur `shareLink`.
 *
 * `creator` a disparu : `retrieval.ts` ne lit jamais `shareLink.creator` — la
 * relation était chargée (profil complet de l'auteur du lien) sans qu'aucun
 * lecteur n'en fasse rien.
 */
export const shareLinkSelectStructure = {
  id: true,
  linkId: true,
  name: true,
  description: true,
  conversationId: true,
  allowViewHistory: true,
  allowAnonymousMessages: true,
  allowAnonymousFiles: true,
  allowAnonymousImages: true,
  allowedAttachmentKinds: true,
  requireAccount: true,
  requireEmail: true,
  requireNickname: true,
  requireBirthday: true,
  expiresAt: true,
  isActive: true,
  conversation: {
    select: {
      id: true,
      identifier: true,
      title: true,
      description: true,
      type: true,
      createdAt: true,
      // #6740 — `canPreview` (retrieval.ts) doit refuser l'aperçu public d'une
      // conversation FERMÉE, exactement comme `isConversationClosed` (SSOT,
      // `services/messaging/conversationWriteAdmission.ts`) le décide déjà pour
      // l'écriture. Les deux colonnes qu'elle lit — rien de plus.
      isActive: true,
      closedAt: true
    }
  }
};

/**
 * Est-ce que `userId` a une participation **VIVANTE** de type `user` dans cette
 * conversation ? Requête ciblée et indexée — indépendante de l'effectif de la
 * conversation, à l'inverse de l'ancien `participants.find(...)` sur la
 * relation chargée en bloc (#4165). Sert à la fois la garde d'accès et le
 * calcul de `userType` : un lecteur `hasAccess` par le cas spécial "meeshy"
 * sans être réellement participant reste `userType: 'anonymous'`, comme avant.
 *
 * « ACTIVE » jusqu'à #20183, et le NOM de cette fonction porte encore ce mot :
 * `isActive` nu est le SUR-ENSEMBLE de la loi, pas la loi. Le nom n'est pas
 * corrigé dans ce lot-là — le renommer toucherait son site d'appel pour une
 * raison étrangère au défaut — mais ce doc-comment est la seule chose qui
 * dise lequel des deux la clause épelle. Le nom juste serait
 * `findLiveUserParticipant`.
 */
export async function findActiveUserParticipant(
  prisma: PrismaClient,
  conversationId: string,
  userId: string
): Promise<{ id: string } | null> {
  return prisma.participant.findFirst({
    // #20183 — la PARTICIPATION VIVANTE. `retrieval.ts` en fait
    // `hasAccess = memberRow !== null || canPreview` : la ligne rendue donne
    // l'accès de MEMBRE à la fiche du lien, PAR-DESSUS ce que l'aperçu public
    // accorde. Sous `isActive` nu, un membre actif-et-banni le gardait.
    // Dans la clause et non en aval, bien que cette lecture serve AUSSI
    // `userType` : un banni n'est pas « un membre dont on masque des champs »,
    // il est absent.
    //
    // CE QUE CE RESSERREMENT NE FAIT PAS, mesuré par l'audit adversarial du
    // lot, parce qu'une garde partielle annoncée totale est pire qu'une garde
    // absente : il retire le SEUL grant de membre. Un banni garde exactement
    // ce qu'un INCONNU obtient — l'aperçu public (`canPreview` : lien actif,
    // `allowViewHistory`, non échu, conversation ouverte), messages compris —
    // et le salon GLOBAL « meeshy » reste admis INCONDITIONNELLEMENT pour tout
    // compte authentifié (`retrieval.ts`, avant toute lecture de participation).
    // Ce que le lot ferme est donc : l'accès de membre quand l'aperçu public
    // est fermé, l'étiquette `userType: 'member'`, et le `redirectTo` qui
    // envoie vers le fil. Fermer `canPreview` ou le cas « meeshy » pour un
    // banni est une décision de produit, pas ce correctif.
    where: { conversationId, userId, type: 'user', ...PARTICIPATION_VIVANTE },
    select: { id: true }
  });
}

/**
 * Page (bornée, `LINK_PARTICIPANT_DISPLAY_CAP`) des membres inscrits affichés
 * sur la fiche d'un lien. Ne sélectionne PAS `isOnline`/`lastActiveAt` : la
 * route les sert toujours masqués (lien consultable sans authentification),
 * les charger serait payer une colonne que rien ne lit.
 */
export async function findLinkMembers(
  prisma: PrismaClient,
  conversationId: string,
  take: number = LINK_PARTICIPANT_DISPLAY_CAP
): Promise<Array<{
  id: string;
  role: string;
  joinedAt: Date;
  user: { id: string; username: string; firstName: string | null; lastName: string | null; displayName: string | null; avatar: string | null } | null;
}>> {
  return prisma.participant.findMany({
    where: { conversationId, type: 'user', isActive: true },
    orderBy: { joinedAt: 'asc' },
    take: take,
    select: {
      id: true,
      role: true,
      joinedAt: true,
      user: {
        select: {
          id: true,
          username: true,
          firstName: true,
          lastName: true,
          displayName: true,
          avatar: true
        }
      }
    }
  });
}

/**
 * Page (bornée) des participants anonymes affichés. `isOnline`/`lastActiveAt`
 * SONT sélectionnés ici (contrairement aux membres) parce que la route les
 * gate — elle ne les tait pas — derrière `anonymousPresenceVisible`
 * (ADMIN/BIGBOSS uniquement, directive présence du 2026-08-25).
 */
export async function findLinkAnonymousParticipants(
  prisma: PrismaClient,
  conversationId: string,
  take: number = LINK_PARTICIPANT_DISPLAY_CAP
): Promise<Array<{
  id: string;
  displayName: string | null;
  avatar: string | null;
  language: string;
  isOnline: boolean;
  lastActiveAt: Date | null;
  joinedAt: Date;
  permissions: LinkParticipantPermissions | null;
  anonymousSession: { profile: LinkAnonymousProfile } | null;
}>> {
  return prisma.participant.findMany({
    where: { conversationId, type: 'anonymous', isActive: true },
    orderBy: { joinedAt: 'asc' },
    take: take,
    select: {
      id: true,
      displayName: true,
      avatar: true,
      language: true,
      isOnline: true,
      lastActiveAt: true,
      joinedAt: true,
      permissions: true,
      anonymousSession: { select: { profile: true } }
    }
  });
}

/** Effectifs VRAIS (membres inscrits / participants anonymes actifs) — comptés
 * à part des pages ci-dessus pour que `totalMembers`/`totalAnonymousParticipants`
 * restent exacts même quand l'affichage est tronqué au plafond. */
export async function countLinkParticipantsByType(
  prisma: PrismaClient,
  conversationId: string
): Promise<{ totalMembers: number; totalAnonymousParticipants: number }> {
  const [totalMembers, totalAnonymousParticipants] = await Promise.all([
    prisma.participant.count({ where: { conversationId, type: 'user', isActive: true } }),
    prisma.participant.count({ where: { conversationId, type: 'anonymous', isActive: true } })
  ]);
  return { totalMembers, totalAnonymousParticipants };
}

/** Effectif des participants anonymes actuellement en ligne — appelant
 * uniquement quand `anonymousPresenceVisible` (sinon la route sert `0`, comme
 * avant : la présence hors ADMIN/BIGBOSS n'a jamais été vraie sur cette route). */
export async function countOnlineAnonymousParticipants(
  prisma: PrismaClient,
  conversationId: string
): Promise<number> {
  return prisma.participant.count({
    where: { conversationId, type: 'anonymous', isActive: true, isOnline: true }
  });
}

/**
 * Récupère un lien de partage par différents identifiants
 */
export async function findShareLinkByIdentifier(
  prisma: PrismaClient,
  identifier: string
): Promise<any> {
  const isObjectId = isValidMongoId(identifier);

  if (isObjectId) {
    return prisma.conversationShareLink.findUnique({
      where: { id: identifier },
      select: shareLinkSelectStructure
    });
  }

  // `mshy_*` peut être un linkId (`mshy_<objId>.<ts>`) OU un identifier custom
  // (`mshy_meeshy-public`). Ne PAS supposer que tout `mshy_*` est un linkId —
  // un identifier custom ne matcherait jamais via findUnique(linkId). Accepter
  // les deux (cohérent avec le fix join `ab22f62ac`).
  return prisma.conversationShareLink.findFirst({
    where: { OR: [{ linkId: identifier }, { identifier: identifier }] },
    select: shareLinkSelectStructure
  });
}

/**
 * Ce que le LECTEUR a le droit de relire. `historyFloor` est le plancher rendu
 * par `services/historyFloor` pour sa participation ; `null` = tout. Les trois
 * lecteurs de ce module l'appliquent par la même fonction, jamais par une
 * clause écrite à la main.
 */
export type LinkMessageReadOptions = {
  readonly historyFloor?: Date | null;
};

/**
 * Récupère les messages d'une conversation avec pagination
 *
 * Ne charge PAS `statusEntries` : ce chemin les ramenait sans qu'aucun lecteur
 * ne les regarde — `formatMessageWithUnifiedSender`, seul formateur en aval,
 * ne les recopie même pas. Une relation payée à chaque page pour rien.
 */
export async function getConversationMessages(
  prisma: PrismaClient,
  conversationId: string,
  limit: number,
  offset: number,
  options: LinkMessageReadOptions = {}
): Promise<any[]> {
  return withOrphanedSenderRepair({ prisma, conversationIds: [conversationId] }, () => prisma.message.findMany({
    where: applyHistoryFloor({ conversationId, deletedAt: null, AND: [messageLifetimeOpen()] }, options.historyFloor ?? null),
    orderBy: { createdAt: 'desc' },
    take: limit,
    skip: offset,
    include: {
      sender: senderInclude
    }
  }));
}

/**
 * Récupère les messages avec toutes les relations pour l'endpoint /messages
 *
 * Ne charge PAS `statusEntries` : `formatLinkMessageWithDetails` les
 * recopiait bien, mais `messageSchema` (`routes/links/types.ts`) ne les déclare
 * pas — `fast-json-stringify` retirait le tableau juste après. Chargé, recopié,
 * jeté, sur CHAQUE page de messages d'un lien partagé et sans opt-in possible.
 *
 * Les rétablir demanderait de déclarer le champ au schéma, donc de publier des
 * accusés NOMINATIFS : à faire alors via le gate `showReadReceipts`
 * (`MessageReadStatusService.filterReadReceiptVisible`), comme le fait déjà
 * `GET /conversations/:id/statuses`.
 *
 * Ne charge pas non plus les pièces jointes ni les réactions du message CITÉ :
 * `formatReplyToMessage` ne rend d'une citation que son texte et son auteur, il
 * ne les a jamais recopiées. C'était une jointure imbriquée par page pour des
 * données qui n'atteignaient même pas le sérialiseur. Les pièces jointes et
 * réactions du message RACINE, elles, sont chargées ET servies.
 */
export async function getConversationMessagesWithDetails(
  prisma: PrismaClient,
  conversationId: string,
  limit: number,
  offset: number,
  options: LinkMessageReadOptions = {}
): Promise<any[]> {
  return withOrphanedSenderRepair({ prisma, conversationIds: [conversationId] }, () => prisma.message.findMany({
    where: applyHistoryFloor({ conversationId, deletedAt: null, AND: [messageLifetimeOpen()] }, options.historyFloor ?? null),
    orderBy: { createdAt: 'desc' },
    take: limit,
    skip: offset,
    include: {
      sender: senderInclude,
      // #20017 — la loi du contenu latéral ne peut RIEN garder sans ces deux
      // ajouts, et c'est ce qui rendait le défaut invisible : `maskedAttachment`
      // ne regarde que les drapeaux PRÉSENTS, et `mediaSideContentMayTravel`
      // rend `true` quand le porteur est absent. `attachmentMediaSelect` porte
      // `transcription` et `translations` et AUCUN drapeau de protection — son
      // propre doc-comment nomme ce fichier parmi les cinq qu'un lot de
      // CAPACITÉ (R4) a enrichis du couple Prisme ; aucun lot de PROTECTION
      // n'a suivi. Les drapeaux servent deux fois : ils arment la loi ici, et
      // sans eux le client d'un visiteur anonyme lit le silence comme « rien à
      // protéger » (l'INVERSION que `api-schemas/message.ts` décrit pour la
      // citation).
      attachments: {
        select: {
          ...attachmentMediaSelect,
          ...attachmentSideContentSelect,
          message: { select: MESSAGE_SIDE_PROTECTION_SELECT },
        },
        orderBy: MESSAGE_ATTACHMENT_ORDER,
      },
      replyTo: {
        include: {
          sender: senderInclude
        }
      },
      reactions: {
        select: {
          id: true,
          emoji: true,
          participantId: true,
          createdAt: true
        }
      }
    }
  }));
}

/**
 * Compte le nombre total de messages dans une conversation
 */
export async function countConversationMessages(
  prisma: PrismaClient,
  conversationId: string,
  options: LinkMessageReadOptions = {}
): Promise<number> {
  return prisma.message.count({
    where: applyHistoryFloor({ conversationId, deletedAt: null, AND: [messageLifetimeOpen()] }, options.historyFloor ?? null)
  });
}
