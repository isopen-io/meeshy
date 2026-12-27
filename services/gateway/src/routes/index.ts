/**
 * La table des routes REST du gateway — SOURCE UNIQUE du couple
 * (module, préfixe, identité) pour toute route qui ne demande RIEN de plus
 * qu'un montage Fastify simple (#4278).
 *
 * ## Le défaut structurel que cette table ferme
 *
 * `route-registration.ts` portait, au 2026-08-30 (avant ce lot), 65 actes
 * d'enregistrement écrits à la main sur 447 lignes — la liste des préfixes
 * était donc répartie sur tout le fichier au lieu d'être lisible d'un coup
 * d'œil, et c'est structurellement ce qui a permis les quatre défauts de
 * préfixe que #4277 a corrigés : rien n'obligeait un enregistrement à
 * déclarer son préfixe. `RouteRegistrationEntry.prefix`
 * est ici un champ REQUIS (pas de `?`) : une entrée qui l'omet ne COMPILE
 * PAS. Voir `src/__tests__/unit/routes/route-registration-table.test.ts`
 * pour la preuve — un `@ts-expect-error` qui devient inutilisé, donc rouge
 * au cliquet de types des tests (`tsc-never-loaded-tests-ratchet.test.ts`,
 * depuis #10203), dès que `prefix` (ou `module`, ou `name`) redevient
 * optionnel.
 *
 * ## Une SEULE convention d'adressage — jamais trois
 *
 * Avant ce lot, le fichier écrivait son préfixe de trois façons : un
 * littéral complet en dur (`{ prefix: '/api' }`), `API_PREFIX` seul, ou rien
 * du tout (préfixe vide par OMISSION de l'objet d'options). Les trois
 * adresses que ces formes produisaient restent légitimes — mais sous une
 * SEULE écriture désormais : un champ `prefix: string` TOUJOURS renseigné,
 * TOUJOURS posé de la même façon par la boucle de `registerAllRoutes`
 * (`{ prefix: entry.prefix }`). Un préfixe vide (`''`, l'alias racine de
 * #4277) reste possible — mais jamais IMPLICITE : l'entrée `voice-analysis-
 * legacy-alias` ci-dessous le dit en toutes lettres, en commentaire, à côté
 * de la valeur. Le seul préfixe littéral-en-dur restant (`'/api'`, l'alias
 * non versionné des pièces jointes) ne vit PAS ici : voir § suivant.
 *
 * ## Ce qui N'EST PAS dans cette table, et pourquoi
 *
 * Une liste explicite qui cache ses conventions derrière une boucle
 * générique est moins lisible qu'une liste qui les montre. Huit montages
 * ont besoin de PLUS qu'un `{ module, prefix }` et restent des appels
 * explicites dans `registerAllRoutes` (`route-registration.ts`), chacun avec
 * sa raison en commentaire au site :
 *
 *  - le bloc de TRADUCTION (`translationRoutes`, `translationBlockingRoutes`,
 *    `translationJobsRoutes`) : décore `translationService` /
 *    `messagingService` / `mentionService` sur le contexte encapsulé AVANT
 *    d'enregistrer trois sous-modules qui les lisent ;
 *  - `userDeletionsRoutes` et `registerTusRoutes` : prennent `basePath`, pas
 *    `prefix` — ces deux plugins calculent eux-mêmes leurs chemins absolus
 *    (le second en dérive le `Location` qu'il répond), et leur passer un
 *    `prefix` Fastify ADDITIONNERAIT les deux préfixages ;
 *  - `conversationRoutes` et `postRoutes` : enveloppés dans une fonction
 *    anonyme — pas par accident, mais parce que c'est CETTE forme anonyme
 *    que porte `route-manifest.json` (labels `anonyme~2`, 39 routes, et
 *    `anonyme~10`, 52 routes). Un appel direct au module nommé
 *    changerait le libellé qu'expose #4276 et ferait rougir
 *    `route-manifest-ratchet` sans qu'aucune route n'ait bougé — `postRoutes`
 *    décore en prime `orphanMediaCleanup` avant de s'exécuter ;
 *  - `attachmentRoutes` / `attachmentLegacyFileRoutes` : couple à risque
 *    (#4187, #4324 — le double montage des pièces jointes), sous témoin de
 *    régression DÉDIÉ qui relit `route-registration.ts` verbatim
 *    (`attachments-unversioned-mount.test.ts`) ; les y laisser explicites,
 *    inchangés, évite toute dérive de texte face à ce témoin ;
 *  - `voiceRoutesPlugin` : ses options (`audioTranslateService`) se
 *    calculent à l'enregistrement depuis la disponibilité du client ZMQ —
 *    une donnée de `deps`, pas une constante.
 *
 * ## Les trois collisions d'import DISPARAISSENT (critère 3)
 *
 * Deux paires de modules partagent LE MÊME nom de fonction à la source :
 * `invitationRoutes` (déclaré identiquement dans `routes/admin/invitations.ts`
 * ET `routes/invitations.ts`) et le bloc de traduction ci-dessus
 * (`translationRoutes` dans `routes/translation.ts` ET
 * `routes/translation-non-blocking.ts` — resté hors table, § précédent, mais
 * la même règle d'import s'y applique). Une troisième paire,
 * `messagesRoutes` (`admin/messages.ts`) / `messageRoutes`
 * (`messages.ts`), ne collisionne pas au sens JS (noms déjà distincts) mais
 * collisionnait en LECTURE — un singulier et un pluriel qu'on confond en
 * diagonale, exactement le biais qui a permis les défauts de préfixe de
 * #4277.
 *
 * Avant ce lot, la seule façon de compiler la première paire était un alias
 * `import { invitationRoutes as publicInvitationRoutes } from …` — un nom
 * INVENTÉ au site d'import, dont le choix devenait de facto la seule
 * identité lisible d'un lecteur pressé. Ici, chaque paire s'importe par
 * NAMESPACE (`import * as X from '...'`) : la fonction garde son nom réel
 * (`X.invitationRoutes`), aucun alias n'est à choisir pour compiler, et
 * l'identité qu'un lecteur retient est le champ `name` de la table — pas
 * l'alias que quelqu'un a dû inventer.
 */

import type { FastifyPluginAsync, FastifyPluginCallback } from 'fastify';
import { apiBasePath } from '@meeshy/shared/api/prefix';

import { authRoutes } from './auth';
import { passwordResetRoutes } from './password-reset';
import { twoFactorRoutes } from './two-factor';
import { magicLinkRoutes } from './magic-link';
import { linksRoutes } from './links';
import { syncRoutes } from './sync';
import { trackingLinksRoutes } from './tracking-links';
import { anonymousRoutes } from './anonymous';
import { worldRoutes } from './world';
import { worldParticipantCardRoutes } from './world-participant-card';
import { communityRoutes } from './communities';
import { adminMePermissionsRoutes } from './admin/me-permissions';
import { dashboardRoutes } from './admin/dashboard';
import { userAdminRoutes } from './admin/users';
import { reportRoutes } from './admin/reports';
import { reportCreationRoutes } from './reports';
// Namespace — voir « Les trois collisions d'import DISPARAISSENT » ci-dessus.
import * as AdminInvitations from './admin/invitations';
import { analyticsRoutes } from './admin/analytics';
import { languagesRoutes } from './admin/languages';
import { translationDisplayAdminRoutes, translationDisplayRoutes } from './translation-display';
import { translationQualityAdminRoutes, translationQualityRoutes } from './translation-quality';
import { translationRequestRoutes } from './translation-requests';
import { engagementScaleAdminRoutes } from './admin/engagement-scale';
import * as AdminMessages from './admin/messages';
import { registerContentRoutes } from './admin/content';
import { registerAdminShareLinkRoutes } from './admin/share-links';
import { anonymousUsersAdminRoutes } from './admin/anonymous-users';
import { systemRankingsRoutes } from './admin/system-rankings';
import { broadcastRoutes } from './admin/broadcasts';
import { adminPostRoutes } from './admin/posts';
import { adminPostGestureRoutes } from './admin/post-gestures';
import { adminModerationActRoutes } from './admin/moderation-acts';
import { agentAdminRoutes } from './admin/agent';
import { agentTopicsRoutes } from './admin/agent-topics';
import { gameSeasonsAdminRoutes } from './admin/game-seasons';
import { packsRegistryAdminRoutes } from './admin/packs-registry';
import { routeUsageAdminRoutes } from './admin/route-usage';
import { adminOversightRoutes } from './admin/oversight';
import { adminOpsRoutes } from './admin/ops';
import { adminRateLimitRoutes } from './admin/rate-limits';
import { userRoutes } from './users';
import meRoutes from './me';
import { mePermissionsRoutes } from './me/permissions';
import { meCategoriesRoutes } from './me/categories';
import { meAgentRoutes } from './me/agent';
import { meConsentsRoutes } from './me/consents';
import { meTermsRoutes } from './me/terms';
import { meEngagementRoutes } from './me/engagement';
import { meMeeshRoutes } from './me/meesh';
import { meGameRoutes } from './me/game';
import { userGameShowcaseRoutes } from './users/game-showcase';
import { meOnboardingRoutes } from './me/onboarding';
import { meBirthDateRoutes } from './me/birth-date';
import { meStarredMessagesRoutes } from './me/starred-messages';
import { meContentsSummaryRoutes } from './me/contents-summary';
import { meStickersRoutes } from './me/stickers';
import { stickersRoutes } from './stickers';
import { gifsRoutes } from './gifs';
import { clientIntegrationRoutes } from './integrations';
import { linkPreviewRoutes } from './link-preview';
import { whatsappVerificationRoutes } from './whatsapp-verification';
import { stickerPacksRoutes } from './sticker-packs';
import { stickerCombinationsRoutes } from './sticker-combinations';
import { gloryFramePacksRoutes } from './packs-glory-frame';
import { captureFramePacksRoutes } from './packs-capture-frame';
import { lensPacksRoutes } from './packs-lens';
import { lensPartnerRoutes } from './lens-partners';
import { packPublisherRoutes } from './pack-publishers';
import { packAssetsRoutes } from './pack-assets';
import { avatarRingPacksRoutes, bannerFramePacksRoutes, bannerPacksRoutes, wallpaperPacksRoutes } from './packs-appearance';
import { packsShopRoutes } from './packs-shop';
import { accountDeletionRoutes } from './account-deletion';
import { directoryAvailabilityRoutes } from './directory/availability';
import { directoryPeopleRoutes } from './directory/people';
import { directoryPersonRoutes } from './directory/person';
import { directoryPresenceRoutes } from './directory/presence';
import { directoryBlocksRoutes } from './directory/blocks';
import { directoryFriendRequestsRoutes } from './directory/friend-requests';
import { relationsRoutes } from './relations';
import contactExchangeRoutes from './contact-exchange';
import { directoryContactsRoutes } from './directory/contacts';
import { directorySuggestionsRoutes } from './directory/suggestions';
import { directoryContactNameRoutes } from './directory/contact-name';
import { relationsLevelRoutes } from './relations/level';
import { bringRoutes } from './bring';
import { talkieRoutes } from './talkie';
import { contactsResolveRoutes } from './contacts/resolve';
import { pushTokenRoutes } from './push-tokens';
import conversationPreferencesRoutes from './conversation-preferences';
import communityPreferencesRoutes from './community-preferences';
import conversationEncryptionRoutes from './conversation-encryption';
import signalProtocolRoutes from './signal-protocol';
import e2eeRoutes from './e2ee';
import e2eeSignalRoutes from './e2ee-signals';
import e2eeLiveLocationRoutes from './e2ee-live-location';
import e2eeDeviceTrustRoutes from './e2ee-device-trust';
import affiliateRoutes from './affiliate';
import { userStatsRoutes } from './user-stats';
import { maintenanceRoutes } from './maintenance';
// Namespace — voir « Les trois collisions d'import DISPARAISSENT » ci-dessus.
import * as MessagesModule from './messages';
import messageReadStatusRoutes from './message-read-status';
import { conversationReceiptsRoutes } from './conversations/receipts';
import mentionRoutes from './mentions';
import reactionRoutes from './reactions';
import { notificationRoutes } from './notifications';
import { friendRequestRoutes } from './friends';
// Namespace — voir « Les trois collisions d'import DISPARAISSENT » ci-dessus.
import * as PublicInvitations from './invitations';
import callRoutes from './calls';
import { voiceProfileRoutes } from './voice-profile';
import { voiceAnalysisRoutes, voiceAnalysisLegacyAliasRoutes } from './voice-analysis';
import { appRoutes } from './app';
import { socialEventsRoutes } from './social/events';
import { healthProbeRoutes } from './health';

const API_PREFIX = apiBasePath();

/**
 * Ce qu'une ligne de la table monte : un greffon Fastify, asynchrone ou à rappel. Les deux types viennent de
 * Fastify ; `Parameters<FastifyInstance['register']>` ne lit que la DERNIÈRE surcharge et refuse les autres.
 */
export type RoutePlugin = FastifyPluginAsync | FastifyPluginCallback;

/**
 * Une ligne de la table. Les TROIS champs sont REQUIS — voir § critère 2 en
 * tête de fichier : c'est ce `prefix: string` (pas `prefix?: string`) qui
 * rend structurellement impossible d'oublier un préfixe, plutôt que de
 * compter sur une revue pour le remarquer.
 */
export interface RouteRegistrationEntry {
  /** Identité canonique de la route — CE que `route-manifest.json` et un lecteur doivent retenir, jamais l'alias d'import. */
  readonly name: string;
  /** Toujours une chaîne explicite. Vide (`''`) uniquement quand un commentaire local le justifie. */
  readonly prefix: string;
  readonly module: RoutePlugin;
}

/**
 * 64 entrées (#5547 en a ajouté une, `me-engagement` ; #4359 en a ajouté une,
 * `me-categories` ; #4349 en ajoute une,
 * `conversation-receipts` ; #4348 en ajoute une, `me-consents` ; #4150 en
 * ajoute une, `social-events`), réparties en
 * QUATRE segments plutôt qu'une liste plate — et ce n'est pas une préférence
 * de mise en page.
 *
 * ## Pourquoi quatre tables, et pas une
 *
 * `route-manifest/collect.ts` étiquette toute route captée sous un plugin
 * SANS NOM (`anonyme`) via un compteur GLOBAL, PARTAGÉ entre TOUTES les
 * fonctions anonymes de `registerAllRoutes` — y compris celles imbriquées
 * profondément à l'intérieur de modules que ce fichier ne voit jamais (ex.
 * les routeurs par catégorie de `routes/me/preferences/index.ts`, ou les
 * sous-routes de `routes/posts/index.ts`). Ce compteur incrémente dans
 * l'ORDRE D'EXÉCUTION réel, pas dans l'ordre du texte : déplacer une
 * entrée SIMPLE (donc NOMMÉE — `meRoutes`, par exemple) avant ou après un
 * des montages ANONYMES de `route-registration.ts` (traduction,
 * `conversationRoutes`, `postRoutes`) ne change RIEN à l'étiquette de
 * `meRoutes` elle-même, mais PEUT décaler celle de tout ce qui s'enregistre
 * anonymement À L'INTÉRIEUR de `meRoutes` — et donc rendre
 * `route-manifest-ratchet` rouge sans qu'aucune route n'ait bougé.
 *
 * Mesuré empiriquement pendant ce lot (pas seulement raisonné) : rassembler
 * les 57 entrées en UNE seule boucle placée après les huit montages
 * spéciaux a fait décaler `anonyme~9`/`anonyme~10` (`routes/me/preferences`
 * et `routes/posts`) exactement comme prévu. La seule façon de garder le
 * manifeste identique est de préserver la position RELATIVE de chaque
 * segment face aux montages spéciaux qui l'encadrent dans
 * `route-registration.ts` — d'où la coupe en quatre, nommées par leur
 * POSITION (« avant X ») et non par une famille métier : la coupure est une
 * contrainte de Fastify, pas une catégorie qu'un lecteur devrait chercher à
 * comprendre.
 *
 * `ROUTE_TABLE` reste exportée, concaténation ORDONNÉE des quatre — c'est
 * elle que documentent et testent les invariants globaux (unicité des
 * `name`, ordre `admin-invitations` avant `invitations`, décompte). Seul
 * `route-registration.ts` a besoin des quatre segments séparément.
 */

/** Avant `userDeletionsRoutes` (basePath) et le montage de `conversationRoutes`. */
export const ROUTE_TABLE_BEFORE_USER_DELETIONS: readonly RouteRegistrationEntry[] = [
  // ── Authentification ──────────────────────────────────────────────────
  { name: 'auth', prefix: `${API_PREFIX}/auth`, module: authRoutes },
  { name: 'auth-password-reset', prefix: `${API_PREFIX}/auth`, module: passwordResetRoutes },
  { name: 'auth-two-factor', prefix: `${API_PREFIX}/auth/2fa`, module: twoFactorRoutes },
  { name: 'auth-magic-link', prefix: `${API_PREFIX}/auth`, module: magicLinkRoutes },
] as const;

/** Après `conversationRoutes`, avant le couple `attachmentRoutes` / `attachmentLegacyFileRoutes`. */
export const ROUTE_TABLE_BEFORE_ATTACHMENTS: readonly RouteRegistrationEntry[] = [
  // ── Conversations, liens, communautés ────────────────────────────────
  { name: 'links', prefix: API_PREFIX, module: linksRoutes },
  { name: 'sync', prefix: API_PREFIX, module: syncRoutes },
  { name: 'tracking-links', prefix: API_PREFIX, module: trackingLinksRoutes },
  { name: 'anonymous-participation', prefix: API_PREFIX, module: anonymousRoutes },
  // L'entrée PUBLIQUE de World Wide (#10000) — ce que la landing lit pour
  // faire entrer un visiteur sans compte par le lien `mshy_world`.
  { name: 'world', prefix: API_PREFIX, module: worldRoutes },
  // La fiche de MODÉRATION d'un participant de World Wide (#10102) — réservée
  // aux comptes dont le rôle global est au-delà de USER, chaque lecture tracée.
  { name: 'world-participant-card', prefix: API_PREFIX, module: worldParticipantCardRoutes },
  { name: 'communities', prefix: API_PREFIX, module: communityRoutes },

  // ── Administration ────────────────────────────────────────────────────
  { name: 'admin-me-permissions', prefix: `${API_PREFIX}/admin`, module: adminMePermissionsRoutes },
  { name: 'admin-dashboard', prefix: `${API_PREFIX}/admin`, module: dashboardRoutes },
  { name: 'admin-users', prefix: API_PREFIX, module: userAdminRoutes },
  { name: 'admin-reports', prefix: `${API_PREFIX}/admin/reports`, module: reportRoutes },
  { name: 'reports', prefix: `${API_PREFIX}/reports`, module: reportCreationRoutes },
  { name: 'admin-invitations', prefix: `${API_PREFIX}/admin/invitations`, module: AdminInvitations.invitationRoutes },
  { name: 'admin-analytics', prefix: `${API_PREFIX}/admin/analytics`, module: analyticsRoutes },
  { name: 'admin-languages', prefix: `${API_PREFIX}/admin/languages`, module: languagesRoutes },
  { name: 'admin-messages', prefix: `${API_PREFIX}/admin/messages`, module: AdminMessages.messagesRoutes },
  { name: 'admin-content', prefix: `${API_PREFIX}/admin`, module: registerContentRoutes },
  // Même préfixe et même ressource que `admin-content` (qui monte `GET
  // /admin/share-links` et `POST /admin/share-links/:id/reveal` via
  // `admin/content-share-links.ts`) : la FERMETURE d'un lien par
  // l'administration (#3734) est montée juste après, pour que l'adjacence des
  // deux entrées dise ce que l'arborescence des fichiers ne dit pas encore.
  { name: 'admin-share-links', prefix: `${API_PREFIX}/admin`, module: registerAdminShareLinkRoutes },
  { name: 'admin-anonymous-users', prefix: `${API_PREFIX}/admin`, module: anonymousUsersAdminRoutes },
  { name: 'admin-rankings', prefix: `${API_PREFIX}/admin`, module: systemRankingsRoutes },
  { name: 'admin-broadcasts', prefix: `${API_PREFIX}/admin/broadcasts`, module: broadcastRoutes },
  { name: 'admin-ops', prefix: `${API_PREFIX}/admin/ops`, module: adminOpsRoutes },
  { name: 'admin-rate-limits', prefix: `${API_PREFIX}/admin/rate-limits`, module: adminRateLimitRoutes },
  { name: 'admin-posts', prefix: `${API_PREFIX}/admin`, module: adminPostRoutes },
  // Les gestes de publication depuis la liste (#10392) : hors ligne, remise en ligne, audience.
  { name: 'admin-post-gestures', prefix: `${API_PREFIX}/admin`, module: adminPostGestureRoutes },
  // Un signalement se traite en un geste (#10394) : l'action sur le contenu et la clôture partent ensemble.
  { name: 'admin-moderation-acts', prefix: `${API_PREFIX}/admin`, module: adminModerationActRoutes },
  { name: 'admin-agent', prefix: `${API_PREFIX}/admin/agent`, module: agentAdminRoutes },
  { name: 'admin-agent-topics', prefix: `${API_PREFIX}/admin/agent`, module: agentTopicsRoutes },
  { name: 'admin-game-seasons', prefix: `${API_PREFIX}/admin/game`, module: gameSeasonsAdminRoutes },
  // Le registre des packs, surchargé sans déploiement (#11275) : `canManageGame`, journal avant d'agir.
  { name: 'admin-packs-registry', prefix: `${API_PREFIX}/admin/packs`, module: packsRegistryAdminRoutes },
  { name: 'admin-route-usage', prefix: `${API_PREFIX}/admin`, module: routeUsageAdminRoutes },
  // La « vue de dieu » (#8876) : journal d'audit, liens de suivi, fiche de
  // communauté et supervision, sous le MÊME préfixe que `admin-content` /
  // `admin-rankings`. Une seule entrée : le module enregistre ses quatre
  // fichiers lui-même, pour que la table dise « une surface », pas quatre.
  { name: 'admin-oversight', prefix: `${API_PREFIX}/admin`, module: adminOversightRoutes },
  // Le barème d'engagement (#8906) — ADMIN/BIGBOSS, lecture et réglage.
  { name: 'admin-translation-display', prefix: `${API_PREFIX}/admin`, module: translationDisplayAdminRoutes },
  { name: 'admin-translation-quality', prefix: `${API_PREFIX}/admin`, module: translationQualityAdminRoutes },
  { name: 'admin-engagement-scale', prefix: `${API_PREFIX}/admin`, module: engagementScaleAdminRoutes },

  // ── Utilisateur, annuaire ────────────────────────────────────────────
  { name: 'users', prefix: API_PREFIX, module: userRoutes },
  { name: 'me-preferences', prefix: `${API_PREFIX}/me`, module: meRoutes },
  { name: 'me-permissions', prefix: `${API_PREFIX}/me`, module: mePermissionsRoutes },
  // Cinq routes déplacées de `/me/preferences/categories` (#4359, suivi de
  // #4182) — même patron que `me-permissions` juste au-dessus : montage
  // AUTONOME au même préfixe, l'ancienne adresse restant servie comme alias
  // déprécié depuis `routes/me/preferences/categories.ts`.
  { name: 'me-categories', prefix: `${API_PREFIX}/me`, module: meCategoriesRoutes },
  // Deux routes NEUVES, sans alias : `/voice/profile/consent` reste montée
  // (elle n'est pas retirée par ce lot, voir doc-comment de
  // `routes/me/consents.ts`) — même patron de montage AUTONOME que
  // `me-permissions`/`me-categories` juste au-dessus (#4348).
  { name: 'me-consents', prefix: `${API_PREFIX}/me`, module: meConsentsRoutes },
  { name: 'me-agent', prefix: `${API_PREFIX}/me`, module: meAgentRoutes },
  // Re-consentement CGU (#3635) — même patron de montage AUTONOME que
  // `me-consents` juste au-dessus.
  { name: 'me-terms', prefix: `${API_PREFIX}/me`, module: meTermsRoutes },
  // Écran « Progression » (#5547) — lecture seule de EngagementCounter /
  // EngagementMilestone / User.{currentStreakDays, longestStreakDays,
  // engagementScore}. Montage AUTONOME, même patron que `me-consents` juste
  // au-dessus.
  { name: 'me-engagement', prefix: `${API_PREFIX}/me`, module: meEngagementRoutes },
  { name: 'me-meesh', prefix: `${API_PREFIX}/me`, module: meMeeshRoutes },
  // Les écritures du jeu (#9375, #9376, #9378) — changer une mission, ouvrir le
  // coffre, acheter un gel, rallumer la Flamme, mémoriser les clés de guide.
  // Montage AUTONOME, même patron que `me-meesh` juste au-dessus.
  { name: 'me-game', prefix: `${API_PREFIX}/me`, module: meGameRoutes },
  // La vitrine de trophées d'UN AUTRE membre (#9387) — `GET /users/:userId/game/showcase`,
  // selon SON réglage (amis par défaut), sous le préfixe `users` (le contrat l'y met).
  // Montage AUTONOME, authentification propre (la loi de présence a besoin du RÔLE
  // du lecteur) ; aucune route des `users` existants n'est touchée.
  { name: 'users-game-showcase', prefix: `${API_PREFIX}/users`, module: userGameShowcaseRoutes },
  // L'onboarding post-inscription (#7729) — état du parcours et étapes vues.
  // Montage AUTONOME, même patron que `me-engagement` juste au-dessus.
  { name: 'me-onboarding', prefix: `${API_PREFIX}/me`, module: meOnboardingRoutes },
  { name: 'me-birth-date', prefix: `${API_PREFIX}/me`, module: meBirthDateRoutes },
  // Le favori de message (#7377) — l'étoile PERSONNELLE d'un lecteur, sa
  // liste et sa pose/son retrait. Montage AUTONOME, même patron que
  // `me-engagement` juste au-dessus.
  { name: 'me-starred-messages', prefix: `${API_PREFIX}/me`, module: meStarredMessagesRoutes },
  // « Mes contenus » (#19398) — les trois comptes de la fiche de SOI, en un appel.
  { name: 'me-contents-summary', prefix: `${API_PREFIX}/users`, module: meContentsSummaryRoutes },
  // « Mes stickers » (#7938) — la bibliothèque de stickers créés depuis une
  // image ou un collage. Montage AUTONOME, même patron que
  // `me-starred-messages` juste au-dessus.
  { name: 'me-stickers', prefix: `${API_PREFIX}/me`, module: meStickersRoutes },
  // La bibliothèque de stickers PAR RÉFÉRENCE (#23143) — « cette source, l'ai-je
  // déjà ? », le téléversement unique et l'identifiant opaque qu'un message cite.
  // `me-stickers` juste au-dessus reste la route des clients d'avant la référence.
  { name: 'stickers', prefix: `${API_PREFIX}/stickers`, module: stickersRoutes },
  // La recherche de GIF (#22996) — relais KLIPY, la clé reste sur le serveur.
  // DÉPRÉCIÉ par décision du porteur (#22989) : le client cherche chez KLIPY avec
  // la clé que `integrations` lui distribue. Se retire à usage nul (#23011).
  { name: 'gifs', prefix: `${API_PREFIX}/gifs`, module: gifsRoutes },
  // Original ou traduction : les paires traduites par défaut, et les demandes qui durent (#26312).
  { name: 'translation-display', prefix: API_PREFIX, module: translationDisplayRoutes },
  { name: 'translation-requests', prefix: API_PREFIX, module: translationRequestRoutes },
  { name: 'translation-quality', prefix: API_PREFIX, module: translationQualityRoutes },
  // La configuration des services tiers que le CLIENT emploie lui-même (#22989) :
  // la passerelle DISTRIBUE une clé par plateforme, elle ne relaie rien.
  { name: 'client-integrations', prefix: API_PREFIX, module: clientIntegrationRoutes },
  // L'aperçu Open Graph d'un site externe (#25968), lu par la passerelle à la place
  // du lecteur : `GET /link-preview?url=`, comptes inscrits seulement.
  { name: 'link-preview', prefix: API_PREFIX, module: linkPreviewRoutes },
  // Vérifier son numéro en écrivant au numéro WhatsApp de Meeshy (#24088) : le
  // défi sous `/auth/phone`, et le webhook de Meta sous `/webhooks/whatsapp`.
  // Montage AUTONOME : le webhook remplace le parseur JSON pour garder le corps
  // brut que la signature couvre, et l'encapsulation borne ce remplacement ici.
  { name: 'whatsapp-verification', prefix: API_PREFIX, module: whatsappVerificationRoutes },
  // Les packs de stickers (#9141) — boutique, installation, proposition par
  // des tiers et modération. Montage AUTONOME, même patron que `me-stickers`.
  { name: 'sticker-packs', prefix: `${API_PREFIX}/sticker-packs`, module: stickerPacksRoutes },
  // La table des combinaisons des packs publiés (#22861) — ce que lit un client
  // pour afficher la fusion de deux moitiés d'un pack de créateur. Préfixe
  // distinct de `/sticker-packs/` pour ne jamais croiser un segment `:slug`.
  { name: 'sticker-combinations', prefix: `${API_PREFIX}/sticker-combinations`, module: stickerCombinationsRoutes },
  // Les packs de cadres de gloire (#10148, LP0) — le MÊME moteur que les
  // stickers, sur la spec `glory-frame` : un montage PAR DOMAINE, jamais un
  // `:domain`. Registre VIDE jusqu'au L3 (boutique `[]`, installation 404).
  { name: 'packs-glory-frame', prefix: `${API_PREFIX}/packs/glory-frame`, module: gloryFramePacksRoutes },
  // Les packs de cadres de CAPTURE (#10169, LC) — les douze ambiances de l'appel
  // et du viseur, intégrées, installées d'office et retirables, sur le MÊME
  // moteur. Installer ne télécharge rien (#10187) ; aucune proposition de tiers.
  { name: 'packs-capture-frame', prefix: `${API_PREFIX}/packs/capture-frame`, module: captureFramePacksRoutes },
  // La boutique UNIFIÉE (#10632) — trois domaines de plus sur le MÊME moteur
  // (fonds de conversation, contours d'avatar, bannières de profil), chacun
  // avec son achat en Meeshes, et la vitrine qui les agrège. Un montage par
  // domaine, jamais un `:domain`.
  { name: 'packs-wallpaper', prefix: `${API_PREFIX}/packs/wallpaper`, module: wallpaperPacksRoutes },
  { name: 'packs-avatar-ring', prefix: `${API_PREFIX}/packs/avatar-ring`, module: avatarRingPacksRoutes },
  { name: 'packs-banner', prefix: `${API_PREFIX}/packs/banner`, module: bannerPacksRoutes },
  { name: 'packs-banner-frame', prefix: `${API_PREFIX}/packs/banner-frame`, module: bannerFramePacksRoutes },
  // Les lens des partenaires (#11271, MeeshyLens v1) : proposer, modérer, installer, sur le MÊME moteur.
  { name: 'packs-lens', prefix: `${API_PREFIX}/packs/lens`, module: lensPacksRoutes },
  // L'identité des partenaires, le crédit « Lens par X » et l'usage k-anonyme (#11327). Préfixe
  // DISTINCT de `/packs/lens` : ses chemins statiques (`credits`, `partners`) y masqueraient des slugs.
  { name: 'lens-partners', prefix: `${API_PREFIX}/lens`, module: lensPartnerRoutes },
  // Les éditeurs de packs (#16274) : l'éditeur d'un compte, sa fiche en boutique, et leur liste avec propriétaire pour l'admin.
  { name: 'pack-publishers', prefix: `${API_PREFIX}/publishers`, module: packPublisherRoutes },
  { name: 'packs-shop', prefix: `${API_PREFIX}/packs/shop`, module: packsShopRoutes },
  // Le magasin adressé par contenu des packs officiels (#10157, L5) — PUBLIC,
  // immuable, liste blanche calculée au démarrage par `PackIndex`, aucune
  // lecture de base, seau de débit propre. Préfixe distinct de `/packs/` pour
  // ne jamais croiser un segment `:slug`.
  { name: 'pack-assets', prefix: `${API_PREFIX}/pack-assets`, module: packAssetsRoutes },
  { name: 'account-deletion', prefix: `${API_PREFIX}/account/deletion`, module: accountDeletionRoutes },
  { name: 'directory-availability', prefix: `${API_PREFIX}/directory`, module: directoryAvailabilityRoutes },
  { name: 'directory-people', prefix: `${API_PREFIX}/directory`, module: directoryPeopleRoutes },
  { name: 'directory-person', prefix: `${API_PREFIX}/directory`, module: directoryPersonRoutes },
  { name: 'directory-presence', prefix: `${API_PREFIX}/directory`, module: directoryPresenceRoutes },
  { name: 'directory-blocks', prefix: `${API_PREFIX}/directory`, module: directoryBlocksRoutes },
  { name: 'directory-friend-requests', prefix: `${API_PREFIX}/directory`, module: directoryFriendRequestsRoutes },
  { name: 'relations', prefix: `${API_PREFIX}/relations`, module: relationsRoutes },
  { name: 'directory-contacts', prefix: `${API_PREFIX}/directory`, module: directoryContactsRoutes },
  // Les suggestions d'amis du jour (#21314) : de 1 à 10 personnes, avec ce qui les relie au lecteur.
  { name: 'directory-suggestions', prefix: `${API_PREFIX}/directory`, module: directorySuggestionsRoutes },
  { name: 'directory-contact-name', prefix: `${API_PREFIX}/directory`, module: directoryContactNameRoutes },
  // Le niveau EFFECTIF du lien avec une personne (#13998) — lecture seule, niveauEffectif pour seule loi.
  { name: 'relations-level', prefix: `${API_PREFIX}/relations`, module: relationsLevelRoutes },
  // Le Bring (#13936, D-3) : faire sonner un Ami, un Proche ou un Sang pour l'urgence extrême.
  { name: 'bring', prefix: `${API_PREFIX}/bring`, module: bringRoutes },
  // Le talkie réveillé (#17142) : la voix gardée, lisible sans socket, et le jeton PushToTalk.
  { name: 'talkie', prefix: API_PREFIX, module: talkieRoutes },
  // Le partage sans contact (#19205) : jeton bref NFC/QR, derrière CONTACT_EXCHANGE_ENABLED.
  { name: 'contact-exchange', prefix: API_PREFIX, module: contactExchangeRoutes },
  // La carte de visite partagée (#8101) — vCard → profils publics. Montage
  // AUTONOME ; même seau de débit que l'annuaire inversé (`profile-lookups`).
  { name: 'contacts-resolve', prefix: `${API_PREFIX}/contacts`, module: contactsResolveRoutes },

  // ── Préférences, préférences dérivées, sécurité applicative ──────────
  { name: 'push-tokens', prefix: API_PREFIX, module: pushTokenRoutes },
  { name: 'conversation-preferences', prefix: API_PREFIX, module: conversationPreferencesRoutes },
  { name: 'community-preferences', prefix: API_PREFIX, module: communityPreferencesRoutes },
  { name: 'conversation-encryption', prefix: API_PREFIX, module: conversationEncryptionRoutes },
  { name: 'signal-protocol', prefix: API_PREFIX, module: signalProtocolRoutes },
  // L'annuaire E2EE par appareil et le relais d'enveloppes libsignal (#3706).
  { name: 'e2ee', prefix: API_PREFIX, module: e2eeRoutes },
  { name: 'e2ee-signals', prefix: API_PREFIX, module: e2eeSignalRoutes },
  // Les points de position en direct chiffrés par Sender Keys, jamais rangés (#24660).
  { name: 'e2ee-live-location', prefix: API_PREFIX, module: e2eeLiveLocationRoutes },
  { name: 'e2ee-device-trust', prefix: API_PREFIX, module: e2eeDeviceTrustRoutes },
  { name: 'affiliate', prefix: API_PREFIX, module: affiliateRoutes },
  { name: 'user-stats', prefix: API_PREFIX, module: userStatsRoutes },
  { name: 'maintenance', prefix: API_PREFIX, module: maintenanceRoutes },

  // ── Messages ──────────────────────────────────────────────────────────
  { name: 'messages', prefix: API_PREFIX, module: MessagesModule.default },
  { name: 'message-read-status', prefix: API_PREFIX, module: messageReadStatusRoutes },
  // La COLLECTION unique d'accusés (#4349, suivi de #4179) : deux adresses,
  // `POST` et `GET /conversations/:conversationId/receipts`. Montage AUTONOME
  // au même préfixe que `message-read-status` juste au-dessus, dont les quatre
  // portes historiques sont devenues des adaptateurs de ce module — même patron
  // que `me-categories` face à `me-preferences` (#4359).
  { name: 'conversation-receipts', prefix: API_PREFIX, module: conversationReceiptsRoutes },
  { name: 'mentions', prefix: API_PREFIX, module: mentionRoutes },
] as const;

/** Après `registerTusRoutes` (basePath), avant `voiceRoutesPlugin`. */
export const ROUTE_TABLE_BEFORE_VOICE_PLUGIN: readonly RouteRegistrationEntry[] = [
  { name: 'reactions', prefix: API_PREFIX, module: reactionRoutes },
  { name: 'notifications', prefix: API_PREFIX, module: notificationRoutes },
  { name: 'friend-requests', prefix: API_PREFIX, module: friendRequestRoutes },
  { name: 'invitations', prefix: API_PREFIX, module: PublicInvitations.invitationRoutes },
  // ── Appels, voix ──────────────────────────────────────────────────────
  { name: 'calls', prefix: API_PREFIX, module: callRoutes },
  { name: 'voice-profile', prefix: `${API_PREFIX}/voice/profile`, module: voiceProfileRoutes },
  { name: 'voice-analysis', prefix: API_PREFIX, module: voiceAnalysisRoutes },
  {
    name: 'voice-analysis-legacy-alias',
    // Vide et EXPLICITE : c'est l'alias RACINE déprécié de #4277 critère 1
    // (cinq routes vivaient hors `/api/v1` par défaut d'adressage ; l'alias
    // les sert désormais sciemment, avec ses propres en-têtes de
    // dépréciation posés PAR LE MODULE — voir `voiceAnalysisLegacyAliasRoutes`
    // dans `routes/voice-analysis.ts`). Avant ce lot, cette route ne recevait
    // AUCUN objet d'options ; `prefix: ''` est la même adresse, dite au lieu
    // d'être sous-entendue.
    //
    // ── La conséquence de PÉRIMÈTRE, assumée (#4367 critère 1) ────────────
    //
    // Ce qui précède motive l'ADRESSE. Il ne dit rien de ce que cette adresse
    // NE REÇOIT PAS, et c'est la moitié qui manquait : les trois en-têtes
    // `Deprecation` / `Sunset` / `Link` s'adressent à un CLIENT — aucune règle
    // de proxy, de WAF ou de journalisation ne les lit. Une telle règle s'ancre
    // sur un PRÉFIXE DE CHEMIN. Ces cinq adresses (`GET|POST
    // /attachments/:attachmentId/analysis`, `POST /attachments/batch/analysis`,
    // `GET|POST /voice/analysis`) sont donc hors de TOUTE règle ancrée sur
    // `/api`, et le rester jusqu'au retrait du 2027-02-25 INCLUS : un alias
    // déprécié est servi jusqu'à son `sunset`, la dépréciation ne le retire
    // pas du périmètre, elle annonce sa fin.
    //
    // L'alias N'EST PAS déplacé sous `/api` pour autant — ce serait retirer
    // aux appelants, avant l'échéance, l'adresse qu'on vient de leur promettre
    // de servir jusque-là.
    //
    // Mesuré au 2026-08-30, et c'est ce qui rend la conséquence tolérable
    // AUJOURD'HUI : aucune règle vivante n'est ainsi ancrée sur le chemin
    // d'accès de production. Prod et staging routent par HÔTE
    // (`Host(gate.meeshy.me)` / `Host(gate.staging.meeshy.me)` →
    // `gateway:3000`, TOUS chemins, `infrastructure/docker/compose/
    // docker-compose.{prod,staging}.yml`) : il n'y a pas de porte `/api` à
    // franchir, ce qui explique le `200` observé sur staging. Les `handle
    // /api/*` du `Caddyfile` et les `location /api/` des quatre confs nginx qui
    // relaient vers la passerelle (`default.conf`, `dev.conf`,
    // `production.conf`, `ssl-optimized.conf`) décrivent une topologie
    // mono-hôte que ce dépôt ne déploie pas : Caddy n'est référencé par aucun
    // compose, trois de ces confs sont sur la liste de suppression de
    // `scripts/cleanup-production.sh` et la quatrième n'est référencée nulle
    // part ; seul `static-files.conf` est monté, et il ne relaie rien vers la
    // passerelle. Le seul ancrage `/api` VIVANT du dépôt est le routeur
    // LAN de développement `gateway-ip` (`docker-compose.local.yml`,
    // `Host(192.168.1.171) && PathPrefix('/api')`) : sous lui, ces cinq
    // adresses tombent chez `frontend-ip` — l'illustration exacte de la
    // conséquence décrite ici.
    //
    // La conséquence porte donc sur ce qui viendrait APRÈS. Elle a porté,
    // un temps, sur une règle INTERNE : `ROUTES_SURVEILLEES`
    // (`services/route-usage.service.ts`, #4275) ancrait sa garde sur le
    // préfixe, si bien que le compteur comptait ces cinq adresses dans sa
    // table brute sans jamais les MATÉRIALISER dans la portée `watched`
    // que sert la route S5 — le mécanisme censé gouverner leur retrait
    // était aveugle à ce qu'il devait retirer. SOLDÉ par #4470 : la garde
    // exige désormais une déclaration motivée plutôt qu'une forme de
    // chemin, et les neuf alias du dépôt hors `/api/v1` y sont déclarés. Toute règle ancrée sur `/api` — quota, WAF,
    // journal d'API, catalogue — doit donc nommer ces cinq chemins
    // explicitement jusqu'au `sunset`. Le témoin
    // `__tests__/route-manifest/unprefixed-mounts.ts` tient cette décision et
    // rougit si un module rejoint la racine sans la sienne.
    prefix: '',
    module: voiceAnalysisLegacyAliasRoutes,
  },
] as const;

/** Après `postRoutes`, jusqu'à la fin de `registerAllRoutes`. */
export const ROUTE_TABLE_AFTER_POSTS: readonly RouteRegistrationEntry[] = [
  // ── Télémétrie sociale ────────────────────────────────────────────────
  // `POST /social/events` (#4150) — le point d'ingestion UNIQUE de la
  // télémétrie de lecture, vers lequel les six adresses historiques
  // (`/posts/:id/view`, `/impression`, `/impressions/batch`,
  // `/engagement/batch`, `/downloads`, `/anonymous-view`) délèguent en alias.
  //
  // Ce SEGMENT, et pas un autre : les trois premiers sont suivis d'un montage
  // ANONYME (`conversationRoutes`, `postRoutes`, le bloc de traduction), dont
  // `route-manifest/collect.ts` étiquette le contenu par un compteur GLOBAL
  // incrémenté dans l'ORDRE D'EXÉCUTION. Une entrée insérée AVANT l'un d'eux
  // décale les libellés `anonyme~N` de tout ce qui s'enregistre anonymement à
  // l'intérieur, et fait rougir `route-manifest-ratchet` sans qu'aucune route
  // n'ait bougé. Le quatrième segment est la QUEUE : rien d'anonyme ne le suit.
  { name: 'social-events', prefix: API_PREFIX, module: socialEventsRoutes },

  // ── Amorçage applicatif, diagnostics ─────────────────────────────────
  { name: 'app-bootstrap', prefix: API_PREFIX, module: appRoutes },
  { name: 'health-probes', prefix: `${API_PREFIX}/health`, module: healthProbeRoutes },
] as const;

/**
 * Concaténation ORDONNÉE des quatre segments — voir le commentaire au-dessus
 * de `ROUTE_TABLE_BEFORE_USER_DELETIONS` pour pourquoi ils sont séparés dans
 * `route-registration.ts`. C'est CETTE constante que les témoins et la
 * documentation consultent : l'ordre relatif de ses 64 entrées entre elles
 * est identique à celui dans lequel `registerAllRoutes` les enregistre
 * réellement (les quatre segments, mis bout à bout, plus les huit montages
 * spéciaux qui les séparent et qui n'y figurent pas).
 */
export const ROUTE_TABLE: readonly RouteRegistrationEntry[] = [
  ...ROUTE_TABLE_BEFORE_USER_DELETIONS,
  ...ROUTE_TABLE_BEFORE_ATTACHMENTS,
  ...ROUTE_TABLE_BEFORE_VOICE_PLUGIN,
  ...ROUTE_TABLE_AFTER_POSTS,
] as const;
