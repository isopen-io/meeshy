import type { QueryClient } from '@tanstack/react-query';
import type { StoreApi } from 'zustand/vanilla';

import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';
import type {
  AuthSessionRevokedEventData,
  AuthTokenExpiredEventData,
} from '@meeshy/shared/types/socketio-events/auth';
import type { TypingActionData, TypingEvent } from '@meeshy/shared/types/socketio-events/presence';
import type { PostRoomActionData } from '@meeshy/shared/types/socketio-events/social';

import type { ConversationStoreState } from '@/lib/conversation-store';
import { applyUserIdentityUpdated } from '@/lib/people/identity-updated';
import type { IdentityRefPort } from '@/lib/people/identity-ref-read';
import { webIdentityRefPort } from '@/lib/people/web-identity-ref-port';
import { endToEndRegimeLedger } from '@/lib/end-to-end-regime-ledger';
import { noteGalleryReception } from '@/lib/gallery/auto-save-runtime';
import type { SocketAuth, SocketClient, SocketFactory } from '@/lib/net/socket';
import type { OutboxState } from '@/lib/send/outbox-store';

import { deletedAccountOf, deletedAccountOfRevocation, ownDeletedAccount } from './account-deleted';
import { attachmentStatusDetailsQueryKey } from './attachments';
import { guestAccessEndOfSocketError, type GuestAccessEnd } from './guest-access-end';
import { CONVERSATION_CATEGORIES_QUERY_KEY, CONVERSATIONS_QUERY_KEY, relistConversations } from './conversations';
import { messagesQueryKey } from './messages';
import { applyAttachmentDeleted, decodeAttachmentDeletedEvent } from './realtime-attachment-deleted';
import { applyAttachmentReactionUpdate, isAttachmentReactionUpdate } from './realtime-attachment-reactions';
import { applyCitedPostWithdrawn, isCitedPostWithdrawnEvent } from './realtime-cited-post';
import { applyEncryptionChanged, isEncryptionChanged } from './realtime-encryption-changed';
import {
  applyMessageDeleted,
  applyMessageEdited,
  isMessageDeletedEvent,
  isMessageEditedEvent,
} from './realtime-message-mutations';
import { applyMessageHiddenForMe, applyMessageRestoredForMe, isMessageHiddenForMeEvent, isMessageRestoredForMeEvent } from './realtime-message-hidden';
import { applyViewerMembershipEnded, applyViewerMembershipRestored, viewerMembershipEndedOf, viewerMembershipRestoredOf } from './realtime-membership';
import { applyMemberCountChange, memberCountChangeOf, type MembershipChange } from './realtime-member-count';
import { applyConversationGone, conversationGoneOf, viewerConversationOf } from './realtime-conversation-gone';
import { applyMessagePinnedEvent, applyMessageUnpinnedEvent, isMessagePinnedEvent, isMessageUnpinnedEvent } from './realtime-message-pin';
import { applyMessageReactionUpdate, isMessageReactionUpdate } from './realtime-message-reactions';
/* LES DEUX CLÉS DU REJEU SOCIAL (#18641) — `feed-realtime.ts` (branché par
   `realtime-social.ts`) tire déjà `./feed` et `./stories` : les nommer ici
   n'ajoute AUCUN poids au chunk `realtime`, seulement la capacité de les
   périmer. */
import { FEED_QUERY_KEY } from './feed';
import { STATUS_MOODS_QUERY_KEY, STORY_TRAY_QUERY_KEY } from './stories';
import { FRIENDS_CATCH_UP_ROOTS, FRIENDS_QUERY_PREFIX } from './friends-keys';
import { ACTIVE_CALL_QUERY_KEY, CONVERSATION_ACTIVE_CALLS_ROOT } from './call-keys';
import { CALL_HISTORY_QUERY_PREFIX, MY_PREFERENCES_QUERY_KEYS, MY_PROFILE_QUERY_KEY } from './me-keys';
import { GROUP_CHALLENGE_QUERY_ROOT } from './game-group-challenge';
import { ENGAGEMENT_PROGRESS_QUERY_KEY } from './game-state-order';
import { PACK_CATCH_UP_ROOTS } from './pack-query-keys';
import {
  ATTACHMENT_STATUS_DETAILS_QUERY_ROOT,
  COMMUNITIES_QUERY_ROOT,
  CONVERSATION_MEMBERS_QUERY_ROOT,
  RELATION_BATTERY_SETTINGS_QUERY_ROOT,
  RELATION_PERSON_SETTINGS_QUERY_ROOT,
  RELATION_PHONE_REACHABILITY_SETTINGS_QUERY_ROOT,
  STICKERS_QUERY_KEY,
} from './realtime-catch-up-keys';
import { profileRepaintOfUserUpdated, repaintProfile } from './my-portrait';
import { PUBLIC_PROFILE_QUERY_PREFIX } from './public-profile';
import { NOTIFICATION_COUNTS_QUERY_KEY, NOTIFICATION_LISTS_KEY, type NotificationsDeps } from './notifications';
import { bindPublicationRoomTransport } from './publication-rooms';
import { createNotificationLiveHandlers } from './notifications-live';
import { resyncAfterSeqGap } from './notifications-realtime';
import { createSyncSeqTracker } from './sync-seq';
import { bindLiveCoverage, type LiveReturn } from './live-coverage';
import { withLiveReceipts } from './live-receipts-binding';
import {
  applyConversationUnreadUpdated,
  applyConversationUpdated,
  applyMessageAttachmentUpdated,
  applyMessageConsumed,
  applyMessageViewOncePurged,
  applyMessageNew,
  applyMessageTranslation,
  applyReadStatusUpdated,
  isAttachmentUpdated,
  isConversationUnreadUpdated,
  isConversationUpdated,
  isMessageConsumedEvent,
  isMessageViewOncePurgedEvent,
  isMessageTranslationEvent,
  isReadStatusUpdated,
  isSocketMessage,
} from './realtime-apply';
import { applyTranscriptionReady, isTranscriptionReady } from './realtime-transcription-ready';
import { mediaProcessingFailures } from './media-processing-failures';
import { applyAudioTranslationFailed, applyTranscriptionFailed, isMediaProcessingFailed } from './realtime-media-processing-failed';
import {
  applyMessageCountdownStarted,
  applyMessageExpired,
  isMessageCountdownStartedEvent,
  isMessageExpiredEvent,
  noteEphemeralDelivery,
} from './realtime-ephemeral';
import { catchUpFirstAuthentication, catchUpThreadMessage, createUnknownRowCatchUp } from './realtime-thread-catch-up';
import { participantRightsUpdatedListener } from './realtime-participant-rights';
import { viewerRoleUpdatedListener } from './realtime-viewer-role';
import { bindSocialRealtime } from './realtime-social';
import { STARRED_MESSAGES_QUERY_ROOT, applyStarredEvent } from './starred-messages-cache';
import { TYPING_SAFETY_TIMEOUT_MS, type TypingStoreApi } from './typing-store';

/**
 * LA CONNEXION TEMPS RÉEL (#5793) — UN socket par session (miroir
 * `MessageSocketManager.shared`, § 1.1 de la spécification), la RÈGLE
 * (reconnexion, dédoublonnage de frappe, application au cache) branchée sur
 * un `SocketClient` INJECTABLE (`net/socket.ts`) : jamais un vrai
 * `socket.io-client` dans ce fichier — c'est ce qui rend ce module
 * témoignable sans réseau (`socket.test.ts`).
 *
 * Ce que ce module NE FAIT PAS : `conversation:join`.
 * `AuthHandler._joinUserConversations` (`AuthHandler.ts:855-890`) rejoint
 * TOUTES les rooms de participation à l'authentification elle-même — aucun
 * événement client n'est nécessaire (§ 1.4 point 3 de la spécification).
 *
 * Ce qu'il FAIT à la place pour les PUBLICATIONS : `post:join` / `post:leave`
 * pour les salles que les écrans tiennent (`publication-rooms.ts`, #7395) — la
 * passerelle ne peut pas deviner ce qu'un écran montre.
 */

/**
 * **LES FAMILLES PERSONNELLES QU'UNE SURDITÉ DU SOCKET PREND EN ENTIER**
 * (#6288, #6321, #6974, #7378, #18573).
 *
 * Déclarées ICI, une fois, parce que les DEUX rattrapages d'`onAuthenticated`
 * les doivent — la reconnexion comme la première connexion. Elles étaient
 * épelées dans la seule branche de reconnexion, et trois lots de suite y ont
 * ajouté la leur sans voir l'autre branche : c'est cette absence de liste, et
 * non un arbitrage, qui a laissé la cloche mentir après chaque démarrage à
 * froid (#18573).
 *
 * Chacune porte sa propre raison, et aucune n'est la racine de sa voisine :
 *
 * - **les LISTES de la cloche** (#6288) parce qu'aucun gestionnaire n'a vu les
 *   lignes de l'intervalle. À la DIFFÉRENCE de `notifications-realtime.ts:92`
 *   (`refetchType: 'none'`, qui a déjà écrit la ligne dans le cache), il faut
 *   ici un vrai refetch : il n'y a rien d'écrit à réconcilier ;
 * - **les COMPTES de la cloche** (#6974) parce que rien d'autre ne les
 *   rafraîchit à cet instant — mesuré : leur unique lecteur
 *   (`use-notification-counts.ts`) ne relit que sur FOCUS de fenêtre, et ni une
 *   coupure du seul socket ni un démarrage à froid n'en produit un (le
 *   navigateur n'a jamais cessé d'être « en ligne », et la fenêtre est déjà au
 *   premier plan) ;
 * - **les DEMANDES D'AMITIÉ, les CERCLES et les BLOQUÉS** (#6321, #26647, #19366)
 *   parce qu'une demande ou un blocage de l'intervalle n'a atteint aucun socket ;
 *   jamais les suggestions, qu'aucun événement ne nourrit (`FRIENDS_CATCH_UP_ROOTS`) ;
 * - **les MESSAGES FAVORIS** (#7378) parce qu'un `message:starred` posé depuis
 *   un AUTRE appareil dans l'intervalle n'a atteint aucun socket, et que
 *   l'étoile du fil mentirait jusqu'à la prochaine relecture ;
 * - **le PROFIL du lecteur** (#18914) parce qu'un `profile:updated` émis dans
 *   l'intervalle n'a atteint aucun socket : la session suit `GET /me`, sans
 *   attendre ses trente minutes de fraîcheur. La première connexion s'en passe
 *   quand la page vient de le lire, comme pour la progression (`justReadHere`).
 *
 * - **le FIL SOCIAL et le RAIL DES STORIES** (#18641) parce que les dix `post:*`
 *   et les six `story:*` de cette connexion n'atteignent un socket qu'une fois
 *   les salles de publication rejointes (`publicationRooms.rejoin()`, ci-dessous) ;
 * - **les HUMEURS** (#18914) — le corpus `?scope=statuses` que le rail et les
 *   pastilles d'avatar lisent — pour la même raison, et par la même salle ;
 * - **les CATÉGORIES de conversation** (#18641) parce que les quatre `category:*`
 *   voyagent dans la room PERSONNELLE, rejointe à l'authentification elle aussi.
 *
 * Les deux familles de la cloche sont NOMMÉES plutôt que leur racine
 * `['notifications']` balayée : c'est refuser d'emporter la prochaine requête
 * qu'on rangera sous cette racine sans l'avoir décidé — la garde
 * `socket.test.ts` y tient une sentinelle. Même raison pour les deux `exact`
 * ci-dessous : `['feed','new-count']` est un ENTIER qui partage la racine du
 * fil (`feed-new-count.ts`), et `STATUS_MOODS_QUERY_KEY` partage `['stories']`
 * avec le rail — TanStack comparant par PRÉFIXE, les nommer exactement est la
 * règle #6974.
 *
 * Les CONVERSATIONS n'y figurent pas, et ce n'est pas un oubli : les deux
 * branches n'en prennent pas la même portée. Une coupure invalide la racine
 * entière (la liste, la case, la page du fil) ; la première connexion n'en
 * prend que la liste et le fil VIVANT, parce que ni la case ni une fenêtre
 * ancrée ne sont nourries par ce que l'intervalle a emporté (#7420). C'est la
 * SEULE famille dont la portée diffère entre les deux branches, et c'est
 * pourquoi elle reste écrite à la main dans `catchUpFirstAuthentication`.
 *
 * **ET LA LISTE ÉTAIT COMPLÈTE DE MOITIÉ** (#20438, cycle 221). Treize
 * familles y figuraient quand le socket en ÉCRIT vingt-sept. Ce qui a tenu la
 * lacune n'est pas un oubli mais un RAISONNEMENT, qui vivait dans
 * `unqueuedFamilyVerdict.ts` et dans #20353 : « une relecture sert la vérité,
 * à son `staleTime` près ». Mesuré, il ne tient pas —
 * `refetchOnReconnect: true` (`query-client.ts`) est branché sur
 * l'`onlineManager` de TanStack, qui écoute les transitions `online` /
 * `offline` du NAVIGATEUR, et **rien dans `apps/web/src` ne le relie au
 * socket**. Les coupures de socket les plus fréquentes n'ont aucune transition
 * réseau : redémarrage de la passerelle, déploiement, expiration d'inactivité,
 * coupure de proxy, ré-authentification — #20224 l'avait déjà mesuré pour la
 * file d'envoi, sans en tirer la conséquence générale. Et une requête
 * seulement PÉRIMÉE n'est pas relue : TanStack relit sur un DÉCLENCHEUR
 * (montage, focus, reconnexion réseau, invalidation), jamais sur l'écoulement
 * du `staleTime`.
 *
 * > **Pour une coupure de socket, ce rattrapage est le SEUL rattrapage du
 * > web.** Un `staleTime` n'atténue que le démarrage à FROID (par
 * > `refetchOnMount`) ; il n'atténue rien d'un écran OUVERT.
 *
 * Les familles entrées à ce lot sont commentées une à une dans la liste — le
 * COMPTE ne s'écrit pas ici : il se lit dans la liste, et une mesure recopiée
 * dans une prose dérive au premier ajout.
 *
 * **Des familles restent DEHORS avec leur raison, et c'est une décision, pas
 * une lacune** : les états de proximité (`['relations', …]` — batterie, chutes,
 * inactivité, appels, joignabilité) portent CHACUN son rattrapage, écrit sur
 * place (« à chaque socket accrochée, `GET /relations/…` rattrape »), et les
 * métriques d'exploitation sont SONDÉES. Le cliquet de ce lot
 * (`socket-missed-catch-up.test.ts` § #20438) ne les exempte pas d'office : il
 * exige que la raison soit déclarée, et il rougit sur une exemption dont la
 * famille n'est plus écrite.
 *
 * **LE NOM EST LA MOITIÉ DU CORRECTIF** (#20336, cycle 217). Cette liste
 * s'appelait `CATCH_UP_PERSONAL_FAMILIES`, un nom de SOUS-CATÉGORIE : #18641 et
 * #18914 ont ajouté quatre familles de PUBLICATION à la seule branche de
 * reconnexion, parce qu'une liste de familles « personnelles » n'avait pas de
 * place pour elles. Le correctif structurel de #18573 — « déclarée une fois » —
 * n'a donc pas tenu deux lots. Elle est nommée par la PROPRIÉTÉ qu'elle porte :
 * ce que la fenêtre a emporté, quelle que soit la famille.
 */
type CatchUpFamily = {
  readonly queryKey: readonly unknown[];
  /**
   * La famille est-elle prise EXACTEMENT, ou par son préfixe ?
   *
   * **REQUIS, jamais optionnel** : la portée est la moitié du contrat d'une
   * famille, et un défaut implicite se lit comme un arbitrage qui n'a pas eu
   * lieu. C'est la règle que le dépôt applique déjà aux schémas de réponse —
   * « le silence n'est jamais la réponse » — et elle vaut ici pour la même
   * raison : plusieurs de ces clés ont un VOISIN sous leur racine
   * (`['feed','new-count']`, le rail des stories, et tout ce qui vit sous
   * `['me']`), et une famille posée sans y penser balaierait le sien.
   */
  readonly exact: boolean;
};

const CATCH_UP_FAMILIES: readonly CatchUpFamily[] = [
  { queryKey: NOTIFICATION_LISTS_KEY, exact: false },
  { queryKey: NOTIFICATION_COUNTS_QUERY_KEY, exact: false },
  ...FRIENDS_CATCH_UP_ROOTS.map((queryKey) => ({ queryKey, exact: false })),
  { queryKey: STARRED_MESSAGES_QUERY_ROOT, exact: false },
  { queryKey: MY_PROFILE_QUERY_KEY, exact: false },
  { queryKey: FEED_QUERY_KEY, exact: true },
  { queryKey: STORY_TRAY_QUERY_KEY, exact: false },
  { queryKey: STATUS_MOODS_QUERY_KEY, exact: true },
  { queryKey: CONVERSATION_CATEGORIES_QUERY_KEY, exact: false },
  /* Les projections du document de réglages (#20349) — RÉPANDUES, jamais
     nommées une à une : c'est le même ensemble que le gestionnaire de
     `user:preferences-updated` itère, et le dupliquer ici le laisserait
     diverger au premier réglage ajouté. `exact: true` est mesuré : ni
     `['me','app-preferences']` ni `['me','circle-notify']` n'a de descendant,
     donc rien ne justifie de balayer leur racine `['me']`, qui emporterait les
     stickers, les packs et la progression du Jeu — chacun avec sa propre
     portée ci-dessous. (Cette note a dit « le profil et le journal d'appels »
     jusqu'à #20438 : le journal est `['calls','history']`, une AUTRE racine,
     seulement DÉCLARÉE dans `me-keys.ts`.) */
  ...MY_PREFERENCES_QUERY_KEYS.map((queryKey) => ({ queryKey, exact: true })),
  /* LES FAMILLES QUE LE SOCKET ÉCRIT ET QUE RIEN NE RATTRAPAIT (#20438) —
     relevées mécaniquement, puis gelées par le cliquet de ce lot. Chacune a un
     écrivain branché sur CETTE connexion, et aucune racine qui la préfixe dans
     les deux branches. */

  /* LE TROMBINOSCOPE de la conversation ouverte — `conversation-members-live.ts`,
     cinq événements (rang, départ, bannissement, arrivée, débannissement). C'est
     une surface de MODÉRATION : la coupure y laisse un membre banni ou parti en
     liste, et le geste qu'un administrateur pose dessus revient en refus que rien
     n'explique. Hors de `['conversations', …]` par décision
     (`conversation-members.ts`), donc hors du seul préfixe que la reconnexion
     périme. */
  { queryKey: CONVERSATION_MEMBERS_QUERY_ROOT, exact: false },
  /* LA COMMUNAUTÉ — `community-live.ts` (`community:updated`) et
     `community-member-live.ts` (entrée, départ, rang). Par PRÉFIXE : la liste, la
     fiche, les membres et les demandes d'adhésion vivent sous cette racine, et
     les quatre événements en touchent plusieurs à la fois. */
  { queryKey: COMMUNITIES_QUERY_ROOT, exact: false },
  /* CE QUE J'ACCORDE À UNE PERSONNE (#19397) — `settings-changed-live.ts`
     (`relation:settings-changed`) : un réglage changé sur un autre appareil
     pendant la coupure. Par PRÉFIXE : une entrée par personne, et seule la fiche
     OBSERVÉE sera relue. */
  { queryKey: RELATION_PERSON_SETTINGS_QUERY_ROOT, exact: false },
  { queryKey: RELATION_BATTERY_SETTINGS_QUERY_ROOT, exact: false },
  { queryKey: RELATION_PHONE_REACHABILITY_SETTINGS_QUERY_ROOT, exact: false },
  /* LA PROGRESSION DU JEU — `game-state-live.ts` (`game:updated`,
     `game:missions-updated`). `exact` : `['me','engagement']` n'a pas de
     descendant, et sa racine `['me']` porte tout le reste de ce bloc. */
  { queryKey: ENGAGEMENT_PROGRESS_QUERY_KEY, exact: true },
  /* LE DÉFI DE GROUPE de la semaine — `game-state-live.ts`
     (`group-challenge:progressed`, #21222). Par PRÉFIXE : une semaine par
     conversation, et un geste fait pendant la coupure ne s'annonce plus. */
  { queryKey: GROUP_CHALLENGE_QUERY_ROOT, exact: false },
  /* MA BIBLIOTHÈQUE DE STICKERS — `library-sync.ts` APPLIQUE la charge au cache
     au lieu de l'invalider, décision écrite sur place et juste : ce qu'on
     applique est exactement ce qu'une coupure fait PERDRE, et les cinq minutes
     de `STICKERS_STALE_TIME` ne relisent rien d'un écran déjà ouvert. */
  { queryKey: STICKERS_QUERY_KEY, exact: true },
  /* LES PACKS — `installation-sync.ts` (`pack:installation-updated`, #20354) :
     un pack acheté ou GAGNÉ sur un autre appareil. QUATRE racines, dérivées de
     `pack-query-keys.ts` : les stickers gardent leurs clés historiques, que
     `['me','packs']` ne préfixe pas. Le SOLDE (`['me','packs','balance']`) entre
     dans la portée par préfixe et c'est sans effet : sa requête est inerte
     (`enabled: false`), donc rien ne part — `loadCatalogue` l'écrit à chaque
     relecture de la vitrine. */
  ...PACK_CATCH_UP_ROOTS.map((queryKey) => ({ queryKey, exact: false })),
  /* LE PROFIL PUBLIC ouvert — écrit par ce module même (les quatre familles de
     demande d'ami) et par `profile-decor/equip.ts`. Par préfixe : chaque profil
     a son entrée sous cette racine, et seul celui qui est OBSERVÉ sera relu. */
  { queryKey: PUBLIC_PROFILE_QUERY_PREFIX, exact: false },
  /* LES DÉTAILS D'ÉTAT d'une pièce jointe (#7226) — écrits par ce module sur
     `attachment-status:updated`. Par préfixe : une entrée par pièce. */
  { queryKey: ATTACHMENT_STATUS_DETAILS_QUERY_ROOT, exact: false },
  /* LE JOURNAL D'APPELS — `lib/calls/call-socket-bridge.ts` le périme quand un
     appel finit. Un appel manqué PENDANT la coupure n'atteint aucun socket, et
     c'est précisément l'entrée que le journal existe pour montrer. Par préfixe :
     chaque filtre et chaque raffinement y a son entrée (`callHistoryQueryKey`).
     Sa racine est `['calls']`, pas `['me']` — il est seulement DÉCLARÉ dans
     `me-keys.ts`, ce qu'un témoin de portée avait pris pour l'inverse. */
  { queryKey: CALL_HISTORY_QUERY_PREFIX, exact: false },
  /* L'APPEL EN COURS (#26649) — poussé par `conversation:updated`, plus sondé. */
  { queryKey: ACTIVE_CALL_QUERY_KEY, exact: true },
  { queryKey: CONVERSATION_ACTIVE_CALLS_ROOT, exact: false },
];

function isTypingEvent(payload: unknown): payload is TypingEvent {
  if (typeof payload !== 'object' || payload === null) return false;
  const p = payload as Record<string, unknown>;
  return typeof p.userId === 'string' && typeof p.conversationId === 'string' && typeof p.username === 'string';
}

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * `message:pending-delivered` (#7223) — charge INLINE, aucun type exporté
 * (`packages/shared/types/socketio-events/event-maps.ts:382` : `{ count:
 * number; conversationIds: string[] }`), motif `PostLikeEvent` ci-dessous :
 * une garde LOCALE plutôt qu'un import qui n'existe pas dans `@meeshy/shared`.
 */
type PendingMessagesDeliveredEvent = { readonly count: number; readonly conversationIds: readonly string[] };

function isPendingMessagesDeliveredEvent(payload: unknown): payload is PendingMessagesDeliveredEvent {
  if (typeof payload !== 'object' || payload === null) return false;
  const p = payload as Record<string, unknown>;
  return (
    isFiniteNumber(p.count) &&
    Array.isArray(p.conversationIds) &&
    p.conversationIds.every((id) => typeof id === 'string')
  );
}

/** `AttachmentStatusUpdatedEventData` (`@meeshy/shared/types/socketio-events/
 * attachment.ts`), réduite au SEUL champ que la feuille « Infos du message »
 * (#7226) doit router : `attachmentId`, qui nomme la query à invalider. Les
 * autres champs (`action`, `playPositionMs`…) sont déjà dans la ligne que le
 * REFETCH ramènera — les relire ici doublerait la source de vérité. */
type AttachmentStatusEvent = { readonly attachmentId: string };

function isAttachmentStatusEvent(payload: unknown): payload is AttachmentStatusEvent {
  if (typeof payload !== 'object' || payload === null) return false;
  return typeof (payload as Record<string, unknown>).attachmentId === 'string';
}

export type RealtimeSessionInfo = SocketAuth;

export type RealtimeDeps = {
  readonly base: string;
  readonly socketFactory: SocketFactory;
  readonly queryClient: QueryClient;
  readonly typing: TypingStoreApi;
  readonly conversationStore: StoreApi<ConversationStoreState>;
  /** L'OUTBOX (D-28) — `applyMessageNew` y PROMEUT l'entrée en vol dont
   * l'écho porte le `clientMessageId` : sans elle, le fil rendrait DEUX lignes
   * pour un même message (la rangée optimiste vit dans l'outbox, jamais dans la
   * page du cache — `realtime-apply.ts` § `applyMessageNew`). */
  readonly outbox: StoreApi<OutboxState>;
  /** Résolu à CHAQUE événement (jamais figé à la construction) : l'identité
   * du lecteur peut changer sous une connexion qui vit (rare, mais un
   * appelant qui figerait cette valeur romprait le filtre « jamais soi-même »
   * sans qu'aucun test ne le voie). */
  readonly viewerId: () => string;
  /** `auth:session-revoked` ferme la session, comme `auth:token-expired` quand
   * `onTokenExpired` est absent (l'invité d'un lien). */
  readonly onClearSession: (reason?: AuthSessionRevokedEventData['reason']) => void;
  /** `auth:token-expired` d'un COMPTE (#23996, D-250) : le jeton se renouvelle,
   * la session reste ; la connexion repart quand le magasin tient le jeton neuf. */
  readonly onTokenExpired?: () => void;
  /** `error { code: SHARE_LINK_EXPIRED }` (#10442) — l'accès de l'invité est
   * fini : la connexion se ferme d'elle-même et ne se rouvre plus. */
  readonly onGuestAccessEnded?: (reason: GuestAccessEnd) => void;
  /** Le compte NOMMÉ supprimé (#10237) : `error { code: ACCOUNT_DELETED, accountId }`
   * ou `auth:session-revoked { deletedAccountId }` — jamais le compte actif. */
  readonly onAccountDeleted?: (accountId: string) => void;
  /** `conversation:closed` / `conversation:obsoleted` (#14645) : le fil ouvert de cette conversation se referme. */
  readonly onConversationGone?: (conversationId: string) => void;
  /** Le transport de la cloche : la notification arrivée sur le fil OUVERT se marque lue par lui (#18907). Absent : elle reste non lue. */
  readonly notificationsApi?: NotificationsDeps;
  /** Le compte de la session qui a OUVERT la connexion — seul nommable (audit #10237) ; `null` pour un invité. */
  readonly account?: string | null;
  /** Le port `identity-ref` (#23311) : le cache de personnes et son résolveur, par où `user:identity-updated` relit
   * une identité à sa nouvelle version. Absent : celui de l'application (`webIdentityRefPort`). */
  readonly identityRefs?: IdentityRefPort;
  /** Horloge INJECTABLE (motif `perform-send.ts`) — jamais `Date.now()` lu
   * directement, pour que le témoin d'expiration soit déterministe. */
  readonly now?: () => number;
  /** Le MINUTEUR DE SÉCURITÉ (`typingSafetyTimeout`, 15 s, miroir
   * `ConversationSocketHandler.swift:1490-1492`) est possédé ICI — ce
   * module a l'horloge de la connexion à offrir, `typing-store.ts` reste un
   * réducteur pur (motif `outbox-store.ts`/`perform-send.ts`). INJECTABLE
   * pour que `socket.test.ts` déclenche l'expiration SANS attendre 15 s
   * réelles : un témoin capture `(fn, ms)` et appelle `fn()` lui-même. */
  readonly scheduleTimeout?: (fn: () => void, ms: number) => unknown;
  readonly clearTimeoutFn?: (handle: unknown) => void;
  /** `window` INJECTABLE — un témoin `bun:test` n'a pas de DOM ; `undefined`
   * désactive proprement le rebranchement sur `online` (§ 1.4 de la
   * spécification : « `online` ⇒ `connect()` immédiat si déconnecté »). */
  readonly windowTarget?: {
    addEventListener(type: 'online', listener: () => void): void;
    removeEventListener(type: 'online', listener: () => void): void;
  };
};

export type RealtimeConnection = {
  readonly socket: SocketClient;
  /** Ce qu'un retour au premier plan dit au rattrapage (#26647). */
  readonly returns: LiveReturn;
  /** `typing:start`/`typing:stop` — émis vers le SEUL canal que la
   * passerelle accueille (§ 3.3 de la spécification). No-op côté réception :
   * la passerelle ne renvoie jamais ceci à son propre émetteur. */
  emitTyping(conversationId: string, isTyping: boolean): void;
  /** Démonte TOUS les écouteurs, ANNULE tout minuteur de sécurité en attente,
   * puis déconnecte — appelé quand la session redevient `anonymous`
   * (`api/realtime.ts`). */
  destroy(): void;
};

const CATEGORY_EVENTS = [
  SERVER_EVENTS.CATEGORY_CREATED,
  SERVER_EVENTS.CATEGORY_UPDATED,
  SERVER_EVENTS.CATEGORY_DELETED,
  SERVER_EVENTS.CATEGORIES_REORDERED,
] as const;

function defaultWindow(): RealtimeDeps['windowTarget'] {
  return typeof window === 'undefined' ? undefined : window;
}

export function createRealtimeConnection(session: RealtimeSessionInfo, deps: RealtimeDeps): RealtimeConnection {
  const now = deps.now ?? Date.now;
  const scheduleTimeout = deps.scheduleTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimeoutFn = deps.clearTimeoutFn ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const windowTarget = deps.windowTarget ?? defaultWindow();
  /* Une conversation hors de la liste en cache la fait relire (#10573). */
  const unknownRows = createUnknownRowCatchUp({ queryClient: deps.queryClient, scheduleTimeout, clearTimeoutFn, now });

  const socket = deps.socketFactory({
    base: deps.base,
    auth: session,
  });

  /**
   * LES SALLES DE PUBLICATION (#7395) — `publication-rooms.ts` tient le COMPTE (quels
   * écrans tiennent quelle salle) ; la connexion ÉMET. Rien ne part sur un
   * socket COUPÉ : `socket.io-client` tamponnerait l'émission et la viderait
   * dès la reconnexion, AVANT que la passerelle ait réauthentifié le socket —
   * `handleJoinPost` la refuserait (« User not authenticated ») et la salle
   * resterait perdue. Le rejeu d'`onAuthenticated` s'en charge ; un `leave`
   * sur un socket coupé n'a rien à quitter, la passerelle a déjà vidé ses
   * salles.
   */
  const emitPostRoom = (event: typeof CLIENT_EVENTS.JOIN_POST | typeof CLIENT_EVENTS.LEAVE_POST, postId: string): void => {
    if (!socket.connected) return;
    const body: PostRoomActionData = { postId };
    socket.emit(event, body);
  };
  const publicationRooms = bindPublicationRoomTransport({
    join: (postId) => emitPostRoom(CLIENT_EVENTS.JOIN_POST, postId),
    leave: (postId) => emitPostRoom(CLIENT_EVENTS.LEAVE_POST, postId),
  });

  /** Un minuteur de SÉCURITÉ par (conversation, frappeur) — REMIS À ZÉRO à
   * chaque `typing:start` du MÊME frappeur (miroir iOS, doc-comment ci-
   * dessus), ANNULÉ dès que `typing:stop` arrive en premier. */
  const typingTimers = new Map<string, unknown>();
  /** Le séparateur est ÉCHAPPÉ (`\u0000`), jamais le caractère NUL écrit tel
   * quel dans la source (revue #5652) : un octet nul fait classer le fichier
   * BINAIRE par git — `git diff` rendait « Binary files differ » sur le module
   * le plus sensible du lot, donc plus aucune revue de son diff, et `grep` le
   * saute par défaut. Valeur d'exécution identique. */
  const typingKey = (conversationId: string, userId: string): string => `${conversationId}\u0000${userId}`;

  const armTypingSafetyTimeout = (conversationId: string, userId: string): void => {
    const key = typingKey(conversationId, userId);
    const existing = typingTimers.get(key);
    if (existing !== undefined) clearTimeoutFn(existing);
    typingTimers.set(
      key,
      scheduleTimeout(() => {
        typingTimers.delete(key);
        deps.typing.getState().stop(conversationId, userId);
      }, TYPING_SAFETY_TIMEOUT_MS),
    );
  };

  const disarmTypingSafetyTimeout = (conversationId: string, userId: string): void => {
    const key = typingKey(conversationId, userId);
    const existing = typingTimers.get(key);
    if (existing === undefined) return;
    clearTimeoutFn(existing);
    typingTimers.delete(key);
  };

  /**
   * `message:new` RÉTRACTE la frappe de SON AUTEUR (#6171, G2) — miroir
   * `ConversationListViewModel.swift:992-1013` : « l'arrivée du message est
   * la preuve la plus forte que la frappe est terminée … il ne retire que
   * CET auteur et laisse les autres frappeurs en place ». La règle vit ICI
   * (`api/socket.ts`), pas dans `realtime-apply.ts` : la seconde est PURE sur
   * le cache et ne connaît pas le magasin de frappe (D-40) — ne pas lui
   * donner une dépendance de plus.
   *
   * DEUX ESPACES D'IDS (doc `conversation.ts:210-226`) : `senderId` porte un
   * `Participant.id`, `sender.userId` un `User.id` — le magasin de frappe est
   * indexé par `userId` (`typing:start`, `TypingEvent.userId`), donc les DEUX
   * candidats sont retirés, dédoublonnés. `stop` est IDEMPOTENT
   * (`typing-store.ts:56-67`) : un candidat qui ne tapait pas ne coûte rien.
   */
  const onMessageNew = (payload: unknown): void => {
    if (!isSocketMessage(payload)) return;
    applyMessageNew(deps.queryClient, deps.outbox, payload);
    unknownRows.note(payload.conversationId);
    /* LE DÉCOMPTE PART D'ICI, PAS DU PREMIER PIXEL (#7454) — le fil peut être
       fermé quand l'éphémère arrive ; c'est cet instant-là qui fait foi. */
    noteEphemeralDelivery(payload, now());
    /* LA GALERIE DE LA COQUE ANDROID (#8308) — à la RÉCEPTION, une seule fois,
       jamais un média protégé ni le mien, seulement si « Sauvegarder média »
       est ouvert (#14641) ; sans effet hors de la coque. */
    noteGalleryReception(payload, deps.viewerId(), deps.queryClient);

    const candidates = new Set([payload.senderId, payload.sender?.userId].filter((id): id is string => id !== undefined));
    for (const userId of candidates) {
      disarmTypingSafetyTimeout(payload.conversationId, userId);
      deps.typing.getState().stop(payload.conversationId, userId);
    }
  };

  const onTypingStart = (payload: unknown): void => {
    if (!isTypingEvent(payload)) return;
    if (payload.userId === deps.viewerId()) return; // jamais soi-même (iOS `:971-975`).
    deps.typing.getState().start(
      payload.conversationId,
      { userId: payload.userId, displayName: payload.displayName ?? payload.username },
      now(),
    );
    armTypingSafetyTimeout(payload.conversationId, payload.userId);
  };

  const onTypingStop = (payload: unknown): void => {
    if (!isTypingEvent(payload)) return;
    if (payload.userId === deps.viewerId()) return;
    disarmTypingSafetyTimeout(payload.conversationId, payload.userId);
    deps.typing.getState().stop(payload.conversationId, payload.userId);
  };

  const onUnreadUpdated = (payload: unknown): void => {
    if (!isConversationUnreadUpdated(payload)) return;
    applyConversationUnreadUpdated(deps.queryClient, deps.conversationStore, payload);
    unknownRows.noteUnread(payload);
  };

  /** `conversation:updated` (revue-correction #5793, défaut 1) — la
   * QUATRIÈME famille du Prisme (résolue SERVEUR) : PRIME sur ce que
   * `onMessageNew` a déduit, voir le doc-comment de `applyConversationUpdated`. */
  const onConversationUpdated = (payload: unknown): void => {
    if (!isConversationUpdated(payload)) return;
    applyConversationUpdated(deps.queryClient, payload);
    unknownRows.note(payload.conversationId);
    /* LE FIL OUVERT RATTRAPE UN `message:new` PERDU (#9291) — cet évènement
       voyage par la room PERSONNELLE ; `message:new`, par celle de la
       conversation. Mes propres envois sont exclus : leur écho voyage par ma
       room personnelle, et l'outbox tient la rangée optimiste. */
    if (typeof payload.lastMessageId === 'string' && payload.updatedBy.id !== deps.viewerId()) {
      catchUpThreadMessage(deps.queryClient, { conversationId: payload.conversationId, messageId: payload.lastMessageId });
    }
  };

  /** `message:translation` (revue-correction #5793, défaut 2) — le pipeline
   * traduit APRÈS la création ; voir le doc-comment de
   * `applyMessageTranslation`. */
  const onMessageTranslation = (payload: unknown): void => {
    if (!isMessageTranslationEvent(payload)) return;
    applyMessageTranslation(deps.queryClient, payload);
  };

  /**
   * `message:attachment-updated` (#7017) — LE PENDANT DE `message:translation`
   * POUR LES PIÈCES JOINTES.
   *
   * `message:translation` rattrape le TEXTE d'un message traduit APRÈS sa
   * création ; celui-ci rattrape la TRANSCRIPTION Whisper, puis les traductions
   * NLLB et les pistes TTS d'une pièce jointe, qui arrivent par le même retard
   * de pipeline (`emitAttachmentUpdated.ts:77`, une émission par enrichissement).
   * L'inventaire des `socket.on` de ce module ne le portait pas — le legacy
   * l'écoute (`legacy-web-final:apps/web/hooks/queries/use-socket-cache-sync.ts:1565`) — si bien
   * qu'un vocal reçu restait MUET, sans transcription et sans drapeau de langue,
   * jusqu'à ce qu'on quitte et rouvre le fil.
   *
   * La règle vit dans `realtime-apply.ts` (D-40) : cette ligne la BRANCHE.
   */
  const onAttachmentUpdated = (payload: unknown): void => {
    if (!isAttachmentUpdated(payload)) return;
    applyMessageAttachmentUpdated(deps.queryClient, payload);
  };

  /** `audio:transcription-ready` (#10742) — la transcription demandée rejoint la bonne pièce sans rechargement. */
  const onTranscriptionReady = (payload: unknown): void => {
    if (!isTranscriptionReady(payload)) return;
    applyTranscriptionReady(deps.queryClient, payload);
  };

  /**
   * `audio:transcription-failed` / `audio:translation-failed` (#18537) — L'AUTRE
   * ISSUE DE LA MÊME DEMANDE.
   *
   * `onTranscriptionReady` ci-dessus porte la RÉUSSITE d'un travail mis en file.
   * La PANNE voyage par ces deux noms, qu'iOS et Android lisent depuis toujours
   * et que ce module ne portait pas : le lecteur attendait le plafond de SILENCE
   * de 90 s (`ON_DEMAND_STALL_MS`) pour une panne que la passerelle avait dite
   * en une seconde, puis rendait la main sans un mot.
   */
  const onTranscriptionFailed = (payload: unknown): void => {
    if (!isMediaProcessingFailed(payload)) return;
    applyTranscriptionFailed(mediaProcessingFailures, payload);
  };

  const onAudioTranslationFailed = (payload: unknown): void => {
    if (!isMediaProcessingFailed(payload)) return;
    applyAudioTranslationFailed(mediaProcessingFailures, payload);
  };

  /**
   * `attachment-status:updated` (#7226, W7) — LA FEUILLE « INFOS DU MESSAGE »
   * SUIT UNE OUVERTURE/UN TÉLÉCHARGEMENT/UNE ÉCOUTE EN DIRECT.
   *
   * Émis par `services/gateway/src/routes/messages-writes.ts:717` après
   * `listened`/`watched`/`viewed`/`downloaded`. La feuille lit
   * `GET /attachments/:id/status-details` via `useQuery`
   * (`attachmentStatusDetailsQueryKey`, `api/attachments.ts`) ; ce module ne
   * FUSIONNE rien dans la ligne (la forme paginée, par participant, ne se
   * met pas à jour champ par champ sans risquer de désynchroniser `Nx` et la
   * barre de progression) — il INVALIDE la query, même idiome que
   * `onUnreadUpdated`/`onFriendshipChanged` plus bas : le prochain rendu de
   * la feuille OUVERTE refetch, une feuille FERMÉE ne refetch rien (React
   * Query n'interroge que les observateurs actifs).
   */
  const onAttachmentStatusUpdated = (payload: unknown): void => {
    if (!isAttachmentStatusEvent(payload)) return;
    void deps.queryClient.invalidateQueries({ queryKey: attachmentStatusDetailsQueryKey(payload.attachmentId) });
  };

  /** `attachment:reaction-added|removed` (#7894) — le résumé ABSOLU d'une pièce ; la règle vit dans `realtime-attachment-reactions.ts`. */
  const onAttachmentReactionChanged = (payload: unknown): void => {
    if (!isAttachmentReactionUpdate(payload)) return;
    applyAttachmentReactionUpdate(deps.queryClient, payload, deps.viewerId());
  };

  /** `attachment:deleted` (#13611) — une pièce retirée par un membre quitte le fil, l'écran des médias et la ligne de liste. Règle : `realtime-attachment-deleted.ts`. */
  const onAttachmentDeleted = (payload: unknown): void => {
    const data = decodeAttachmentDeletedEvent(payload);
    if (data !== null) applyAttachmentDeleted(deps.queryClient, data);
  };

  /** `reaction:added|removed` (#5863) — le compte ABSOLU d'un emoji ; « ma réaction » ne suit que MON geste. Règle : `realtime-message-reactions.ts`. */
  const onMessageReactionChanged = (payload: unknown): void => {
    if (!isMessageReactionUpdate(payload)) return;
    applyMessageReactionUpdate(deps.queryClient, payload, deps.viewerId());
  };

  /** `message:edited` / `message:deleted` (#7926) — la rangée, ses citations et la ligne de liste. Règle : `realtime-message-mutations.ts`. */
  const onMessageEdited = (payload: unknown): void => {
    if (!isMessageEditedEvent(payload)) return;
    applyMessageEdited(deps.queryClient, payload);
  };

  const onMessageDeleted = (payload: unknown): void => {
    if (!isMessageDeletedEvent(payload)) return;
    applyMessageDeleted(deps.queryClient, payload);
  };

  /** `message:pinned` / `message:unpinned` (#7558) — l'épingle posée ailleurs se voit sans rechargement. Règle : `realtime-message-pin.ts`. */
  const onMessagePinned = (payload: unknown): void => {
    if (isMessagePinnedEvent(payload)) applyMessagePinnedEvent(deps.queryClient, payload);
  };

  const onMessageUnpinned = (payload: unknown): void => {
    if (isMessageUnpinnedEvent(payload)) applyMessageUnpinnedEvent(deps.queryClient, payload);
  };

  /** `message:hidden-for-me` (#10587) — masqué pour moi sur un autre appareil : la rangée quitte le fil. Règle : `realtime-message-hidden.ts`. */
  const onMessageHiddenForMe = (payload: unknown): void => {
    if (isMessageHiddenForMeEvent(payload)) applyMessageHiddenForMe(deps.queryClient, payload, deps.viewerId());
  };

  /** L'effectif d'un groupe (#18914) : posé tel que servi, repli ±1 sur une passerelle antérieure. Règle : `realtime-member-count.ts`. */
  const applyMembershipCount = (payload: unknown, change: MembershipChange): void => {
    const counted = memberCountChangeOf(payload, change);
    if (counted !== null) applyMemberCountChange(deps.queryClient, counted);
  };

  const onParticipantJoined = (payload: unknown): void => applyMembershipCount(payload, 'joined');

  /** `conversation:participant-left` / `-banned` qui nomment le lecteur (#11415) : il n'y est plus membre. Règle : `realtime-membership.ts`. */
  const onParticipantDeparture =
    (change: Exclude<MembershipChange, 'joined'>) =>
    (payload: unknown): void => {
      const ended = viewerMembershipEndedOf(payload, deps.viewerId());
      if (ended !== null) applyViewerMembershipEnded(deps.queryClient, ended);
      applyMembershipCount(payload, change);
    };
  const onParticipantLeft = onParticipantDeparture('left');
  const onParticipantBanned = onParticipantDeparture('banned');

  /**
   * `conversation:participant-unbanned` qui nomme le lecteur ET restaure son
   * appartenance (#20227) : il y est de nouveau membre. Règle :
   * `realtime-membership.ts`.
   *
   * La liste se relit EN ENTIER, comme `conversation:restored` : un
   * débannissement n'écrit qu'un `participant.update`, donc
   * `Conversation.updatedAt` ne bouge pas et le delta de liste ne peut PAS
   * porter ce changement.
   */
  const onParticipantUnbanned = (payload: unknown): void => {
    const restored = viewerMembershipRestoredOf(payload, deps.viewerId());
    if (restored !== null) {
      applyViewerMembershipRestored(deps.queryClient, restored);
      relistConversations(deps.queryClient, { exact: true });
    }
    applyMembershipCount(payload, 'unbanned');
  };

  /** `conversation:closed` / `-obsoleted` (#14645) — ligne, détail et messages partent. Règle : `realtime-conversation-gone.ts`. */
  const onConversationGone = (payload: unknown): void => {
    const id = conversationGoneOf(payload);
    if (id === null) return;
    deps.onConversationGone?.(id);
    applyConversationGone(deps.queryClient, id);
  };

  /** `conversation:deleted` (#18914) — supprimée POUR MOI sur un autre appareil : ligne, fiche et fil partent, le fil ouvert se referme. */
  const onConversationDeletedForMe = (payload: unknown): void => {
    const id = viewerConversationOf(payload, deps.viewerId());
    if (id === null) return;
    deps.onConversationGone?.(id);
    applyConversationGone(deps.queryClient, id);
  };

  /** `conversation:restored` (#18914) — restaurée pour moi : la liste se relit EN ENTIER, `updatedAt` n'ayant pas bougé. */
  const onConversationRestoredForMe = (payload: unknown): void => {
    if (viewerConversationOf(payload, deps.viewerId()) === null) return;
    relistConversations(deps.queryClient, { exact: true });
  };

  /** `message:restored-for-me` (#18914) — le fil de chaque conversation nommée se relit. Règle : `realtime-message-hidden.ts`. */
  const onMessageRestoredForMe = (payload: unknown): void => {
    if (isMessageRestoredForMeEvent(payload)) applyMessageRestoredForMe(deps.queryClient, payload, deps.viewerId());
  };

  /** `message:cited-post-withdrawn` (#7969) — la story citée est retirée : la carte passe « Story indisponible ». Règle : `realtime-cited-post.ts`. */
  const onCitedPostWithdrawn = (payload: unknown): void => {
    if (!isCitedPostWithdrawnEvent(payload)) return;
    applyCitedPostWithdrawn(deps.queryClient, payload);
  };

  /**
   * `read-status:updated` (#7223, #7348) — LES COCHES ✓✓ D'UN MESSAGE ENVOYÉ
   * BOUGENT EN DIRECT quand le destinataire reçoit ou lit. La règle (cible le
   * message que `summary.messageId` NOMME ; à défaut de nom — passerelle
   * pré-G-5/#7347 — le dernier message du fil ; tous-ou-rien en groupe
   * conservé) vit dans `realtime-apply.ts` (D-40) : cette ligne la BRANCHE.
   */
  const onReadStatusUpdated = (payload: unknown): void => {
    if (!isReadStatusUpdated(payload)) return;
    applyReadStatusUpdated(deps.queryClient, payload);
  };

  /**
   * `message:consumed` (#7354, V6) — L'ÉVÉNEMENT PAIR DE
   * `consumeViewOnceOptimistic` (`view-once.ts:20-26`), diffusé par la
   * passerelle à TOUTE la room de conversation au PREMIER visionnage d'une
   * vue unique (`messages-view-once.ts:158-167`). La règle vit dans
   * `realtime-apply.ts` (D-40) : cette ligne la BRANCHE.
   */
  const onMessageConsumed = (payload: unknown): void => {
    if (!isMessageConsumedEvent(payload)) return;
    applyMessageConsumed(deps.queryClient, payload, deps.viewerId());
  };

  /** `message:view-once-purged` (#7578, #7644) — le contenu est purgé, la bulle reste « déjà ouverte ». */
  const onMessageViewOncePurged = (payload: unknown): void => {
    if (!isMessageViewOncePurgedEvent(payload)) return;
    applyMessageViewOncePurged(deps.queryClient, payload);
  };


  /**
   * L'ÉCHÉANCE D'UN ÉPHÉMÈRE, DES DEUX CÔTÉS (#7454) — `message:expired` la
   * CONSOMME (le message quitte l'écran sur-le-champ), `message:countdown-
   * started` la POSE. Les deux étaient absents : un message détruit par le
   * serveur restait affiché jusqu'au prochain chargement du fil.
   *
   * Les deux puits vivent dans `realtime-ephemeral.ts` ; ici, seule la
   * reconnaissance de la charge et le branchement — motif de tous les autres
   * gestionnaires de ce fichier.
   */
  const onMessageExpired = (payload: unknown): void => {
    if (!isMessageExpiredEvent(payload)) return;
    applyMessageExpired(deps.queryClient, payload);
  };

  const onMessageCountdownStarted = (payload: unknown): void => {
    if (!isMessageCountdownStartedEvent(payload)) return;
    applyMessageCountdownStarted(payload);
  };

  /**
   * `message:pending-delivered` (#7223) — la charge ne porte AUCUN compteur
   * par message (`{count, conversationIds}`) : ce puits INVALIDE les fils
   * NOMMÉS plutôt que d'inventer des compteurs qu'elle ne transporte pas
   * (doc-comment `MeeshySocketIOManager.ts:826-846` — « invalider les
   * messages des conversations nommées »). La prochaine lecture de
   * `GET …/messages` sert les compteurs réels.
   */
  const onPendingMessagesDelivered = (payload: unknown): void => {
    if (!isPendingMessagesDeliveredEvent(payload)) return;
    for (const conversationId of payload.conversationIds) {
      void deps.queryClient.invalidateQueries({ queryKey: messagesQueryKey(conversationId) });
    }
  };

  /**
   * `message:starred` (#7378) — LE FAVORI D'UN MESSAGE, posé ou retiré sur un
   * AUTRE appareil (ou l'écho de ce geste-ci). PERSONNEL : la passerelle
   * n'émet que vers `user:<id>`. La loi (l'étoile du fil, la ligne de l'écran
   * des favoris) vit dans `starred-messages-cache.ts`, importé STATIQUEMENT :
   * il ne tient aucune requête, comme `feed-realtime.ts` ; cet écouteur ne
   * tient que le branchement (D-98).
   */
  const onMessageStarred = (payload: unknown): void => {
    applyStarredEvent(deps.queryClient, payload);
  };

  /**
   * `notification:*` (#6288) — LA CLOCHE SUIT LA PASSERELLE SANS RELIRE : les
   * règles vivent dans `notifications-realtime.ts`, le câblage de la connexion
   * dans `notifications-live.ts` (le budget de ce fichier est plein).
   */
  const notificationLive = createNotificationLiveHandlers({ queryClient: deps.queryClient, now: deps.now, notificationsApi: deps.notificationsApi });
  /* LE CURSEUR `_seq` DU SYNCENGINE (#18601) — observé AVANT la livraison, donc
     il avance même si le décodage échoue ensuite et même si aucun écran
     n'écoute. `notification:new` est le SEUL événement que la passerelle
     estampille (mesuré : les deux sites d'`emitWithSeq` l'émettent), donc
     l'observer est une observation COMPLÈTE — un curseur global observé
     partiellement fabriquerait des trous là où rien n'est perdu. */
  const syncSeqTracker = createSyncSeqTracker({ onGap: () => resyncAfterSeqGap(deps.queryClient) });
  const seqStampedEvent = SERVER_EVENTS.NOTIFICATION_NEW;
  const onNotificationNew = (payload: unknown): void => {
    syncSeqTracker.observe(payload);
    notificationLive.onNew(payload);
  };

  /**
   * `friend-request:*` (#6321) — LES DEMANDES D'AMITIÉ SUIVENT LA PASSERELLE :
   * une demande reçue, annulée par son auteur, acceptée ou refusée par l'autre
   * partie invalide la famille `['friends']` — le panier des reçues que la
   * pastille de la porte « Amis » compte, les envoyées, les contacts, les
   * bloqués. Une invalidation plutôt qu'une écriture locale : la charge ne
   * porte que des identifiants (`FriendRequestNewEventData`), jamais la ligne
   * à peindre ni le nom de la personne.
   */
  const onFriendshipChanged = (): void => {
    void deps.queryClient.invalidateQueries({ queryKey: FRIENDS_QUERY_PREFIX });
    /* ET LA FICHE DE PROFIL (#7083) — `/u/:handle` porte `relation`, servie
       AVEC le profil (`expand=relation`). Elle change quand quelqu'un d'AUTRE
       pose un geste : sans cette ligne, la fiche resterait sur « Ajouter » pour
       une demande qui vient d'arriver, jusqu'à expiration de sa fenêtre de
       fraîcheur. Miroir d'`onReceive(FriendshipCache.objectWillChange)`
       (`UserProfileSheet.swift:156-158`). */
    void deps.queryClient.invalidateQueries({ queryKey: PUBLIC_PROFILE_QUERY_PREFIX });
  };

  /** `category:*` (#10103) — une catégorie changée sur un autre appareil repeint les sections de la liste. */
  const onCategoriesChanged = (): void => {
    void deps.queryClient.invalidateQueries({ queryKey: CONVERSATION_CATEGORIES_QUERY_KEY });
  };

  /** `user:updated` (#8889, #8890) — la photo et le nom d'un pair repeints dans chaque copie du cache ; la loi vit dans `my-portrait.ts`. */
  const onUserUpdated = (payload: unknown): void => {
    const update = profileRepaintOfUserUpdated(payload);
    if (update !== null) repaintProfile(deps.queryClient, update);
  };

  /**
   * `user:identity-updated` (#23310, #23311) — LE CONTOUR D'UN PAIR, que rien
   * d'autre ne porte sur le fil. La charge ne nomme qu'une VERSION : la
   * relecture par lot et la repeinture vivent dans `people/identity-updated.ts`.
   *
   * Le `.catch` n'est pas décoratif : `void p` DÉTACHE la promesse, et un rejet
   * sans écouteur termine le processus sous Node 22. Côté navigateur il
   * remonterait en `unhandledrejection` pour un canal best-effort.
   */
  const identityRefs = deps.identityRefs ?? webIdentityRefPort;
  const onUserIdentityUpdated = (payload: unknown): void => {
    void applyUserIdentityUpdated(
      { queryClient: deps.queryClient, store: identityRefs.store, resolver: identityRefs.resolver },
      payload,
    ).catch(() => undefined);
  };

  /**
   * `conversation:new` (#6799) — UNE CONVERSATION QUI N'EST PAS ENCORE DANS LE
   * CACHE. `patchConversation` ne touche qu'une page qui porte DÉJÀ la ligne
   * (`conversations.ts:172-188`) : sans ce handler, un premier DM reçu, un
   * ajout à un groupe ou un DM réinitié laissait le `message:new` suivant
   * patcher le VIDE, en silence — l'aperçu n'apparaissait qu'au prochain
   * rechargement complet (`staleTime` 30 s, `refetchOnWindowFocus`), d'où le
   * symptôme « le dernier message ne remonte pas NÉCESSAIREMENT ».
   *
   * INVALIDER plutôt qu'écrire la ligne, pour la même raison que
   * `onFriendshipChanged` ci-dessus : la charge ne porte que des identifiants.
   * `ConversationNewEventData` est MINIMALE par contrat — ni dernier message,
   * ni participants complets — et son doc-comment renvoie à
   * `/conversations/:id`. Une ligne fabriquée depuis cette charge afficherait
   * un direct SANS NOM : le titre d'un DM se déduit de ses participants.
   *
   * La passerelle l'émet à TROIS sites (`core-lifecycle.ts:239` et `:410`,
   * `participants-writes.ts:420`) et le legacy l'écoutait déjà
   * (`presence.service.ts:150`) : ce câblage restaure une PARITÉ, il n'ouvre
   * pas un périmètre.
   *
   * La LISTE seule (`exact`, #18914) : la racine préfixe aussi la fiche et les
   * pages du fil ouvert, qu'une conversation NEUVE ne change pas.
   */
  const onConversationNew = (): void => {
    relistConversations(deps.queryClient, { exact: true });
  };

  const onTokenExpired = (_payload: AuthTokenExpiredEventData): void => (deps.onTokenExpired ?? deps.onClearSession)();
  /* Le MOTIF voyage (#9613) : l'écran de connexion dit pourquoi la session s'est fermée. */
  const onSessionRevoked = (payload: AuthSessionRevokedEventData): void => {
    deps.onClearSession(payload?.reason);
    const deleted = ownDeletedAccount(deletedAccountOfRevocation(payload), deps.account);
    if (deleted !== null) deps.onAccountDeleted?.(deleted);
  };
  let guestAccessEnded = false;
  const onServerError = (payload: unknown): void => {
    const deleted = ownDeletedAccount(deletedAccountOf(payload), deps.account);
    if (deleted !== null) deps.onAccountDeleted?.(deleted);
    const reason = guestAccessEndOfSocketError(payload);
    if (reason === null) return;
    guestAccessEnded = true;
    socket.disconnect();
    deps.onGuestAccessEnded?.(reason);
  };

  /**
   * LE REJEU DE LA COUPURE (revue-correction #5793) — la passerelle émet
   * `authenticated` à CHAQUE (ré)authentification, donc à chaque reconnexion
   * (`AuthHandler.ts:364`, `handleTokenAuthentication` tournant sur toute
   * nouvelle connexion). Tout `message:new` émis PENDANT la coupure est perdu
   * : le socket ne rejoue rien, et `refetchOnReconnect` (`query-client.ts`) ne
   * couvre que le retour de `navigator.onLine` — pas un redémarrage de la
   * passerelle ni une coupure transitoire du socket seul, où le navigateur
   * n'a jamais cessé d'être « en ligne ». iOS resynchronise depuis son dernier
   * point de contrôle (`ConversationSyncEngine+Socket.swift:12-25`) ; ici, le
   * rejeu est une INVALIDATION TanStack — `GET /sync` est un lot séparé.
   *
   * La PREMIÈRE authentification prend la MÊME fenêtre, et donc les MÊMES
   * familles (#18573) : le socket se branche après la première peinture, et ce
   * qui est parti entre la lecture REST et l'entrée dans les rooms était perdu.
   * Elle n'en relisait qu'une — la liste et le fil (#10573) — parce que la
   * liste des familles n'existait nulle part : #6288, #6321 et #7378 ont chacun
   * ajouté la sienne à la branche de RECONNEXION seule, et une liste qu'il faut
   * retaper à chaque branche est une liste qu'une branche finira par ne pas
   * avoir. Elle est déclarée une fois (`CATCH_UP_FAMILIES`), et la seule
   * différence entre les deux branches reste le PRÉDICAT : une requête encore
   * en vol n'est jamais doublée au démarrage à froid
   * (`catchUpFirstAuthentication`), là où une coupure les relit toutes.
   *
   * **ET LA LISTE A ENCORE DIVERGÉ APRÈS CE CORRECTIF** (#20336, cycle 217) :
   * #18641 et #18914 ont posé le fil, le rail, les humeurs et les catégories en
   * ligne SOUS la boucle, donc dans la seule branche de reconnexion — la forme
   * exacte que le paragraphe ci-dessus dénonce, rejouée deux lots après lui.
   * Ces quatre familles sont entrées dans `CATCH_UP_FAMILIES`, qui a été
   * renommée pour qu'une famille non « personnelle » y trouve sa place : c'est
   * le nom, et non l'existence de la liste, qui avait laissé la porte ouverte.
   * Il ne reste AUCUN `invalidateQueries` en ligne dans cette branche hors la
   * racine des conversations — un cliquet de source le garde
   * (`socket-missed-catch-up.test.ts`).
   *
   * SAUF LES SALLES DE PUBLICATION (#7395), rejointes à CHAQUE
   * authentification, la première comprise : un écran ouvert avant que la
   * connexion ait fini de s'établir a demandé sa salle à un socket qui ne
   * pouvait pas encore l'accepter, et une coupure a vidé côté passerelle
   * toutes celles du socket précédent.
   */
  let authenticatedOnce = false;
  const onAuthenticated = (): void => {
    publicationRooms.rejoin();
    unknownRows.authenticated();
    notificationLive.onAuthenticated();
    if (!authenticatedOnce) {
      authenticatedOnce = true;
      catchUpFirstAuthentication(deps.queryClient, CATCH_UP_FAMILIES);
      return;
    }
    /* UNE invalidation couvre les TROIS familles : TanStack compare les clés
       par PRÉFIXE, et `['conversations']` préfixe la liste,
       `['conversations', id]` (la case du fil) et
       `['conversations', id, 'messages']` (la page du fil). Seules les requêtes
       ACTIVES sont re-jouées — un fil fermé se contente d'être marqué périmé. */
    void deps.queryClient.invalidateQueries({ queryKey: CONVERSATIONS_QUERY_KEY });
    /* TOUTES les familles de `CATCH_UP_FAMILIES`, sans prédicat : la coupure
       prouve que ce socket n'a rien vu de l'intervalle. Les raisons, famille
       par famille, et les deux portées `exact`, sont écrites à la déclaration —
       ici il n'y a plus qu'une boucle, pour qu'aucun lot ne puisse en ajouter
       une à cette branche seule (#20336).

       LE FIL DES RÉELS RESTE DEHORS, par décision : `card-caches.ts` le déclare
       `frozen: true` (D-66) — son ordre est gelé, il ne se relit ni au focus ni
       à la reconnexion. */
    for (const { queryKey, exact } of CATCH_UP_FAMILIES) {
      void deps.queryClient.invalidateQueries({ queryKey, exact });
    }
  };

  /** `conversation:encryption-changed` — pour fermer, jamais pour rouvrir le clair (#12949). */
  const onEncryptionChanged = (payload: unknown): void => {
    if (isEncryptionChanged(payload)) applyEncryptionChanged(deps.queryClient, endToEndRegimeLedger, payload);
  };

  const onViewerRoleUpdated = viewerRoleUpdatedListener(deps.queryClient, deps.viewerId); /* #15987 — `realtime-viewer-role.ts` */
  /* `participant:rights-updated` (#20228) — les droits servis recouvrent ceux de la ligne NOMMÉE du détail ; un droit absent n'affirme rien. Règle : `realtime-participant-rights.ts`. */
  const onParticipantRightsUpdated = participantRightsUpdatedListener(deps.queryClient);
  /* Les publications, les stories et leurs commentaires (#18914) — `realtime-social.ts`. */
  const unbindSocial = bindSocialRealtime({ socket, queryClient: deps.queryClient, viewerId: deps.viewerId });
  const coverage = withLiveReceipts(bindLiveCoverage({ socket, queryClient: deps.queryClient, families: CATCH_UP_FAMILIES, now, scheduleTimeout, clearTimeoutFn }), { socket, queryClient: deps.queryClient, viewerId: deps.viewerId });
  socket.on<unknown>(SERVER_EVENTS.AUTHENTICATED, onAuthenticated);
  socket.on<unknown>(SERVER_EVENTS.MESSAGE_NEW, onMessageNew);
  socket.on<unknown>(SERVER_EVENTS.TYPING_START, onTypingStart);
  socket.on<unknown>(SERVER_EVENTS.TYPING_STOP, onTypingStop);
  socket.on<unknown>(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED, onUnreadUpdated);
  socket.on<unknown>(SERVER_EVENTS.CONVERSATION_UPDATED, onConversationUpdated);
  socket.on<unknown>(SERVER_EVENTS.CONVERSATION_ENCRYPTION_CHANGED, onEncryptionChanged);
  socket.on<unknown>(SERVER_EVENTS.PARTICIPANT_ROLE_UPDATED, onViewerRoleUpdated);
  socket.on<unknown>(SERVER_EVENTS.PARTICIPANT_RIGHTS_UPDATED, onParticipantRightsUpdated);
  socket.on<unknown>(SERVER_EVENTS.CONVERSATION_NEW, onConversationNew);
  socket.on<unknown>(SERVER_EVENTS.MESSAGE_TRANSLATION, onMessageTranslation);
  socket.on<unknown>(SERVER_EVENTS.MESSAGE_ATTACHMENT_UPDATED, onAttachmentUpdated);
  socket.on<unknown>(SERVER_EVENTS.TRANSCRIPTION_READY, onTranscriptionReady);
  socket.on<unknown>(SERVER_EVENTS.TRANSCRIPTION_FAILED, onTranscriptionFailed);
  socket.on<unknown>(SERVER_EVENTS.AUDIO_TRANSLATION_FAILED, onAudioTranslationFailed);
  socket.on<unknown>(SERVER_EVENTS.ATTACHMENT_STATUS_UPDATED, onAttachmentStatusUpdated);
  socket.on<unknown>(SERVER_EVENTS.ATTACHMENT_REACTION_ADDED, onAttachmentReactionChanged);
  socket.on<unknown>(SERVER_EVENTS.ATTACHMENT_REACTION_REMOVED, onAttachmentReactionChanged);
  socket.on<unknown>(SERVER_EVENTS.ATTACHMENT_DELETED, onAttachmentDeleted);
  socket.on<unknown>(SERVER_EVENTS.REACTION_ADDED, onMessageReactionChanged);
  socket.on<unknown>(SERVER_EVENTS.REACTION_REMOVED, onMessageReactionChanged);
  socket.on<unknown>(SERVER_EVENTS.MESSAGE_EDITED, onMessageEdited);
  socket.on<unknown>(SERVER_EVENTS.MESSAGE_DELETED, onMessageDeleted);
  socket.on<unknown>(SERVER_EVENTS.MESSAGE_PINNED, onMessagePinned);
  socket.on<unknown>(SERVER_EVENTS.MESSAGE_UNPINNED, onMessageUnpinned);
  socket.on<unknown>(SERVER_EVENTS.MESSAGE_HIDDEN_FOR_ME, onMessageHiddenForMe);
  socket.on<unknown>(SERVER_EVENTS.CONVERSATION_PARTICIPANT_JOINED, onParticipantJoined);
  socket.on<unknown>(SERVER_EVENTS.CONVERSATION_PARTICIPANT_LEFT, onParticipantLeft);
  socket.on<unknown>(SERVER_EVENTS.CONVERSATION_PARTICIPANT_BANNED, onParticipantBanned);
  socket.on<unknown>(SERVER_EVENTS.CONVERSATION_PARTICIPANT_UNBANNED, onParticipantUnbanned);
  socket.on<unknown>(SERVER_EVENTS.CONVERSATION_CLOSED, onConversationGone);
  socket.on<unknown>(SERVER_EVENTS.CONVERSATION_OBSOLETED, onConversationGone);
  socket.on<unknown>(SERVER_EVENTS.CONVERSATION_DELETED, onConversationDeletedForMe);
  socket.on<unknown>(SERVER_EVENTS.CONVERSATION_RESTORED, onConversationRestoredForMe);
  socket.on<unknown>(SERVER_EVENTS.MESSAGE_RESTORED_FOR_ME, onMessageRestoredForMe);
  socket.on<unknown>(SERVER_EVENTS.MESSAGE_CITED_POST_WITHDRAWN, onCitedPostWithdrawn);
  socket.on<unknown>(SERVER_EVENTS.READ_STATUS_UPDATED, onReadStatusUpdated);
  socket.on<unknown>(SERVER_EVENTS.MESSAGE_CONSUMED, onMessageConsumed);
  socket.on<unknown>(SERVER_EVENTS.MESSAGE_VIEW_ONCE_PURGED, onMessageViewOncePurged);
  socket.on<unknown>(SERVER_EVENTS.MESSAGE_EXPIRED, onMessageExpired);
  socket.on<unknown>(SERVER_EVENTS.MESSAGE_COUNTDOWN_STARTED, onMessageCountdownStarted);
  socket.on<unknown>(SERVER_EVENTS.PENDING_MESSAGES_DELIVERED, onPendingMessagesDelivered);
  socket.on<unknown>(SERVER_EVENTS.MESSAGE_STARRED, onMessageStarred);
  socket.on<unknown>(seqStampedEvent, onNotificationNew);
  socket.on<unknown>(SERVER_EVENTS.NOTIFICATION_READ, notificationLive.onRead);
  socket.on<unknown>(SERVER_EVENTS.NOTIFICATION_READ_BULK, notificationLive.onReadBulk);
  socket.on<unknown>(SERVER_EVENTS.NOTIFICATION_DELETED, notificationLive.onDeleted);
  socket.on<unknown>(SERVER_EVENTS.NOTIFICATION_DELETED_BULK, notificationLive.onDeletedBulk);
  socket.on<unknown>(SERVER_EVENTS.NOTIFICATION_COUNTS, notificationLive.onCounts);
  socket.on<unknown>(SERVER_EVENTS.FRIEND_REQUEST_NEW, onFriendshipChanged);
  socket.on<unknown>(SERVER_EVENTS.FRIEND_REQUEST_CANCELLED, onFriendshipChanged);
  socket.on<unknown>(SERVER_EVENTS.FRIEND_REQUEST_ACCEPTED, onFriendshipChanged);
  socket.on<unknown>(SERVER_EVENTS.FRIEND_REQUEST_REJECTED, onFriendshipChanged);
  for (const event of CATEGORY_EVENTS) socket.on<unknown>(event, onCategoriesChanged);
  socket.on<unknown>(SERVER_EVENTS.USER_UPDATED, onUserUpdated);
  socket.on<unknown>(SERVER_EVENTS.USER_IDENTITY_UPDATED, onUserIdentityUpdated);
  socket.on<AuthTokenExpiredEventData>(SERVER_EVENTS.AUTH_TOKEN_EXPIRED, onTokenExpired);
  socket.on<AuthSessionRevokedEventData>(SERVER_EVENTS.AUTH_SESSION_REVOKED, onSessionRevoked);
  socket.on<unknown>(SERVER_EVENTS.ERROR, onServerError);

  /** `online` ⇒ `connect()` IMMÉDIAT si déconnecté (§ 1.1 de la
   * spécification) — `socket.io-client` gère déjà la gigue/le plafond de la
   * reconnexion PÉRIODIQUE ; ce raccourci évite d'attendre le prochain tir
   * d'un backoff qui pouvait culminer à 16 s pendant que le réseau vient de
   * revenir. */
  const onOnline = (): void => {
    coverage.returning();
    if (!socket.connected && !guestAccessEnded) socket.connect();
  };
  windowTarget?.addEventListener('online', onOnline);

  socket.connect();

  return {
    socket,
    returns: coverage,
    emitTyping: (conversationId, isTyping) => {
      const body: TypingActionData = { conversationId };
      socket.emit(isTyping ? CLIENT_EVENTS.TYPING_START : CLIENT_EVENTS.TYPING_STOP, body);
    },
    destroy: () => {
      publicationRooms.detach();
      unbindSocial();
      unknownRows.dispose();
      coverage.dispose();
      for (const handle of typingTimers.values()) clearTimeoutFn(handle);
      typingTimers.clear();
      windowTarget?.removeEventListener('online', onOnline);
      socket.off<unknown>(SERVER_EVENTS.AUTHENTICATED, onAuthenticated);
      socket.off<unknown>(SERVER_EVENTS.MESSAGE_NEW, onMessageNew);
      socket.off<unknown>(SERVER_EVENTS.TYPING_START, onTypingStart);
      socket.off<unknown>(SERVER_EVENTS.TYPING_STOP, onTypingStop);
      socket.off<unknown>(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED, onUnreadUpdated);
      socket.off<unknown>(SERVER_EVENTS.CONVERSATION_UPDATED, onConversationUpdated);
      socket.off<unknown>(SERVER_EVENTS.CONVERSATION_ENCRYPTION_CHANGED, onEncryptionChanged);
      socket.off<unknown>(SERVER_EVENTS.PARTICIPANT_ROLE_UPDATED, onViewerRoleUpdated);
      socket.off<unknown>(SERVER_EVENTS.PARTICIPANT_RIGHTS_UPDATED, onParticipantRightsUpdated);
      socket.off<unknown>(SERVER_EVENTS.CONVERSATION_NEW, onConversationNew);
      socket.off<unknown>(SERVER_EVENTS.MESSAGE_TRANSLATION, onMessageTranslation);
      socket.off<unknown>(SERVER_EVENTS.MESSAGE_ATTACHMENT_UPDATED, onAttachmentUpdated);
      socket.off<unknown>(SERVER_EVENTS.TRANSCRIPTION_READY, onTranscriptionReady);
      socket.off<unknown>(SERVER_EVENTS.TRANSCRIPTION_FAILED, onTranscriptionFailed);
      socket.off<unknown>(SERVER_EVENTS.AUDIO_TRANSLATION_FAILED, onAudioTranslationFailed);
      socket.off<unknown>(SERVER_EVENTS.ATTACHMENT_STATUS_UPDATED, onAttachmentStatusUpdated);
      socket.off<unknown>(SERVER_EVENTS.ATTACHMENT_REACTION_ADDED, onAttachmentReactionChanged);
      socket.off<unknown>(SERVER_EVENTS.ATTACHMENT_REACTION_REMOVED, onAttachmentReactionChanged);
      socket.off<unknown>(SERVER_EVENTS.ATTACHMENT_DELETED, onAttachmentDeleted);
      socket.off<unknown>(SERVER_EVENTS.REACTION_ADDED, onMessageReactionChanged);
      socket.off<unknown>(SERVER_EVENTS.REACTION_REMOVED, onMessageReactionChanged);
      socket.off<unknown>(SERVER_EVENTS.MESSAGE_EDITED, onMessageEdited);
      socket.off<unknown>(SERVER_EVENTS.MESSAGE_DELETED, onMessageDeleted);
      socket.off<unknown>(SERVER_EVENTS.MESSAGE_PINNED, onMessagePinned);
      socket.off<unknown>(SERVER_EVENTS.MESSAGE_UNPINNED, onMessageUnpinned);
      socket.off<unknown>(SERVER_EVENTS.MESSAGE_HIDDEN_FOR_ME, onMessageHiddenForMe);
      socket.off<unknown>(SERVER_EVENTS.CONVERSATION_PARTICIPANT_JOINED, onParticipantJoined);
      socket.off<unknown>(SERVER_EVENTS.CONVERSATION_PARTICIPANT_LEFT, onParticipantLeft);
      socket.off<unknown>(SERVER_EVENTS.CONVERSATION_PARTICIPANT_BANNED, onParticipantBanned);
      socket.off<unknown>(SERVER_EVENTS.CONVERSATION_PARTICIPANT_UNBANNED, onParticipantUnbanned);
      socket.off<unknown>(SERVER_EVENTS.CONVERSATION_CLOSED, onConversationGone);
      socket.off<unknown>(SERVER_EVENTS.CONVERSATION_OBSOLETED, onConversationGone);
      socket.off<unknown>(SERVER_EVENTS.CONVERSATION_DELETED, onConversationDeletedForMe);
      socket.off<unknown>(SERVER_EVENTS.CONVERSATION_RESTORED, onConversationRestoredForMe);
      socket.off<unknown>(SERVER_EVENTS.MESSAGE_RESTORED_FOR_ME, onMessageRestoredForMe);
      socket.off<unknown>(SERVER_EVENTS.MESSAGE_CITED_POST_WITHDRAWN, onCitedPostWithdrawn);
      socket.off<unknown>(SERVER_EVENTS.READ_STATUS_UPDATED, onReadStatusUpdated);
      socket.off<unknown>(SERVER_EVENTS.MESSAGE_CONSUMED, onMessageConsumed);
      socket.off<unknown>(SERVER_EVENTS.MESSAGE_VIEW_ONCE_PURGED, onMessageViewOncePurged);
      socket.off<unknown>(SERVER_EVENTS.MESSAGE_EXPIRED, onMessageExpired);
      socket.off<unknown>(SERVER_EVENTS.MESSAGE_COUNTDOWN_STARTED, onMessageCountdownStarted);
      socket.off<unknown>(SERVER_EVENTS.PENDING_MESSAGES_DELIVERED, onPendingMessagesDelivered);
      socket.off<unknown>(SERVER_EVENTS.MESSAGE_STARRED, onMessageStarred);
      socket.off<unknown>(seqStampedEvent, onNotificationNew);
      socket.off<unknown>(SERVER_EVENTS.NOTIFICATION_READ, notificationLive.onRead);
      socket.off<unknown>(SERVER_EVENTS.NOTIFICATION_READ_BULK, notificationLive.onReadBulk);
      socket.off<unknown>(SERVER_EVENTS.NOTIFICATION_DELETED, notificationLive.onDeleted);
      socket.off<unknown>(SERVER_EVENTS.NOTIFICATION_DELETED_BULK, notificationLive.onDeletedBulk);
      socket.off<unknown>(SERVER_EVENTS.NOTIFICATION_COUNTS, notificationLive.onCounts);
      socket.off<unknown>(SERVER_EVENTS.FRIEND_REQUEST_NEW, onFriendshipChanged);
      socket.off<unknown>(SERVER_EVENTS.FRIEND_REQUEST_CANCELLED, onFriendshipChanged);
      socket.off<unknown>(SERVER_EVENTS.FRIEND_REQUEST_ACCEPTED, onFriendshipChanged);
      socket.off<unknown>(SERVER_EVENTS.FRIEND_REQUEST_REJECTED, onFriendshipChanged);
      for (const event of CATEGORY_EVENTS) socket.off<unknown>(event, onCategoriesChanged);
      socket.off<unknown>(SERVER_EVENTS.USER_UPDATED, onUserUpdated);
      socket.off<unknown>(SERVER_EVENTS.USER_IDENTITY_UPDATED, onUserIdentityUpdated);
      socket.off<AuthTokenExpiredEventData>(SERVER_EVENTS.AUTH_TOKEN_EXPIRED, onTokenExpired);
      socket.off<AuthSessionRevokedEventData>(SERVER_EVENTS.AUTH_SESSION_REVOKED, onSessionRevoked);
      socket.off<unknown>(SERVER_EVENTS.ERROR, onServerError);
      socket.disconnect();
    },
  };
}
