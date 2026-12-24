/**
 * Sélections et includes Prisma partagés par les routes de
 * `conversations/core.ts` (liste, détail) — extrait de `core.ts` lors du
 * découpage #4284. Aucune logique de route ici : uniquement les constantes
 * `select`/`include` et leurs doc-comments d'origine, déplacés verbatim.
 */
import { messageLifetimeOpen } from '@meeshy/shared/utils/message-lifetime';
import type { Prisma } from '@meeshy/shared/prisma/client';
import { MESSAGE_ATTACHMENT_ORDER } from '../../services/attachments/attachmentIncludes';
import { conversationActiveMemberCountSelect } from './utils/active-member-count';
import { PREVIEW_ATTACHMENT_SUMMARY_LIMIT } from './utils/last-message-nature';
import { withoutCaptureNotices } from '../../services/messaging/captureNoticeVisibility';
import { AVATAR_RING_COLUMN } from '../../services/appearance/profileDecor';

/**
 * Participant fields fetched + serialized per participant in the GET
 * /conversations LIST response (up to 5 participants × N conversations per
 * page, so per-field over-fetch multiplies).
 *
 * T17 — `permissions` (a ~20-boolean ParticipantPermissions object) is
 * intentionally NOT selected here: no client (iOS SDK/app or web) reads
 * participant permissions in the list view, and the conversation DETAIL
 * endpoint (`GET /conversations/:id`) still fetches it via an unfiltered
 * include. `language` IS kept — the web frontend reads `participant.language`
 * for conversation-title language resolution (`apps/web/utils/user.ts`).
 */
export const conversationListParticipantSelect = {
  id: true,
  conversationId: true,
  type: true,
  userId: true,
  displayName: true,
  avatar: true,
  role: true,
  language: true,
  nickname: true,
  joinedAt: true,
  isActive: true,
  isOnline: true,
  lastActiveAt: true,
  user: {
    select: {
      id: true,
      username: true,
      displayName: true,
      firstName: true,
      lastName: true,
      avatar: true,
      banner: true,
      isOnline: true,
      lastActiveAt: true,
      // #10713 — chargé, jamais servi tel quel : composé en `profileDecor`.
      equippedAvatarRing: true,
      // #15717 — l'état du COMPTE (pas celui du participant) : chargé, jamais
      // servi tel quel, composé en `accountClosed` par `participantAccountClosure`.
      isActive: true
    }
  }
} as const;

/**
 * Sélection des préférences utilisateur jointes à une conversation (liste ET
 * détail). `customName` DOIT y figurer : c'est lui qui pilote le nom affiché
 * d'un DM côté client (`displayName = customName ?? title ?? …`). Son absence
 * historique créait un flip-flop de titre — la liste froide montrait le nom
 * du participant, puis le premier pin/mute rapportait `customName` via la
 * réponse du PATCH préférences et le titre basculait (vu « sandra raveloson »
 * → « Sany » 2026-07-04). Le champ doit AUSSI être déclaré dans le schema
 * wire (`userPreferences` de la conversation, api-schemas.ts), sinon
 * fast-json-stringify le strippe silencieusement — même piège que `reaction`,
 * sélectionné ici mais absent du wire jusqu'à ce même fix.
 */
export const conversationUserPreferencesSelect = {
  isPinned: true,
  isMuted: true,
  isArchived: true,
  // Lu SERVEUR-side pour masquer l'aperçu d'un historique effacé (cf.
  // `resolveVisibleLastMessages`), et SERVI au lecteur depuis #18925 : il
  // masque lui-même les messages antérieurs sans attendre la diffusion.
  clearHistoryBefore: true,
  // #18925 — les trois champs que `user:preferences-updated` diffuse et que la
  // ligne ne servait pas : `version` arbitre une diffusion contre la relecture
  // REST (`incoming.version <= local -> drop`), `mentionsOnly` et
  // `orderInCategory` faisaient retomber un store vierge sur « mentions
  // seulement » coupé et un ordre manuel perdu. DÉCLARÉS dans le schema wire
  // (`userPreferences`, api-schemas/conversation.ts).
  //
  // `version` n'arbitre pas TOUTE la ligne : `orderInCategory` (un
  // réordonnancement ne la fait pas monter, `reorderConversationPreferences`) et
  // `isArchived` de Global servie à un mineur (recouvert à la lecture,
  // `servedListRowRestriction`) lui échappent — pour eux, la relecture REST
  // fait foi, quelle que soit la version.
  version: true,
  mentionsOnly: true,
  orderInCategory: true,
  tags: true,
  categoryId: true,
  reaction: true,
  customName: true,
  // Choix collant du mode de lecture (G-121). Lu SERVEUR-side pour l'entrée
  // d'orchestrateur du pont ✦ (G-123, workshop A6) — pas déclaré dans le
  // schema wire, donc strippé de la réponse (la fiche le retire avant même) :
  // aucun client ne lit `readingMode` via CETTE route, `GET
  // /user-preferences/conversations/:id` reste l'unique surface qui l'expose.
  readingMode: true,
  // #26312 — ce que la conversation montre d'elle-même : la ligne de liste en a
  // besoin pour choisir l'original ou la traduction de son aperçu.
  translationDisplay: true,
  // #10631 — le fond et l'accent PERSONNELS du lecteur. Servi au lecteur SEUL
  // (le `where: { userId: viewerId }, take: 1` de l'appelant), et DÉCLARÉ dans
  // le schema wire (`userPreferences`, api-schemas/conversation.ts), sinon
  // fast-json-stringify le retire — même piège que `reaction`.
  appearance: true
} as const;

/**
 * Le message d'aperçu de la ligne de liste. Extrait en constante parce qu'il
 * est désormais lu par DEUX requêtes : la sélection imbriquée `take: 1` de la
 * liste, et la reprise ciblée qui cherche le dernier message ENCORE VISIBLE
 * quand celui-là est masqué pour ce lecteur (`clear-history` /
 * `delete-for-me`). Deux copies auraient dérivé, et l'aperçu de repli aurait
 * rendu une bulle amputée de la moitié de ses champs.
 */
export const conversationLastMessagePreviewSelect = {
  id: true,
  content: true,
  createdAt: true,
  senderId: true,
  messageType: true,
  isBlurred: true,
  isViewOnce: true,
  effectFlags: true,
  expiresAt: true,
  // #7451 — dit à `resolveLastMessageSummaryKind` que `expiresAt` est l'heure
  // INTERNE de destruction, et non l'échéance d'un lecteur.
  ephemeralDuration: true,
  // #8630 — la chaîne citée : une réponse meurt, pour son lecteur, avec ce
  // qu'elle cite, et sa ligne de liste passe alors à « expiré ».
  replyToId: true,
  // #7545 — la protection (chiffré) et la NATURE du message (système, appel,
  // transfert) que `resolveLastMessageNature` lit.
  isEncrypted: true,
  // #11381 — de quoi ouvrir un dernier message `server`/`hybrid` (`revealAtRestRows`) ;
  // `messageMinimalSchema` ne déclare ni le chiffré ni ses métadonnées : ils ne sortent pas.
  conversationId: true,
  encryptionMode: true,
  encryptedContent: true,
  encryptionMetadata: true,
  messageSource: true,
  origin: true,
  forwardedFromId: true,
  // Prisme Linguistique de l'aperçu. Les deux champs vivent dans le
  // MÊME document Mongo que le message (`translations` est une
  // colonne JSON, pas une relation) : les sélectionner ne coûte ni
  // jointure ni requête. Sans eux, la ligne de liste restait dans la
  // langue de l'expéditeur pour tout le monde — cf.
  // `utils/last-message-preview.ts`.
  translations: true,
  originalLanguage: true,
  // Lot 3 : aperçu de conversation — sans `metadata`, un dernier
  // message géolocalisé n'affiche jamais sa position dans la
  // liste des conversations.
  metadata: true,
  sender: {
    select: {
      id: true,
      userId: true,
      displayName: true,
      avatar: true,
      type: true,
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatar: true,
          // #10945 — le contour de l'expéditeur, résolu en `profileDecor` par `core-list.ts`.
          ...AVATAR_RING_COLUMN
        }
      }
    }
  },
  attachments: {
    // #7545 — bornée, plus plafonnée à 1 : `attachmentSummary` (« 3 photos ·
    // 1,4 Mo ») lit toutes les pièces jointes ; la liste n'en SERT que la
    // première (`core-list.ts`). Même borne que le socket.
    take: PREVIEW_ATTACHMENT_SUMMARY_LIMIT,
    orderBy: MESSAGE_ATTACHMENT_ORDER,
    select: {
      id: true,
      mimeType: true,
      thumbnailUrl: true,
      originalName: true,
      fileSize: true,
      // Media metadata for proper display
      duration: true,    // Audio/Video duration in ms
      width: true,       // Image/Video width
      height: true,      // Image/Video height
      pageCount: true,   // Documents
      audioKind: true,   // #21184 — nature d'un audio (talkie, messagerie)
      bitrate: true,     // Audio/Video bitrate
      sampleRate: true,  // Audio sample rate
      metadata: true,    // Additional metadata (effects, etc.)
      // #7594 — le texte alternatif (phrase d'un sticker de texte) et la
      // protection propre de la pièce, qui décide s'il peut partir.
      alt: true,
      isViewOnce: true,
      isBlurred: true,
      effectFlags: true
    }
  },
  _count: {
    select: { attachments: true }
  }
} as const;

/**
 * Iter 33 (F1) — GET /conversations/:id DETAIL include. Participants are
 * capped: a 500-member group used to ship ~500 KB of hydrated participants on
 * every conversation open. Clients tolerate a partial list (web renders the
 * first 3, iOS resolves DM titles from the first 2) and load the full roster
 * through the dedicated paginated GET /conversations/:id/participants
 * endpoint. The filtered `_count` carries the exact active-member total,
 * surfaced as `memberCount` in the response (declared in
 * `conversationSchema`, so it survives fast-json-stringify).
 *
 * Iter 35 (F8) — strict `select` instead of `include`: the wire schema
 * (`conversationParticipantSchema`) declares no nested `user` and only the
 * scalars below, so fast-json-stringify already stripped the rest — the DB was
 * hydrating dead fields (including the sensitive `sessionTokenHash` and the
 * embedded `anonymousSession` document) for up to 100 participants per open.
 * The nested user is server-side only: `generateDefaultConversationTitle`
 * reads displayName/username/firstName/lastName.
 */
export const CONVERSATION_DETAIL_PARTICIPANTS_CAP = 100;

export const conversationDetailInclude = {
  participants: {
    where: { isActive: true },
    orderBy: { joinedAt: 'asc' },
    take: CONVERSATION_DETAIL_PARTICIPANTS_CAP,
    select: {
      id: true,
      userId: true,
      type: true,
      displayName: true,
      avatar: true,
      role: true,
      permissions: true,
      // #20277 — la SURCHARGE de droits, et ELLE SEULE.
      //
      // `permissions` au-dessus est l'INSTANTANÉ du join ; ce que la passerelle
      // APPLIQUE est l'ensemble résolu (`resolveEntryRights`,
      // `middleware/auth.ts`), où `anonymousSession.rights` passe DEVANT. Sans
      // cette colonne, le détail — la lecture d'amorce que les trois clients
      // montent à chaque ouverture de fil — servait l'instantané périmé : un
      // droit retiré à un visiteur sans compte lui laissait sa tuile jusqu'au
      // premier `participant:rights-updated`, donc pour toujours s'il n'était
      // pas connecté au moment du geste.
      //
      // Le commentaire d'iter 35 (F8) ci-dessus reste JUSTE : c'est le document
      // embarqué ENTIER qui a été retiré du `select`, `sessionTokenHash` et le
      // profil de l'invité compris. Le `select` imbriqué ne ramène que les huit
      // booléens de la surcharge — pas de jointure, pas de requête de plus, et
      // rien de sensible n'est rehydraté. Le document est déjà lu : c'est une
      // projection, pas une lecture.
      anonymousSession: { select: { rights: true } },
      isActive: true,
      isOnline: true,
      lastActiveAt: true,
      joinedAt: true,
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          firstName: true,
          lastName: true,
          // #10713 — chargé, jamais servi tel quel : composé en `profileDecor`.
          equippedAvatarRing: true,
          // #15717 — l'état du COMPTE : composé en `accountClosed`, jamais servi tel quel.
          isActive: true
        }
      }
    }
  },
  _count: {
    select: conversationActiveMemberCountSelect
  }
} as const;

/**
 * La ligne de participant que le DÉTAIL charge — `anonymousSession.rights`
 * compris (#20277).
 *
 * Nommée pour que la loi des droits s'applique sur un TYPE et non sur `any` :
 * `participantRowWithServedRights` rend `Omit<T, 'anonymousSession'>`, ce qui ne
 * veut rien dire quand `T` est `any`, et le compilateur perdait alors jusqu'à
 * l'`id` de la ligne.
 */
export type ConversationDetailParticipantRow = Prisma.ParticipantGetPayload<{
  select: (typeof conversationDetailInclude)['participants']['select'];
}>;

/**
 * **CE QUE LA LIGNE DE LISTE CHARGE — et le schéma wire dit ce qu'elle doit
 * charger** (audit de cohérence iOS ↔ passerelle, 2026-09-11).
 *
 * Extrait de `core-list.ts` pour porter un type nommé (#3679, réduction de
 * dette `any`) — jusque-là dupliqué en littéral anonyme dans le `findMany`,
 * ce qui empêchait Prisma d'en dériver quoi que ce soit d'utilisable au site
 * d'appel, et empêchait tout témoin de lire ce que la requête charge vraiment.
 *
 * `description`, `defaultWriteRole`, `slowModeSeconds` et `autoTranslateEnabled`
 * sont DÉCLARÉS par `conversationMinimalSchema` : côté iOS, l'écran de
 * réglages d'un groupe compose ses valeurs « originales » depuis la
 * conversation de la LISTE (`ConversationSettingsView`, ouvert depuis
 * `ConversationListView`). Un lot antérieur (2026-09-11) les avait ajoutés à
 * une fonction distincte, `conversationListSelect`, jamais appelée par
 * aucune route — #6908 : la ligne de liste servait donc une description VIDE
 * sur un groupe qui en a une, « tout le monde peut écrire » sur un salon
 * restreint, et le mode lent DÉSACTIVÉ sur une conversation qui l'impose, le
 * correctif documenté n'ayant jamais été branché sur le point d'appel réel.
 * Les quatre champs sont désormais ICI, dans le `select` que la route
 * exécute — quatre colonnes du même document, qui ne coûtent ni jointure ni
 * requête.
 *
 * La loi est gardée par `conversation-list-select-parity.test.ts` : tout champ
 * que le schéma wire déclare ET que `Conversation` porte en colonne doit être
 * ici. `memberCount` en est la SEULE exception, et pour une raison écrite —
 * voir `_count` ci-dessous.
 */
export const conversationListQuerySelect = (viewerId: string) => ({
  id: true,
  title: true,
  description: true,
  type: true,
  identifier: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  lastMessageAt: true,
  banner: true,
  avatar: true,
  communityId: true,
  // Effectif compté par la base, PAS la colonne dénormalisée du même
  // nom : voir `conversationActiveMemberCountSelect`. La ligne de liste
  // en dépend visiblement (badge de groupe iOS `memberCount > 1`,
  // saturation de la couleur d'accent `min(memberCount/100, 1) × 0.2`),
  // et la colonne rendait `0` pour toute conversation créée depuis la
  // migration héritée : badge absent, et couleur d'accent différente
  // entre la liste et le fil ouvert, qui lui compte.
  _count: { select: conversationActiveMemberCountSelect },
  // Les quatre réglages de conteneur voyagent ENSEMBLE parce que l'écran qui
  // les lit les lit ensemble : un seul manquant et sa valeur par défaut passe
  // pour la valeur réelle, sans rien pour le signaler.
  defaultWriteRole: true,
  isAnnouncementChannel: true,
  slowModeSeconds: true,
  messageLifetimeSeconds: true,
  sharedBackground: true,
  autoTranslateEnabled: true,
  // #10720 — le chiffrement est optionnel par conversation : la fiche le lit ici.
  encryptionMode: true,
  // #11380 — depuis quand : un message en clair ANTÉRIEUR est de l'historique,
  // un message en clair postérieur se signale chez le lecteur.
  encryptionEnabledAt: true,
  // #7545 — ce qui s'est passé DEPUIS le dernier message, résolu en une
  // lecture batchée par page (`loadConversationListActivity`).
  lastReactionId: true,
  lastReactionAt: true,
  activeCallId: true,
  // #9026 — le rang de la ligne (`listRankAt`, `utils/list-rank.ts`).
  lastActivityAt: true,
  participants: {
    take: 5,
    where: {
      isActive: true
    },
    // #14107 — la demande en attente se lit sur la ligne du LECTEUR (un tête-à-tête :
    // toujours dans les cinq), jamais une lecture de plus ; le schéma de membre ne
    // déclare pas ces colonnes, et la liste les retire avant l'ETag (audit 3, F-a).
    select: { ...conversationListParticipantSelect, messageRequestAt: true, messageRequestRisk: true, messageRequestFromId: true }
  },
  // User preferences (pin/mute/archive/tags/catégorie/customName/reaction)
  userPreferences: {
    where: { userId: viewerId },
    take: 1,
    select: conversationUserPreferencesSelect
  },
  messages: conversationLastMessagePreviewQuery()
}) as const;

/**
 * La sélection imbriquée qui LIT cet aperçu — le `where`, l'ordre, le `take: 1`
 * et la projection ENSEMBLE.
 *
 * Extraite avec #16590, et pour la raison que la projection seule ne suffisait
 * pas à tenir : `GET /users/me/dashboard-stats` l'avait récrite à la main en
 * quatre champs, sans le bloc de protection ni l'exclusion des avis de capture.
 * Une projection partagée n'empêche pas une TROISIÈME copie du `where` ; le
 * bloc entier, si.
 *
 * #9630 — un avis de capture est une ligne silencieuse : jamais l'aperçu.
 */
export const conversationLastMessagePreviewQuery = () => ({
  // #26334 — une FONCTION : l'échéance se juge à l'instant de la requête.
  where: withoutCaptureNotices({ deletedAt: null, AND: [messageLifetimeOpen()] }),
  orderBy: { createdAt: 'desc' as const },
  take: 1,
  select: conversationLastMessagePreviewSelect,
}) as const;

/** La forme d'une ligne rendue par `prisma.conversation.findMany({ select: conversationListQuerySelect(...) })`. */
export type ConversationListRow = Prisma.ConversationGetPayload<{
  select: ReturnType<typeof conversationListQuerySelect>;
}>;

type ConversationListPreviewSenderBase = NonNullable<
  ConversationListRow['messages'][number]['sender']
>;
type ConversationListPreviewSenderUserBase = NonNullable<ConversationListPreviewSenderBase['user']>;

/**
 * L'expéditeur du dernier message d'aperçu, tel que `conversationLastMessagePreviewSelect`
 * le charge — plus une poignée de replis qu'AUCUN `select` de ce fichier ne
 * charge (`username`, `isOnline`, `lastActiveAt` au niveau participant ;
 * `firstName`, `lastName`, `isOnline`, `lastActiveAt` au niveau `user`) (#3679).
 * `core-list.ts` les lisait quand même sous un `as any` — ils évaluent
 * structurellement à `undefined` à chaque ligne, jamais autre chose. Les
 * garder ici EN TANT QUE TELS, plutôt que de les retirer, préserve le
 * comportement exact du site tout en nommant le cast.
 */
export type ConversationListPreviewSender = Omit<ConversationListPreviewSenderBase, 'user'> & {
  username?: string | null;
  isOnline?: boolean | null;
  lastActiveAt?: Date | null;
  user?:
    | (ConversationListPreviewSenderUserBase & {
        firstName?: string | null;
        lastName?: string | null;
        isOnline?: boolean | null;
        lastActiveAt?: Date | null;
      })
    | null;
};
