import { lazy, useSyncExternalStore, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import { sessionStore } from '@/lib/api/session';
import { currentAdminLanguage, loadAdminInterfaceCatalog } from '@/lib/i18n-admin-catalog';
import { loadInterfaceCatalog, suspendForInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { loadInviteCatalog } from '@/lib/i18n-invite-catalog';
import type { GameScreen } from '@/lib/i18n-game-catalog';
import { loadOnboardingCatalog } from '@/lib/i18n-onboarding-catalog';
import { createRouter, type FrameProps } from '@/lib/router';
import { isWide, splitPaneOf, subscribeWide } from '@/lib/view/split-query';

/**
 * LA TABLE DES ROUTES — le seul endroit du depot qui connait les adresses.
 *
 * Elle est ecrite a la main plutot que generee par fichiers : le decoupage par
 * route est ce qui borne la premiere peinture, et ecrit ici chaque `import()`
 * est un arbitrage VISIBLE. Genere, il se subit.
 */
/* LE DÉTAIL D'UNE PUBLICATION (#6278) — UN seul `import()` pour ses DEUX
   adresses, pour qu'elles ne puissent jamais diverger d'écran. */
const publicationScreen = () => import('@/routes/post');
/* LE LECTEUR DE RÉELS (#7298) — UN seul `import()` pour ses DEUX adresses, la
   liste (`/reels`) et le réel NOMMÉ (`/reel/:postId`), pour qu'elles ne
   puissent jamais diverger d'écran. Même discipline que la publication
   ci-dessus. */
const reelsScreen = () => import('@/routes/reels');

/* L'ADMINISTRATION DE LA v2 — UN seul `import()` pour ses DEUX adresses
   (`/adm` et, le temps du pont, `/admin`), pour qu'elles ne puissent jamais
   diverger d'écran. Voir le commentaire de `adm` plus bas (#6795).

   CHACUN charge AUSSI le catalogue d'interface d'ADMINISTRATION (#6871,
   #6834), en PARALLÈLE de son chunk d'écran — même discipline que
   `screenPrerequisite` plus bas pour le catalogue commun, mais scopée aux
   seules routes d'administration : c'est ce qui sort ces clés de la somme
   que TOUT lecteur téléchargerait sinon (`i18n-admin-catalog.ts`).

   La langue chargée est celle de l'ADMINISTRATION (`currentAdminLanguage`,
   fr · en · es · pt — les autres interfaces la lisent en anglais, D-162), pas
   celle de l'interface ; et `loadAdminInterfaceCatalog` charge avec elle le
   catalogue commun de cette langue, que le cadre lit aussi. */
const adminScreen = () =>
  Promise.all([import('@/routes/admin'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminUsersScreen = () =>
  Promise.all([import('@/routes/admin-users'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminUserScreen = () =>
  Promise.all([import('@/routes/admin-user'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
/* LA LECTURE SOUVERAINE DES CONVERSATIONS (#6862) — mêmes DEUX adresses, même
   `import()` unique, pour la même raison que les comptes.

   Et le MÊME chargement du catalogue d'administration que ses voisins : ces
   deux écrans appellent `translateAdmin`, et un catalogue lu avant d'être
   chargé LÈVE (`i18n-admin-catalog.ts`). Les laisser en `import()` nu — ce
   qu'ils étaient avant que #6871 ne sorte les clés `admin.*` — produirait un
   écran qui plante à l'ouverture, un défaut qu'aucun gate ne voit : ni `tsc`
   (les deux formes typent pareil), ni les témoins (aucun ne monte la route). */
const adminConversationsScreen = () =>
  Promise.all([import('@/routes/admin-conversations'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminConversationScreen = () =>
  Promise.all([import('@/routes/admin-conversation'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
/* LE PILOTAGE DE L'AGENT (#6733) — mêmes DEUX adresses, même `import()`
   unique, et le MÊME chargement du catalogue d'administration que ses voisins.
   `admin-catalog-loading.test.ts` garde désormais cette discipline pour toute
   route `/adm…` : un `import()` nu s'y voit nommé, là où il ne cassait
   jusqu'ici qu'à l'exécution, chez le seul lecteur qui ouvre l'écran. */
const adminAnonymousScreen = () =>
  Promise.all([import('@/routes/admin-anonymous'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminAnonymousOneScreen = () =>
  Promise.all([import('@/routes/admin-anonymous-one'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminAgentScreen = () =>
  Promise.all([import('@/routes/admin-agent'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);

/* LES ÉCRANS DE LA VUE DE DIEU (#8876) — chaque route neuve charge AUSSI le
   catalogue d'administration (`admin-catalog-loading.test.ts`). */
const adminInvitationsScreen = () =>
  Promise.all([import('@/routes/admin-invitations'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminInvitationScreen = () =>
  Promise.all([import('@/routes/admin-invitation'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminCommunitiesScreen = () =>
  Promise.all([import('@/routes/admin-communities'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminCommunityScreen = () =>
  Promise.all([import('@/routes/admin-community'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
/* Les écrans de gestion des liens et « Mes amis » (compte ouvert, service worker déjà posé) chargent le CHARGEUR de
   leur catalogue avec eux : ses sept langues quittent la première peinture (#21663). */
const withLinkFamiliesCatalog = <Screen,>(screen: Promise<Screen>) =>
  Promise.all([
    screen,
    import('@/lib/i18n-link-families-catalog').then((m) => m.loadLinkFamiliesCatalog(currentInterfaceLanguage())),
  ]).then(([loaded]) => loaded);
const withMyFriendsCatalog = <Screen,>(screen: Promise<Screen>) =>
  Promise.all([
    screen,
    import('@/lib/i18n-my-friends-catalog').then((m) => m.loadMyFriendsCatalog(currentInterfaceLanguage())),
  ]).then(([loaded]) => loaded);
const adminShareLinksScreen = () =>
  Promise.all([import('@/routes/admin-share-links'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminShareLinkScreen = () =>
  Promise.all([import('@/routes/admin-share-link'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminPostsScreen = () =>
  Promise.all([import('@/routes/admin-posts'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminPostScreen = () =>
  Promise.all([import('@/routes/admin-post'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminReportsScreen = () =>
  Promise.all([import('@/routes/admin-reports'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminReportScreen = () =>
  Promise.all([import('@/routes/admin-report'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminAuditScreen = () =>
  Promise.all([import('@/routes/admin-audit'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminAnalyticsScreen = () =>
  Promise.all([import('@/routes/admin-analytics'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminRankingScreen = () =>
  Promise.all([import('@/routes/admin-ranking'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminTrackingLinksScreen = () =>
  Promise.all([import('@/routes/admin-tracking-links'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminTrackingLinkScreen = () =>
  Promise.all([import('@/routes/admin-tracking-link'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminBroadcastsScreen = () =>
  Promise.all([import('@/routes/admin-broadcasts'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminBroadcastScreen = () =>
  Promise.all([import('@/routes/admin-broadcast'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminMonitoringScreen = () =>
  Promise.all([import('@/routes/admin-monitoring'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminLanguagesScreen = () =>
  Promise.all([import('@/routes/admin-languages'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminSettingsScreen = () =>
  Promise.all([import('@/routes/admin-settings'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminOperationsScreen = () =>
  Promise.all([import('@/routes/admin-operations'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
const adminEngagementScaleScreen = () =>
  Promise.all([import('@/routes/admin-engagement-scale'), loadAdminInterfaceCatalog(currentAdminLanguage())]).then(([screen]) => screen);
/* L'ACCUEIL POST-INSCRIPTION (#7729) — son chunk ET son catalogue
   (`onboarding.*`), en parallèle, comme l'administration : un compte ne voit
   ce parcours qu'une fois, aucun autre lecteur n'en paie les octets, et
   `translateOnboarding` lève sur un catalogue non chargé. */
/* LE CHARGEUR DES CATALOGUES DU JEU (#9928, première peinture) — sa table de
   28 `import()` entrait dans le module d'entrée pour des routes que la
   première peinture ne sert jamais : il se charge avec elles. */
const loadGameScreenCatalog = (language: InterfaceLanguage, screen: GameScreen): Promise<void> =>
  import('@/lib/i18n-game-catalog').then((catalogs) => catalogs.loadGameScreenCatalog(language, screen));

const onboardingScreen = () =>
  Promise.all([import('@/routes/onboarding'), loadOnboardingCatalog(currentInterfaceLanguage())]).then(([screen]) => screen);

/* LE JEU (#9379) — Progression, le carnet des règles et le carnet de
   progression attendent leur chunk ET le catalogue `game.*` en parallèle :
   `translateGame` lève sur un catalogue non chargé, et aucun autre écran n'en
   paie les octets. */
const progressionScreen = () =>
  Promise.all([import('@/routes/progression'), loadGameScreenCatalog(currentInterfaceLanguage(), 'progression')]).then(([screen]) => screen);
const progressionLigueScreen = () =>
  Promise.all([import('@/routes/progression-ligue'), loadGameScreenCatalog(currentInterfaceLanguage(), 'progression')]).then(([screen]) => screen);
const progressionSaisonScreen = () =>
  Promise.all([import('@/routes/progression-saison'), loadGameScreenCatalog(currentInterfaceLanguage(), 'progression')]).then(([screen]) => screen);
const progressionVitrineScreen = () =>
  Promise.all([import('@/routes/progression-vitrine'), loadGameScreenCatalog(currentInterfaceLanguage(), 'progression')]).then(([screen]) => screen);
const progressionAtlasScreen = () =>
  Promise.all([import('@/routes/progression-atlas'), loadGameScreenCatalog(currentInterfaceLanguage(), 'progression')]).then(([screen]) => screen);
const progressionPrestigeScreen = () =>
  Promise.all([import('@/routes/progression-prestige'), loadGameScreenCatalog(currentInterfaceLanguage(), 'progression')]).then(([screen]) => screen);
/* LA FICHE D'UN CONCEPT ET LE TABLEAU DE BORD (#9563) — un seul écran de fiche
   pour les quinze concepts : le gabarit est le même, seule la clé change. */
const progressionConceptScreen = () =>
  Promise.all([import('@/routes/progression-concept'), loadGameScreenCatalog(currentInterfaceLanguage(), 'progression')]).then(([screen]) => screen);
const progressionReglagesScreen = () =>
  Promise.all([import('@/routes/progression-reglages'), loadGameScreenCatalog(currentInterfaceLanguage(), 'progression')]).then(([screen]) => screen);
const progressionBadgesScreen = () =>
  Promise.all([import('@/routes/progression-badges'), loadGameScreenCatalog(currentInterfaceLanguage(), 'progression')]).then(([screen]) => screen);
/* Défis et Succès lisent le catalogue du jeu depuis que chaque élément y dit ses précisions (#9563). */
const progressionDefisScreen = () =>
  Promise.all([import('@/routes/progression-defis'), loadGameScreenCatalog(currentInterfaceLanguage(), 'progression')]).then(([screen]) => screen);
const progressionSuccesScreen = () =>
  Promise.all([import('@/routes/progression-succes'), loadGameScreenCatalog(currentInterfaceLanguage(), 'progression')]).then(([screen]) => screen);
const progressionRulesScreen = () =>
  Promise.all([import('@/routes/progression-rules'), loadGameScreenCatalog(currentInterfaceLanguage(), 'rules')]).then(([screen]) => screen);
const progressionCarnetScreen = () =>
  Promise.all([import('@/routes/progression-carnet'), loadGameScreenCatalog(currentInterfaceLanguage(), 'progression')]).then(([screen]) => screen);

/* LES INVITATIONS (#7796, #7797) — la page d'accueil d'un lien et la page de
   son créateur attendent leur chunk ET le catalogue `invite.*`/`linkDetail.*`
   en parallèle, comme l'administration et l'accueil : `translateInvite` lève
   sur un catalogue non chargé, et aucun autre écran n'en paie les octets. */
const chatJoinScreen = () =>
  Promise.all([import('@/routes/chat-join'), loadInviteCatalog(currentInterfaceLanguage())]).then(([screen]) => screen);
/* L'ENTRÉE SANS COMPTE DANS WORLD WIDE (#10003) — ses libellés `world.*`
   vivent dans le même catalogue que la jonction par lien, dont elle rejoue la
   porte et les refus. */
const worldEntryScreen = () =>
  Promise.all([import('@/routes/world-entry'), loadInviteCatalog(currentInterfaceLanguage())]).then(([screen]) => screen);
/* LA FICHE D'UN LIEN DE PARTAGE monte son formulaire d'édition, dont les
   libellés `links.create.*` vivent dans le catalogue des familles de liens
   (#10322). */
const shareLinkScreen = () =>
  withLinkFamiliesCatalog(Promise.all([import('@/routes/share-link'), loadInviteCatalog(currentInterfaceLanguage())]).then(([screen]) => screen));
const shareLinkArrivalsScreen = () =>
  Promise.all([import('@/routes/share-link-arrivals'), loadInviteCatalog(currentInterfaceLanguage())]).then(([screen]) => screen);

/* LA CLOCHE (#8727) — son chunk ET le catalogue de ce qu'une notification dit
   (pied de contexte, palier nommé, gestes), en parallèle : la bannière in-app
   le charge aussi avec son propre chunk, et `translateNotificationRow` lève
   sur un catalogue non chargé. */
/* LE MOT DE PASSE OUBLIÉ ET SA RÉINITIALISATION (#10823) — leur chunk ET le
   catalogue `recovery.*`, en parallèle : le catalogue d'interface est à son
   plafond, et `translateRecovery` lève sur un catalogue non chargé. */
const withAccountRecoveryCatalog = <Screen,>(screen: Promise<Screen>) =>
  Promise.all([
    screen,
    import('@/lib/i18n-account-recovery-catalog').then((m) => m.loadAccountRecoveryCatalog(currentInterfaceLanguage())),
  ]).then(([loaded]) => loaded);

/* LE DÉTAIL D'UNE COMMUNAUTÉ (#6378) — son chunk ET le catalogue
   `community.membership.*`, en parallèle : le catalogue d'interface est à son
   plafond, et `translateMembership` lève sur un catalogue non chargé. */
const communityScreen = () =>
  Promise.all([
    import('@/routes/community'),
    import('@/lib/i18n-community-membership-catalog').then((m) => m.loadCommunityMembershipCatalog(currentInterfaceLanguage())),
  ]).then(([screen]) => screen);

/* LES MEMBRES D'UNE COMMUNAUTÉ (#6375) — même catalogue que le détail
   (`community.members.*` vit avec `community.membership.*`). */
const communityMembersScreen = () =>
  Promise.all([
    import('@/routes/community-members'),
    import('@/lib/i18n-community-membership-catalog').then((m) => m.loadCommunityMembershipCatalog(currentInterfaceLanguage())),
  ]).then(([screen]) => screen);

/* INVITER DANS UNE COMMUNAUTÉ (#18318 N5) — poussé depuis le détail, comme
   la route iOS ; même catalogue que le détail (`community.invite.*`). */
const communityInviteScreen = () =>
  Promise.all([
    import('@/routes/community-invite-screen'),
    import('@/lib/i18n-community-membership-catalog').then((m) => m.loadCommunityMembershipCatalog(currentInterfaceLanguage())),
  ]).then(([screen]) => screen);

/* LES RÉGLAGES D'UNE COMMUNAUTÉ (#6377) — leur propre catalogue
   (`community.settings.*`), chargé avec cet écran seulement. */
const communitySettingsScreen = () =>
  Promise.all([
    import('@/routes/community-settings'),
    import('@/lib/i18n-community-settings-catalog').then((m) => m.loadCommunitySettingsCatalog(currentInterfaceLanguage())),
  ]).then(([screen]) => screen);

/* LA CRÉATION D'UNE COMMUNAUTÉ (#6376) — « Ajouter des membres » parle avec
   le catalogue de l'invitation (`community.create.members.*`, `community.invite.*`). */
const communityNewScreen = () =>
  Promise.all([
    import('@/routes/community-new'),
    import('@/lib/i18n-community-membership-catalog').then((m) => m.loadCommunityMembershipCatalog(currentInterfaceLanguage())),
  ]).then(([screen]) => screen);

/* LA CONFIRMATION D'UN LIEN DE CONNEXION (« Se connecter en tant que @x ? », 8da83d255f) — le lien magique et la
   vérification d'adresse la montrent : leur chunk ET le catalogue `signInLink.confirm.*`, en parallèle — le
   catalogue d'interface est à son plafond, et `translateSignInLink` lève sur un catalogue non chargé. */
const withSignInLinkCatalog = <Screen,>(screen: Promise<Screen>) =>
  Promise.all([
    screen,
    import('@/lib/i18n-sign-in-link-catalog').then((m) => m.loadSignInLinkCatalog(currentInterfaceLanguage())),
  ]).then(([loaded]) => loaded);

/* LE LIEN « CE N'ÉTAIT PAS MOI » — la page et son catalogue `revokeSessions.*` en parallèle ; `translateRevokeSessions`
   lève sur un catalogue non chargé. */
const withRevokeSessionsCatalog = <Screen,>(screen: Promise<Screen>) =>
  Promise.all([
    screen,
    import('@/lib/i18n-revoke-sessions-catalog').then((m) => m.loadRevokeSessionsCatalog(currentInterfaceLanguage())),
  ]).then(([loaded]) => loaded);

const notificationsScreen = () =>
  Promise.all([
    import('@/routes/notifications'),
    import('@/lib/i18n-notification-row-catalog').then((m) => m.loadNotificationRowCatalog(currentInterfaceLanguage())),
  ]).then(([screen]) => screen);

export const ROUTES = {
  /* LA LANDING (#10002) — `/` est la page d'accueil de meeshy.me pour TOUS,
     prérendue par langue (`scripts/prerender-landing.tsx`) ; nginx sert le
     document statique, et cet écran ne rend `/` que lorsque c'est la coquille
     qui la reçoit (service worker, développement). Dans la coque, `/` ouvre la
     liste : c'est l'adresse que ses liens, ses pushs et son démarrage visaient. */
  home: { pattern: '/', screen: () => (__SHELL__ ? import('@/routes/home-shell') : import('@/routes/home')) },
  /* LA LISTE DES CONVERSATIONS déménage sur `/chats` (#10002, décision porteur
     du 2026-10-10) ; les adresses de fil (`/c/…`) ne changent pas. */
  /* Le menu d'une ligne et les puces (#10593) parlent leur catalogue, chargé
     AVEC l'écran — le cadre du grand écran passe par ce même chargeur. */
  list: {
    pattern: '/chats',
    screen: () =>
      Promise.all([
        import('@/routes/conversations'),
        import('@/lib/i18n-row-menu-catalog').then((m) => m.loadRowMenuCatalog(currentInterfaceLanguage())),
      ]).then(([screen]) => screen),
  },
  thread: { pattern: '/c/$conversation', screen: () => import('@/routes/thread') },
  /* NOUVELLE CONVERSATION (#5652) — nomenclature legacy reprise (D-5) :
     `legacy-web-final:apps/web/app/conversations/new` porte déjà ce chemin. */
  conversationsNew: { pattern: '/conversations/new', screen: () => import('@/routes/conversation-new') },
  login: { pattern: '/login', screen: () => import('@/routes/login') },
  signup: { pattern: '/signup', screen: () => import('@/routes/signup') },
  /* LE LIEN DE PARRAINAGE (#6584) — l'adresse que le legacy sert
     (`apps/web/app/signup/affiliate/[token]`, D-5) et que les invitations déjà
     partagées visent. Elle REDIRIGE vers `/signup?ref=<token>` : le lien
     n'apporte qu'une donnée, et une donnée se transporte dans l'adresse plutôt
     que dans un second écran d'inscription à faire diverger. */
  signupAffiliate: { pattern: '/signup/affiliate/$token', screen: () => import('@/routes/signup-affiliate') },
  /* LA JONCTION PAR LIEN (#5561, bascule #6702) — l'adresse que TOUS les liens
     de partage émis visent : la passerelle (`sharing.ts:243`), iOS
     (`ShareLinkModels.swift`), Android et la v2 (`links.ts § shareLinkUrl`).
     Le legacy la servait (`apps/web/app/chat/[id]`, D-5) et ne la sert plus.
     PUBLIQUE : `session-guard.ts` ne la range dans aucun ensemble. */
  chatJoin: { pattern: '/chat/$link', screen: chatJoinScreen },
  /* ENTRER DANS WORLD WIDE SANS COMPTE (#10003, planche « Onboarding ») — nom,
     langue, puis le fil, par la clé que sert `GET /world`. La landing y mène
     avec le nom et la langue (`landing/world-entry.ts`). L'invité y RESTE
     (#10100) : son fil s'y ouvre en focus, sans liste ni navigation, et s'y
     rouvre au rafraîchissement. PUBLIQUE, comme `chatJoin` : l'écran renvoie
     lui-même un compte vers la jonction par lien, puis son application. */
  world: { pattern: '/world', screen: worldEntryScreen },
  /* Le tableau de bord des streaks & badges (#5547) — sous `/me/`, l'espace
     du profil (inventaire de parité : `/me` est V4.0.0), privé (garde de
     session), découpé comme les autres : aucun octet avant le premier pixel. */
  progression: { pattern: '/me/progression', screen: progressionScreen },
  /* Les trois PAGES DÉDIÉES du hub (#5843). Chacune a sa route parce qu'elle a
     son propre retour, son propre titre et son propre compte — un panneau qui
     se déplie dans le hub n'aurait ni l'un ni les autres, et le bouton système
     « retour » refermerait l'écran entier au lieu du panneau. */
  /* « PROGRESSION » EN SOUS-MENUS (#9563) — la première page ne porte que des
     cartes de concept ; chaque concept a sa FICHE (`$concept` est une clé de
     `progressionConcepts`, `packages/shared`). Le TABLEAU DE BORD n'existe plus
     (amendement n° 4) : son adresse sert Progression, qui la REMPLACE par
     `/me/progression` (`redirectOf`, `lib/game/progression-nav.ts` — la carte
     de navigation des trois niveaux). PRIVÉES (`session-guard.ts`). */
  progressionConcept: { pattern: '/me/progression/concept/$concept', screen: progressionConceptScreen },
  progressionTableau: { pattern: '/me/progression/tableau-de-bord', screen: progressionScreen },
  progressionBadges: { pattern: '/me/progression/badges', screen: progressionBadgesScreen },
  /* LA LIGUE (#9384, #9385) — la ligue publique, la ligue entre amis et la
     mission en duo. PRIVÉE : `session-guard.ts`. */
  progressionLigue: { pattern: '/me/progression/ligue', screen: progressionLigueScreen },
  /* UNE SEMAINE DE LIGUE NOMMÉE (#9947) — le lien canonique d'une semaine, son lundi
     (`leagueWeekLinkPath`, `packages/shared`) : celui que porte la carte d'un événement
     in-app `COMPETITION`. PRIVÉE. */
  progressionLigueSemaine: { pattern: '/me/progression/ligue/$semaine', screen: progressionLigueScreen },
  /* LA SAISON (#9386) — huit semaines, quarante étapes gratuites, la rangée Sceau. PRIVÉE. */
  progressionSaison: { pattern: '/me/progression/saison', screen: progressionSaisonScreen },
  /* UNE SAISON NOMMÉE (#9947) — passée, en cours ou future (`seasonLinkPath`) : celle
     que porte la carte d'un événement in-app `NEW_SEASON`. PRIVÉE. */
  progressionSaisonNumero: { pattern: '/me/progression/saison/$saison', screen: progressionSaisonScreen },
  /* LA VITRINE, L'ATLAS ET LE PRESTIGE (#9387, #9388, #9389) — PRIVÉES. */
  progressionVitrine: { pattern: '/me/progression/vitrine', screen: progressionVitrineScreen },
  progressionAtlas: { pattern: '/me/progression/atlas', screen: progressionAtlasScreen },
  progressionPrestige: { pattern: '/me/progression/prestige', screen: progressionPrestigeScreen },
  /* LES RÉGLAGES DU JEU (#9481) — célébrations, « Jeu masqué », qui voit quoi, ligue publique. PRIVÉE. */
  progressionReglages: { pattern: '/me/progression/reglages', screen: progressionReglagesScreen },
  progressionDefis: { pattern: '/me/progression/defis', screen: progressionDefisScreen },
  progressionSucces: { pattern: '/me/progression/succes', screen: progressionSuccesScreen },
  /* LE CARNET DES RÈGLES (#9379) — « Comment ça marche », depuis Progression :
     les huit règles du jeu et les sept cartes de l'intégration, en entier. Une
     page qui n'explique que ; aucune lecture réseau. */
  progressionRegles: { pattern: '/me/progression/regles', screen: progressionRulesScreen },
  /* LE CARNET DE PROGRESSION (#9382) — les photos des grands moments, gardées
     sur l'appareil, et les moments laissés en attente sept jours. */
  progressionCarnet: { pattern: '/me/progression/carnet', screen: progressionCarnetScreen },
  /* LES PUBLICATIONS ENREGISTRÉES (#7286) — miroir `Route.bookmarks`
     (`Router.swift`), atteinte depuis Réglages › Outils comme sur iOS.

     Sous `/me`, l'espace du profil, pour la même raison que `/me/progression`
     ci-dessus : c'est un corpus qui n'existe QUE pour le lecteur connecté
     (`scope=bookmarks` rend 401 sans session), d'où `bookmarks` dans
     `PRIVATE_ROUTES` (`session-guard.ts`).

     Adresse NEUVE : le legacy ne sert aucun écran de favoris, il n'y a donc
     pas de nomenclature à reprendre (D-5). L'ORDRE est sans danger — le motif
     est littéral et aucune adresse paramétrée à deux segments n'existe sous
     `/me`. */
  bookmarks: { pattern: '/me/bookmarks', screen: () => import('@/routes/bookmarks') },
  /* « MES SONS » (#9848) — la bibliothèque de sons de l'auteur et le retrait
     d'un son, atteinte depuis Réglages › Outils. Sous `/me` pour la raison des
     enregistrées : `GET sounds.mine` rend 401 sans session, d'où `soundsMine`
     dans `PRIVATE_ROUTES`. Adresse NEUVE — le legacy n'avait pas cet écran. */
  soundsMine: { pattern: '/me/sounds', screen: () => import('@/routes/sounds-mine') },
  /* LES MESSAGES FAVORIS (#7286) — miroir `Route.starredMessages`
     (`Router.swift`), atteinte depuis Réglages › Outils, en PREMIÈRE rangée,
     comme sur iOS. Sous `/me` pour la raison des enregistrées : un corpus qui
     n'existe que pour le lecteur connecté, d'où `starredMessages` dans
     `PRIVATE_ROUTES`. Adresse NEUVE — le legacy ne sert aucun écran de
     favoris de messages (D-5) ; elle reprend le nom de la route du contrat
     (`me.starredMessages`). */
  starredMessages: { pattern: '/me/starred-messages', screen: () => import('@/routes/starred-messages') },
  /* LES STORIES (#6080) — le rail de la liste ouvre ces DEUX adresses, et
     c'est ce qui en fait des contrôles plutôt que des promesses. Jusqu'ici
     chaque tuile du rail pointait vers un FIL sous un anneau de story, faute
     de route ; le doc-comment de l'écran l'avouait en toutes lettres.

     `?author=` filtre le plateau sur un auteur — la même adresse sert « tout
     voir » et « voir les siennes », parce que c'est le même écran avec un
     filtre, jamais deux écrans à faire diverger. */
  stories: { pattern: '/stories', screen: () => import('@/routes/stories') },
  /* **« MES STORIES »** (#6149) — le listing que la pastille « moi » du rail
     ouvre désormais, TOUJOURS, dès que j'ai publié au moins une story (active
     ou dans sa fenêtre d'archive) : miroir `MyStoriesView.swift`,
     `ConversationListView.swift:1394-1397` (« Tap sur MON avatar du rail ⇒
     TOUJOURS le listing »). Une ADRESSE, pas une feuille (D-83 § « une
     ADRESSE, pas un mode ») : le retour matériel Android et le partage
     d'adresse le demandent, comme `/status/new`. */
  storiesMine: { pattern: '/stories/mine', screen: () => import('@/routes/stories-mine') },
  /* LE COMPOSER UNIQUE (#7497) — `/stories/new` et `/posts/new` montent le
     MÊME studio ; le format d'entrée est celui que la capsule
     `[Publier … | ▾]` publie si l'auteur ne touche pas au chevron. */
  storyCompose: { pattern: '/stories/new', screen: () => import('@/routes/publication-compose').then((m) => ({ default: m.StoryComposeRoute })) },
  /* MON HUMEUR (#6150) — la SECONDE porte de ma cellule du rail. Adresse
     PROPRE, pas un mode de `/stories/new` : une humeur n'est pas une story
     (`Post.type = 'STATUS'`, corpus distinct côté passerelle,
     `?scope=statuses`), elle n'a ni scène ni durée, et le bouton système
     « retour » doit refermer la composition d'humeur seule. */
  statusCompose: {
    pattern: '/status/new',
    screen: () =>
      Promise.all([
        import('@/routes/status-compose'),
        import('@/lib/i18n-mood-compose-catalog').then((m) => m.loadMoodComposeCatalog(currentInterfaceLanguage())),
      ]).then(([screen]) => screen),
  },
  /* PUBLIER DANS LE FIL (#7449, composer unique depuis #7497) — la porte de
     création de l'en-tête du Flux : `/posts/new` ouvre le studio au format
     post, `/posts/new?type=reel` au format réel. PLURIEL, comme
     `/conversations/new`, et SANS collision avec le détail, qui est au
     SINGULIER (`/post/$post`). */
  postCompose: { pattern: '/posts/new', screen: () => import('@/routes/publication-compose').then((m) => ({ default: m.PostComposeRoute })) },
  /* MODIFIER UNE PUBLICATION (#9317) — le studio rouvert sur un post, un réel
     ou une story de l'auteur : on y modifie, ajoute et supprime des scènes. */
  postEdit: { pattern: '/posts/$post/edit', screen: () => import('@/routes/publication-edit') },
  /* LE LECTEUR PLEIN ÉCRAN (#5817) — nomenclature legacy `/story/:postId`
     (D-5, `parity.md:411`). Une story NOMMÉE ouvre directement CETTE
     adresse (intention `targetingStory`, `StoryViewerRequestOrigin.swift`) ;
     le rail et la liste des stories nomment une PERSONNE et calculent
     eux-mêmes l'id d'entrée (`entryStoryId`, `lib/view/story-tray.ts`) avant
     de le poser ici — une seule adresse, deux intentions. */
  story: { pattern: '/story/$post', screen: () => import('@/routes/story') },
  /* L'ACCUEIL À DEUX PORTES (#5816) — soldé une fois par appareil
     (`welcomeStore`), miroir `WelcomeView.swift`. */
  welcome: { pattern: '/welcome', screen: () => import('@/routes/welcome') },
  /* L'ACCUEIL POST-INSCRIPTION (#7729) — les cinq cartes jouées une fois après
     l'inscription, proposées depuis `/` (`lib/onboarding/landing.ts`). PRIVÉE. */
  onboarding: { pattern: '/onboarding', screen: onboardingScreen },
  /* L'INVITATION REÇUE PAR SMS (#7297) — `/download` est l'adresse que l'app
     PUBLIÉE envoie à quelqu'un qui ne connaît pas encore Meeshy
     (`DiscoverViewModel.swift:285`, `PhonebookViewModel.swift:282`). Elle vit
     dans un binaire déjà distribué : elle ne se corrige que d'ici, et jusqu'à
     ce lot elle rendait « adresse inconnue » — le premier contact avec le
     produit était une page d'erreur.

     PUBLIQUE : `session-guard.ts` ne la range dans aucun ensemble, et c'est
     tout le sujet — celui qui l'ouvre n'a pas de compte. */
  download: { pattern: '/download', screen: () => import('@/routes/download') },
  /* LE LIEN MAGIQUE (#5816) — même adresse pour la SAISIE (`?token=` absent)
     et la VALIDATION du lien reçu par e-mail (`MagicLinkService.ts:548-549`
     vise exactement `/auth/magic-link?token=`) : `magic-link.tsx` distingue
     les deux au montage. `magicLinkValidate` est l'adresse du DIGEST
     (`jobs/notification-digest.ts:50`, `?token=&returnUrl=`) — même écran de
     validation, adresse SÉPARÉE. */
  magicLink: { pattern: '/auth/magic-link', screen: () => withSignInLinkCatalog(import('@/routes/magic-link')) },
  magicLinkValidate: { pattern: '/auth/magic-link/validate', screen: () => withSignInLinkCatalog(import('@/routes/magic-link-validate')) },
  /* MOT DE PASSE OUBLIÉ, flux E-MAIL (#5816) — le flux TÉLÉPHONE reste hors
     tranche (issue compagnon). */
  forgotPassword: { pattern: '/forgot-password', screen: () => withAccountRecoveryCatalog(import('@/routes/forgot-password')) },
  /* ON FINIT D'ENTRER DANS MEESHY (T-verify/T-reset, #5672) — nomenclature
     legacy reprise (D-5) : `legacy-web-final:apps/web/app/auth/verify-email`,
     `legacy-web-final:apps/web/app/reset-password`. Depuis #10859 le jeton (et l'adresse) d'un
     lien d'e-mail voyagent dans le FRAGMENT, relevés puis rangés dans l'entrée
     d'historique (`lib/links/email-link-secret.ts`) — un rafraîchissement les
     retrouve, aucun journal d'accès ne les voit. */
  verifyEmail: { pattern: '/auth/verify-email', screen: () => withSignInLinkCatalog(import('@/routes/verify-email')) },
  resetPassword: { pattern: '/reset-password', screen: () => withAccountRecoveryCatalog(import('@/routes/reset-password')) },
  /* LES LIENS REÇUS (#6714, #6715) — des adresses que la PASSERELLE compose
     et qui circulent déjà : e-mails, messages, publications, Android. Chacune
     garde l'adresse exacte que le legacy servait (D-5) : sinon chaque lien
     déjà envoyé mènerait à la page introuvable.
     - `/l/:token` (`TrackingLinkService.buildTrackingUrl`) compte le clic et
       ouvre la cible ; `/l/:token/expired` est l'état clos d'un lien mort, à
       sa propre adresse pour qu'un rafraîchissement ne recompte pas le clic ;
     - `/account/deletion` (`buildDeletionPageUrl`, `routes/me/delete-account.ts`),
       obligation réglementaire, que la rangée « Supprimer le compte » des
       réglages ouvre aussi ;
     - `/settings/verify-email-change` (`contact-change.ts`, `contact-changes.ts`) ;
     - `/settings/notifications`, le désabonnement des diffusions
       (`jobs/broadcast-sender.ts`).
     Aucune n'entre dans un ensemble de la garde (`lib/session-guard.ts`). */
  trackingLink: { pattern: '/l/$token', screen: () => import('@/routes/tracking-link') },
  trackingLinkExpired: { pattern: '/l/$token/expired', screen: () => import('@/routes/tracking-link-expired') },
  accountDeletion: { pattern: '/account/deletion', screen: () => import('@/routes/account-deletion') },
  /* « CE N'ÉTAIT PAS MOI » (#10859) — le lien de l'alerte de nouvelle connexion
     (`revokeAllSessionsPageUrl`, `utils/email-secret-link.ts`), jeton dans le
     fragment ; PUBLIC, comme la suppression de compte. */
  revokeSessions: { pattern: '/auth/revoke-sessions', screen: () => withRevokeSessionsCatalog(import('@/routes/revoke-sessions')) },
  verifyEmailChange: { pattern: '/settings/verify-email-change', screen: () => import('@/routes/verify-email-change') },
  /* MY KERNEL (#21480) — le lien des alertes d'échecs de code
     (`kernel-effects.ts`), jeton dans le fragment ; sous session, au clic. */
  kernelDestroy: { pattern: '/kernel/destroy', screen: () => import('@/routes/kernel-destroy') },
  settingsNotifications: { pattern: '/settings/notifications', screen: () => import('@/routes/settings-notifications') },
  /* L'EXPORT DE DONNÉES (#6725) — la rangée « Exporter mes données » des
     réglages, masquée depuis la décommission du legacy (#6335, #6702) et qui
     revient à une adresse propre à la v2. */
  dataExport: { pattern: '/settings/data-export', screen: () => import('@/routes/data-export') },
  /* LES HUIT DESTINATIONS DES MENUS FLOTTANTS (#6214) — le Flux pour le bouton
     de gauche, les six barreaux de l'échelle de droite, et le profil qu'ouvre
     l'avatar. Leurs libellés, teintes et glyphes vivent dans UNE table
     (`lib/view/floating-menu.ts`, miroir `RootMenuLadderEntry.swift`) ; ces
     lignes-ci n'en portent que l'adresse.

     Elles arrivent AVANT leur contenu, et c'est délibéré : un barreau qui
     viserait une adresse absente serait un contrôle qui ment (loi 4), défaut
     déjà payé par le rail des stories. Chaque écran est aujourd'hui un écran
     d'attente NOMMÉ, remplacé par son vrai contenu dans son issue à lui.

     Le nommage suit iOS (`Router.swift` § routes de hub), jamais le legacy :
     ces sept destinations n'existent pas dans `apps/web`. `/me` complète
     l'espace ouvert par `/me/progression` (#5547). */
  feed: { pattern: '/feed', screen: () => import('@/routes/feed') },
  /* LES RÉELS (#6457) — miroir `ReelsPresenter` : `present(posts:startId:)`
     (un réel touché dans le Flux, `?seed=<id>`) et `presentFresh()` (le bouton
     de l'en-tête du Flux, sans graine). Une seule adresse pour les deux
     intentions, comme `/stories`. Adresse NEUVE : le legacy n'a pas de Réels. */
  reels: { pattern: '/reels', screen: reelsScreen },
  /* UN RÉEL PARTAGÉ (#7298) — `/reel/:postId` est l'adresse que la PASSERELLE
     grave dans chaque lien de partage de réel (`PostService.shareWithTrackingLink`,
     `originalUrl = <base>/reel/<id>`) et que le legacy sert déjà
     (`apps/web/app/reel/[postId]`, D-5). La v2 ne la servait pas : `/l/:token`
     y envoyait le lecteur par un `location.replace`, et TOUS les liens de réel
     déjà émis — comme chaque nouveau partage — tombaient sur « adresse
     inconnue ».

     C'est une ADRESSE, pas une redirection vers `/reels?seed=`. Un réel
     partagé a la même dignité qu'une story partagée, son adresse se recopie
     telle quelle, et le lecteur s'ouvre sans la seconde navigation qu'une
     redirection ajouterait sur le premier écran que voit le destinataire.
     `reelSeedOf` (`lib/reels/thread.ts`) lit la graine du CHEMIN comme il lit
     `?seed=` — un seul site pour les deux portes. */
  reel: { pattern: '/reel/$post', screen: reelsScreen },
  /* LE DÉTAIL D'UNE PUBLICATION (#6278, D-48, D-49) — `/post/$post` est
     l'adresse que la passerelle range dans ses liens suivis
     (`PostService.ts:1742`) et que le legacy sert (`apps/web/app/post/[postId]`,
     D-5) ; `/feeds/post/$post` est celle des liens profonds d'iOS
     (`DeepLinkRouter.swift:106`) et l'adresse que le partage émet
     (`lib/feed/share-url.ts`). UN seul `import()` pour les deux portes.
     `?scene=N` (#6898, HONORÉ depuis #6902) : le lien profond vers une scène
     précise — le détail l'ouvre en plein écran À L'ENTRÉE (`routes/post.tsx`,
     `useSceneGallery` + `SceneFullscreenGallery`), l'index étant BORNÉ au
     nombre de scènes du post (`boundedSceneIndex`, `lib/feed/gallery-lot.ts`)
     plutôt que de planter sur un lien périmé. */
  post: { pattern: '/post/$post', screen: publicationScreen },
  postDeepLink: { pattern: '/feeds/post/$post', screen: publicationScreen },
  /* UNE HUMEUR PARTAGÉE (#7313) — la TROISIÈME porte du même écran, et la
     DERNIÈRE des quatre adresses que `PostService.shareWithTrackingLink`
     compose (`{ POST: 'post', REEL: 'reel', STORY: 'story', STATUS: 'mood' }`).
     `/post` et `/story` étaient servies, `/reel` l'est par #7298 ; `/mood` ne
     l'était pas, et `/l/:token` y envoyait le destinataire par un
     `location.replace` — chaque partage d'humeur fabriquait un lien mort.

     UN ALIAS, pas un écran, et le legacy le déclare en toutes lettres :
     `apps/web/app/mood/[postId]/page.tsx` est un `export { default } from
     '@/app/feeds/post/[postId]/page'`. Le client de la v2 le confirme de son
     côté — il « ne distingue que REEL du reste » (`lib/api/feed-pages.ts`), et
     le détail d'une publication n'a aucune branche sur `type`. Une humeur EST
     une publication ; lui écrire un second lecteur en ferait une jumelle à
     faire diverger. D'où le MÊME `import()` que ses deux sœurs.

     L'HUMEUR EN GRAND (#10813) — la notification « nouvelle humeur » mène ici,
     et un compte y lit désormais la page de l'humeur : la bannière de son
     auteur, son avatar, son mot, la pluie de son emoji et la réponse en privé.
     L'adresse ne change pas, et ce qu'elle servait non plus pour tout le reste :
     un visiteur sans compte, ou une publication qui n'est pas une humeur,
     retombent sur le MÊME détail de publication (`routes/mood.tsx` le délègue,
     rien n'est réécrit). Le catalogue de l'humeur (sept langues) se charge
     AVEC l'écran, jamais au démarrage. */
  mood: {
    pattern: '/mood/$post',
    screen: () =>
      Promise.all([
        import('@/routes/mood'),
        import('@/lib/i18n-mood-compose-catalog').then((m) => m.loadMoodComposeCatalog(currentInterfaceLanguage())),
      ]).then(([screen]) => screen),
  },
  /* LE PROFIL PUBLIC DE QUELQU'UN et LES PUBLICATIONS D'UN MOT-CLÉ (#7032) —
     les DEUX adresses que le texte enrichi vise, et elles arrivent AVANT les
     liens qui les visent : une mention qui tomberait sur « adresse inconnue »
     serait un contrôle qui ment (loi 4), le défaut que le rail des stories a
     déjà payé plus haut. Nomenclature LEGACY reprise (D-5) : `legacy-web-final:apps/web/app/u/`
     et `apps/web/app/hashtag/[tag]` servent déjà ces chemins, et un lien déjà
     partagé doit continuer de s'ouvrir après la bascule.

     Le PSEUDO, jamais l'identifiant : c'est ce qu'un `@handle` porte dans le
     texte, et la passerelle résout les deux à la même adresse
     (`servirProfilPublic`, insensible à la casse sur le pseudo). */
  userProfile: { pattern: '/u/$username', screen: () => import('@/routes/user-profile') },
  /* L'ADRESSE COURTE D'UNE PERSONNE (#18878) — `meeshy.me/@pseudo`, le lien qu'on colle dans une
     biographie ou sur une carte. MÊME écran que `/u/$username`, jamais une redirection : le
     visiteur garde l'adresse qu'il a reçue, et rien ne se rejoue. */
  userShortcut: { pattern: '/@$username', screen: () => import('@/routes/user-profile-shortcut') },
  hashtag: { pattern: '/hashtag/$tag', screen: () => import('@/routes/hashtag') },
  links: { pattern: '/links', screen: () => withLinkFamiliesCatalog(import('@/routes/links')) },
  /* LES LIENS DE PARTAGE (#6361, D-63) — miroir `Route.shareLinks`, puis
     `CreateShareLinkView` et `ShareLinkDetailView` (`Router.swift`,
     `ShareLinksView.swift`). Adresses NEUVES : le legacy sert `/links` d'un
     seul tenant. L'ORDRE compte : le routeur rend la PREMIÈRE adresse qui
     correspond, et `new` serait sinon lu comme le linkId d'un lien. */
  shareLinks: { pattern: '/links/share', screen: () => import('@/routes/share-links') },
  shareLinkNew: { pattern: '/links/share/new', screen: () => withLinkFamiliesCatalog(import('@/routes/share-link-new')) },
  shareLinkArrivals: { pattern: '/links/share/$link/arrivals', screen: shareLinkArrivalsScreen },
  shareLink: { pattern: '/links/share/$link', screen: shareLinkScreen },
  /* LES TROIS AUTRES FAMILLES (#6408, #6409, #6410) — miroir `Route.trackingLinks`,
     `Route.affiliate` et `Route.communityLinks` (`LinksHubView.swift`). Même
     règle d'ordre : `new` avant le paramètre. Un lien de communauté s'ouvre
     depuis SES communautés, jamais par une adresse qui en lirait une autre. */
  myTrackingLinks: { pattern: '/links/tracking', screen: () => withLinkFamiliesCatalog(import('@/routes/my-tracking-links')) },
  myTrackingLinkNew: { pattern: '/links/tracking/new', screen: () => withLinkFamiliesCatalog(import('@/routes/my-tracking-link-new')) },
  myTrackingLink: { pattern: '/links/tracking/$token', screen: () => withLinkFamiliesCatalog(import('@/routes/my-tracking-link')) },
  affiliateLinks: { pattern: '/links/affiliate', screen: () => withLinkFamiliesCatalog(import('@/routes/affiliate-links')) },
  affiliateLinkNew: { pattern: '/links/affiliate/new', screen: () => withLinkFamiliesCatalog(import('@/routes/affiliate-link-new')) },
  communityLinks: { pattern: '/links/communities', screen: () => withLinkFamiliesCatalog(import('@/routes/community-links')) },
  communityLink: { pattern: '/links/communities/$community', screen: () => withLinkFamiliesCatalog(import('@/routes/community-link')) },
  notifications: { pattern: '/notifications', screen: notificationsScreen },
  calls: { pattern: '/calls', screen: () => import('@/routes/calls') },
  /* LE PAVÉ ET LA FICHE D'UN APPEL (lot 3 — #6454, #6383) — le pavé est
     l'onglet `.keypad` de `ContactsHubView` (iOS), servi comme un écran frère
     du journal (D-61 : `/calls` reste un écran seul). `/call/:callId` est
     l'adresse du legacy (`app/call/[callId]`, D-5) : un appel VIVANT s'y
     rejoint, un appel fini s'y lit (`CallDetailSheet`). */
  callKeypad: { pattern: '/calls/keypad', screen: () => import('@/routes/calls-keypad') },
  call: { pattern: '/call/$callId', screen: () => import('@/routes/call-detail') },
  /* LA VUE AMIS (#21317) et « MES AMIS » (#21589) — chacune charge AUSSI le catalogue « Mes amis »
     (`i18n-my-friends-catalog.ts`), en parallèle de son chunk : l'en-tête des tuiles « Mon réseau » et
     l'écran le lisent au premier rendu, et le catalogue d'interface est à son plafond. */
  discover: { pattern: '/discover', screen: () => withMyFriendsCatalog(import('@/routes/discover')) },
  myFriends: { pattern: '/discover/friends', screen: () => withMyFriendsCatalog(import('@/routes/my-friends')) },
  /* LES POSITIONS QU'ON ME PARTAGE (#16984) — la carte du partage temporaire de position (spec cercles § 1.3) ; le web reçoit, il n'émet pas. */
  sharedLocations: { pattern: '/positions', screen: () => import('@/routes/shared-locations') },
  communities: { pattern: '/communities', screen: () => import('@/routes/communities') },
  /* CRÉER, PUIS UNE COMMUNAUTÉ (#6364, D-60) — miroir `Route.communityCreate` et
     `Route.communityDetail` (`Router.swift`). `/communities/:id` est l'adresse
     que le legacy sert (`legacy-web-final:apps/web/app/(connected)/communities/[id]`, D-5).
     L'ORDRE compte : le routeur rend la PREMIÈRE adresse qui correspond, et
     `new` serait sinon lu comme l'identifiant d'une communauté. */
  communityNew: { pattern: '/communities/new', screen: communityNewScreen },
  /* LES MEMBRES (#6375) — miroir `Route.communityMembers` ; AVANT le détail,
     comme `communityNew`, pour que l'ordre ne dépende pas du routeur. */
  communityMembers: { pattern: '/communities/$community/members', screen: communityMembersScreen },
  /* LES RÉGLAGES (#6377) — miroir `Route.communitySettings` ; avant le détail, comme les membres. */
  communitySettings: { pattern: '/communities/$community/settings', screen: communitySettingsScreen },
  /* INVITER (#18318 N5) — miroir `Route.communityInvite` ; avant le détail. */
  communityInvite: { pattern: '/communities/$community/invite', screen: communityInviteScreen },
  community: { pattern: '/communities/$community', screen: communityScreen },
  settings: { pattern: '/settings', screen: () => import('@/routes/settings') },
  profile: { pattern: '/me', screen: () => import('@/routes/profile') },
  /* L'ESPACE D'ADMINISTRATION (#6432) — nomenclature LEGACY reprise (D-5) :
     `legacy-web-final:apps/web/app/admin` et `legacy-web-final:apps/web/app/admin/users` servent déjà ces deux
     adresses, et un administrateur qui bascule d'une application à l'autre
     doit retrouver ses signets.

     L'ORDRE compte : le routeur rend la PREMIÈRE adresse qui correspond. Ici
     les deux motifs sont littéraux et disjoints, mais toute section future en
     `/admin/$quelquechose` devra se poser AVANT un éventuel motif paramétré,
     comme `communityNew` avant `community`.

     La garde n'est PAS dans cette table : `resolveRouteAccess` n'exige qu'une
     session, et le DROIT se lit au serveur (`GET /me/permissions`) dans
     l'écran lui-même. Une garde de route qui déciderait ici devrait connaître
     le rôle, que `SessionUser` ne projette pas. */
  admin: { pattern: '/admin', screen: adminScreen },
  adminUsers: { pattern: '/admin/users', screen: adminUsersScreen },
  /* LE DÉTAIL D'UN MEMBRE (#6819) — trois segments, là où la liste en a deux :
     aucune ambiguïté de résolution entre les deux, et l'ordre naturel les
     garde lisibles. Déclarée AUSSI dans `session-guard.ts` — sans quoi elle
     serait publique par défaut, et cet écran-ci porte l'édition, la
     réinitialisation de mot de passe et le bannissement. */
  adminUser: { pattern: '/admin/users/$user', screen: adminUserScreen },
  /* LES DEUX CHEMINS DE L'ADMINISTRATION (#6795, directive porteur 2026-09-16 :
     « tu peux même avoir les deux chemins dans la v2, `/adm/` pour la route
     d'administration nouvelle qui implémentera petit à petit les vues de
     l'ancienne, et brancher toute l'ancienne dans `/admin` »).

     `/adm` est l'adresse de la NOUVELLE administration — celle que la v2 sert
     aujourd'hui, et qui absorbera les vues du legacy une à une. `/admin` est
     réservée à l'ANCIENNE, portée dans ce même bundle (un seul conteneur
     derrière Traefik, cf. #6795).

     Tant que ce portage n'est pas livré, `/admin` sert les MÊMES écrans que
     `/adm` — un seul `import()` pour les deux, comme `post`/`postDeepLink`.
     C'est un PONT, pas la cible : déplacer `/admin` avant que l'ancienne
     n'arrive laisserait une adresse morte, et un signet d'administrateur mène
     aujourd'hui à `/admin`. Le jour où l'ancienne est portée, `/admin` bascule
     vers elle et ce commentaire disparaît. */
  adm: { pattern: '/adm', screen: adminScreen },
  admUsers: { pattern: '/adm/users', screen: adminUsersScreen },
  admUser: { pattern: '/adm/users/$user', screen: adminUserScreen },
  /* LES CONVERSATIONS, EN RÉGIME SOUVERAIN (#6862) — deux segments, comme la
     liste des comptes, et les deux espaces comme tout le reste de
     l'administration. Déclarées AUSSI dans `session-guard.ts` : sans quoi
     elles seraient publiques par défaut, et cet écran ouvre l'inventaire des
     conversations de l'instance. */
  adminConversations: { pattern: '/admin/conversations', screen: adminConversationsScreen },
  admConversations: { pattern: '/adm/conversations', screen: adminConversationsScreen },
  /* LA LECTURE D'UNE CONVERSATION (#6862) — trois segments là où la liste en a
     deux, comme `adminUser` face à `adminUsers` : aucune ambiguïté de
     résolution, et l'ordre naturel les garde lisibles. C'est l'écran qui
     OUVRE le contenu, sous motif écrit et geste tracé. */
  adminConversation: { pattern: '/admin/conversations/$conversation', screen: adminConversationScreen },
  admConversation: { pattern: '/adm/conversations/$conversation', screen: adminConversationScreen },
  /* LE PILOTAGE DE L'AGENT (#6733) — deux segments, comme les deux autres
     listes, et les deux espaces comme tout le reste de l'administration.
     Déclarées AUSSI dans `session-guard.ts`.

     L'ORDRE compte, et ici il est SANS DANGER : `/admin/agent` est littéral et
     `/admin/users/$user` a trois segments — aucune adresse paramétrée à deux
     segments n'existe sous `/admin`. Le jour où il en naîtrait une, celle-ci
     devrait rester AVANT elle, comme `communityNew` avant `community`. */
  adminAgent: { pattern: '/admin/agent', screen: adminAgentScreen },
  admAgent: { pattern: '/adm/agent', screen: adminAgentScreen },
  /* LES ANONYMES (#7873) — la liste, puis la fiche d'un participant sans
     compte, trois segments comme `adminUser`. Déclarées AUSSI dans
     `session-guard.ts`. */
  adminAnonymous: { pattern: '/admin/anonymous', screen: adminAnonymousScreen },
  admAnonymous: { pattern: '/adm/anonymous', screen: adminAnonymousScreen },
  adminAnonymousOne: { pattern: '/admin/anonymous/$participant', screen: adminAnonymousOneScreen },
  admAnonymousOne: { pattern: '/adm/anonymous/$participant', screen: adminAnonymousOneScreen },
  /* LA VUE DE DIEU (#8876) — treize listes et sept fiches de plus, déclarées
     d'avance dans les deux espaces (motifs : listes à deux segments, fiches à
     trois — aucune ambiguïté d'ordre). Déclarées AUSSI, par dérivation, dans
     `session-guard.ts` (`ADMIN_ROUTE_KEYS`) : sans quoi elles seraient
     PUBLIQUES. Tant qu'un lot n'a pas basculé son drapeau (`lib/admin/ready/`),
     aucun menu ni aucune tuile n'y mène. */
  adminInvitations: { pattern: '/admin/invitations', screen: adminInvitationsScreen },
  admInvitations: { pattern: '/adm/invitations', screen: adminInvitationsScreen },
  adminInvitation: { pattern: '/admin/invitations/$invitation', screen: adminInvitationScreen },
  admInvitation: { pattern: '/adm/invitations/$invitation', screen: adminInvitationScreen },
  adminCommunities: { pattern: '/admin/communities', screen: adminCommunitiesScreen },
  admCommunities: { pattern: '/adm/communities', screen: adminCommunitiesScreen },
  adminCommunity: { pattern: '/admin/communities/$community', screen: adminCommunityScreen },
  admCommunity: { pattern: '/adm/communities/$community', screen: adminCommunityScreen },
  adminShareLinks: { pattern: '/admin/share-links', screen: adminShareLinksScreen },
  admShareLinks: { pattern: '/adm/share-links', screen: adminShareLinksScreen },
  adminShareLink: { pattern: '/admin/share-links/$link', screen: adminShareLinkScreen },
  admShareLink: { pattern: '/adm/share-links/$link', screen: adminShareLinkScreen },
  adminPosts: { pattern: '/admin/posts', screen: adminPostsScreen },
  admPosts: { pattern: '/adm/posts', screen: adminPostsScreen },
  adminPost: { pattern: '/admin/posts/$post', screen: adminPostScreen },
  admPost: { pattern: '/adm/posts/$post', screen: adminPostScreen },
  adminReports: { pattern: '/admin/reports', screen: adminReportsScreen },
  admReports: { pattern: '/adm/reports', screen: adminReportsScreen },
  adminReport: { pattern: '/admin/reports/$report', screen: adminReportScreen },
  admReport: { pattern: '/adm/reports/$report', screen: adminReportScreen },
  adminAudit: { pattern: '/admin/audit', screen: adminAuditScreen },
  admAudit: { pattern: '/adm/audit', screen: adminAuditScreen },
  adminAnalytics: { pattern: '/admin/analytics', screen: adminAnalyticsScreen },
  admAnalytics: { pattern: '/adm/analytics', screen: adminAnalyticsScreen },
  adminRanking: { pattern: '/admin/ranking', screen: adminRankingScreen },
  admRanking: { pattern: '/adm/ranking', screen: adminRankingScreen },
  adminTrackingLinks: { pattern: '/admin/tracking-links', screen: adminTrackingLinksScreen },
  admTrackingLinks: { pattern: '/adm/tracking-links', screen: adminTrackingLinksScreen },
  adminTrackingLink: { pattern: '/admin/tracking-links/$link', screen: adminTrackingLinkScreen },
  admTrackingLink: { pattern: '/adm/tracking-links/$link', screen: adminTrackingLinkScreen },
  adminBroadcasts: { pattern: '/admin/broadcasts', screen: adminBroadcastsScreen },
  admBroadcasts: { pattern: '/adm/broadcasts', screen: adminBroadcastsScreen },
  adminBroadcast: { pattern: '/admin/broadcasts/$broadcast', screen: adminBroadcastScreen },
  admBroadcast: { pattern: '/adm/broadcasts/$broadcast', screen: adminBroadcastScreen },
  adminMonitoring: { pattern: '/admin/monitoring', screen: adminMonitoringScreen },
  admMonitoring: { pattern: '/adm/monitoring', screen: adminMonitoringScreen },
  adminLanguages: { pattern: '/admin/languages', screen: adminLanguagesScreen },
  admLanguages: { pattern: '/adm/languages', screen: adminLanguagesScreen },
  adminSettings: { pattern: '/admin/settings', screen: adminSettingsScreen },
  admSettings: { pattern: '/adm/settings', screen: adminSettingsScreen },
  /* LE BARÈME DE POINTS (#8906) — littéral à deux segments, comme l'agent.
     Déclaré AUSSI dans `session-guard.ts`. */
  adminEngagementScale: { pattern: '/admin/engagement-scale', screen: adminEngagementScaleScreen },
  admEngagementScale: { pattern: '/adm/engagement-scale', screen: adminEngagementScaleScreen },
  /* LES OPÉRATIONS DU SERVEUR (#10391, #10396) — littéral à deux segments, comme
     l'agent et le barème : l'hôte en direct, la sauvegarde, la purge. */
  adminOperations: { pattern: '/admin/operations', screen: adminOperationsScreen },
  admOperations: { pattern: '/adm/operations', screen: adminOperationsScreen },
  /* LE PARTAGE VENU D'UNE AUTRE APPLICATION (#8884) — l'adresse du
     `share_target` de la PWA (`lib/share-incoming/share-target.ts`) : le worker
     y redirige après avoir rangé le `POST` du système, la page ouvre la feuille
     d'envoi. PUBLIQUE pour la garde, exprès : elle met elle-même le partage en
     attente derrière la connexion (`?next=`). Adresse NEUVE, aucun legacy. */
  share: { pattern: '/share', screen: () => import('@/routes/share-incoming') },
} as const;

/* LE CATALOGUE DU KIT (#17335, K00) — un écran de développement, jamais de production : ces deux adresses ne sont
   inscrites que dans une construction qui lie les fixtures (`__FIXTURES__`). Les images déployées (production,
   staging) sont construites en `gateway` : le littéral est faux, la table ne les porte pas, et le chunk de l'écran
   n'est pas émis. Elles restent HORS de `ROUTES` pour que ni le miroir de nginx, ni la table des chemins
   d'application, ni la garde de session (publique, aucune session) ne les comptent. */
const kitScreen = () => import('@/routes/kit');
export const KIT_ROUTES = {
  kit: { pattern: '/kit', screen: kitScreen },
  kitComposant: { pattern: '/kit/$composant', screen: kitScreen },
} as const;

/**
 * L'ÉCRAN D'ADRESSE INCONNUE (#6341) — ses deux textes viennent du catalogue
 * d'interface, comme le reste de l'application. Contrairement à un écran
 * routé, aucune route n'a fait passer une adresse inconnue par
 * `screenPrerequisite` : `suspendForInterfaceCatalog` rejoue la même attente
 * pour ce seul cas, sous la même limite Suspense (`router.tsx`). Le libellé
 * de retour REND `pending.back`, déjà porté par le catalogue — un second
 * texte identique aurait divergé au premier lot qui n'aurait modifié que l'un
 * des deux.
 */
export function NotFound() {
  const langue = currentInterfaceLanguage();
  suspendForInterfaceCatalog(langue);
  return (
    <div className="grid min-h-dvh place-items-center p-6 pt-safe text-center">
      <div className="grid gap-3">
        <p className="text-screen font-bold">{translate(langue, 'notFound.title')}</p>
        <a
          href="/"
          className="grid place-items-center rounded-chip px-5 text-body font-semibold text-ios-on-brand"
          style={{ backgroundColor: 'var(--color-ios-brand)', minHeight: 44 }}
        >
          {translate(langue, 'pending.back')}
        </a>
      </div>
    </div>
  );
}

/* LE CADRE CÔTE À CÔTE, CHARGÉ À LA DEMANDE (#10086, après #10073 / D-185).
   Le cadre n'est utile qu'à partir de 1024 px : un téléphone ne doit pas le
   télécharger avant son premier pixel. La règle (`split-query.ts`, quelques
   lignes) reste dans le socle ; le cadre lui-même, sa mémoire de scrollport
   et son volet vide ne partent que lorsqu'elle l'accorde. Sur un grand écran
   au démarrage, le chunk part dès l'évaluation de ce module, en parallèle du
   premier rendu — jamais à la suite de l'écran qu'il encadre ; s'il échoue,
   c'est `lazy` qui redemande et qui le dit au rendu. */
const splitFrameModule = () => import('@/routes/split-frame').then(({ SplitFrame }) => ({ default: SplitFrame }));
const SplitFrame = lazy(splitFrameModule);
if (isWide()) void splitFrameModule().catch(() => undefined);

/** Sous 1024 px, sur toute autre route que la liste et le fil, et pour
 * l'invité d'un lien : l'écran routé TEL QUEL, sans rien charger. */
export function DeferredSplitFrame(props: FrameProps): ReactNode {
  const wide = useSyncExternalStore(subscribeWide, isWide, () => false);
  const guest = useStore(sessionStore, (state) => state.session.status === 'guest');
  if (splitPaneOf({ routeKey: props.routeKey, wide, guest }) === null) return props.screen;
  return <SplitFrame {...props} />;
}

/* LE CATALOGUE D'INTERFACE (#6206) — chaque écran l'attend, en parallèle de
   son chunk : ce qui s'y rend lit ses libellés de façon synchrone. */
export const { Router, Link, href, navigate, preload } = createRouter({ ...ROUTES, ...(__FIXTURES__ ? KIT_ROUTES : {}) }, NotFound, {
  screenPrerequisite: () => loadInterfaceCatalog(currentInterfaceLanguage()),
  /* SUR GRAND ÉCRAN, LA LISTE ET LE FIL CÔTE À CÔTE (#10073, D-185) — sous
     1024 px, le cadre rend l'écran routé tel quel. */
  frame: DeferredSplitFrame,
});
