import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { bridgeCallEvents } from '@/lib/calls/call-socket-bridge';
import { callEngineFailureStore, forgetCallEngineFailure, withdrawCallEngineFailure } from '@/lib/calls/call-engine-failure-store';
import { createIncomingWake } from '@/lib/calls/call-incoming-wake';
import { forgetPendingRings, pendingCallMayRing, setCallEngineWake } from '@/lib/calls/call-transport';
import { callsAvailable } from '@/lib/calls/calls-availability';
import { conversationStore } from '@/lib/conversation-store';
import { endToEndRegimeLedger } from '@/lib/end-to-end-regime-ledger';
import { createSocketIOClient } from '@/lib/net/socket-io-factory';
import { bridgeBannerRevocations } from '@/lib/notifications/banner-revocation';
import { repaintKnownIdentity } from '@/lib/people/identity-updated';
import { bindInterlocutorRevalidationLazily } from '@/lib/people/interlocutor-revalidation-binding';
import { navigate } from '@/lib/router';
import { href } from '@/routes/route-table';
import { outboxStore } from '@/lib/send/outbox-store';
import { bindQueuedSendsReplay } from '@/lib/send/queued-sends-replay';

import { endRevokedSession } from './account-caches';
import { retireDeletedAccountLater } from './account-deleted';
import { bindAppStatePresence, documentVisibility } from './app-state-presence';
import { apiConfig } from './config';
import { bindConversationViewing, viewingStore } from './conversation-viewing';
import { bindConversationPeeking, peekingStore } from './conversation-peeking';
import { bindConversationEngagement, engagementStore } from './conversation-engagement';
import { bindPostEngagement } from './publication-engagement';
import { bindProfileDecorSync } from '../profile-decor/equip';
import { bindPackInstallationSync } from '../packs/installation-sync';
import { bindStickerLibrarySync } from '../stickers/library-sync';
import { bindStickerRefWarmUp } from '../stickers/warm-sticker-refs';
import { bindGameStateSync } from './game-state-live';
import { bindPreferencesLiveLazily } from './preferences-live';

import { appRowGestures, replayAppRowGestures } from './app-row-gestures';
import { bindCommunityLiveLazily } from './community-live-binding';
import { bindOwnProfileLiveLazily } from './own-profile-live-binding';
import { bindOwnRelationGesturesLazily } from './own-relation-gestures-binding';
import { bindPresenceLive } from './presence-live';
import { presenceStore } from './presence-store';
import { apiDeps } from './deps';
import { endGuestAccess } from './guest-access-end';
import { sessionRenewal } from './client';
import { appQueryClient } from './query-client';
import { setAttachmentReactionEmitter } from './attachment-reaction-emit';
import { watchIdentityScopedStores } from './identity-scoped-stores';
import { createLiveSocketWatchers } from './live-socket-watchers';
import { sendAttachmentReaction } from './attachment-reaction-socket';
import { setTypingEmitter } from './typing-emit';
import { keepRealtimeConnection } from './realtime-identity';
import { leaveThreadOfGoneConversation } from './realtime-conversation-gone';
import { appProfileActionDeps } from './profile-action-deps';
import { followServedProfile } from './served-profile-session';
import { sessionStore } from './session';
import { watchThreadLanguages } from './thread-languages';
import { createRealtimeConnection, type RealtimeConnection } from './socket';
import { typingStore } from './typing-store';
import { resolveViewer } from './viewer';

/** Le puits de `message:translation`, offert aux traductions faites sur l'appareil (#9898) : elles le rejoignent par ce chunk déjà chargé, jamais par un second. */
export { applyMessageTranslation } from './realtime-apply';

/**
 * L'AMORÇAGE DU TEMPS RÉEL (#5793) — chargé EN `import()` (`main.tsx`), APRÈS
 * la première peinture, jamais dans le socle : c'est ce qui tient
 * `socket.io-client` (~13 Ko gzip, mesuré § 7 de la spécification) HORS de
 * `first_paint`. `vite.config.ts` § `manualChunks` nomme ses dépendances
 * vendor `socketio` pour que le gate de poids désigne un coupable si elles
 * grossissent.
 *
 * UNE connexion par IDENTITÉ (motif `query-client.ts` § « purge sur
 * changement d'identité ») : `authenticated` ET `guest` OUVRENT la connexion
 * (`realtimeIdentityOf`, #9724), `anonymous` la FERME — jamais un socket par
 * écran. `liveConnection` tient la clé d'identité : un `establish()` qui pose un
 * jeton DIFFÉRENT (changement de compte sur le même navigateur, D-6), ou la
 * bascule compte ↔ invité (#8816), reconstruit la connexion plutôt que de la
 * réutiliser à tort.
 *
 * LE BOUCHON DE FIXTURES N'EST PLUS UNE DÉPENDANCE STATIQUE DE CE MODULE
 * (revue-correction #6171, défaut 1) — `createFixturesSocketClient` et sa
 * chronologie `LIVE_SCHEDULE` (`fixtures-realtime.ts` → `fixtures-live.ts`)
 * sont du CORPUS DE RECETTE, jamais servis à un lecteur réel
 * (`VITE_DATA_SOURCE=gateway` les élague déjà par `__FIXTURES__`), et un
 * import STATIQUE les faisait payer par le chunk `realtime` — mesuré 5,92 Ko
 * gzip pour un plafond de 6 (`budgets.json › on_demand_chunks.realtime`,
 * marge de 0,08 Ko). Un `import()` LOCAL au seul branchement fixtures fait de
 * ce bouchon un chunk À LUI (`budgets.json ›
 * on_demand_chunks.fixtures_realtime`), qui n'entre dans AUCUN bundle
 * `gateway` déployé.
 */
let connection: RealtimeConnection | null = null;
/** Garde la course : un second `syncConnection()` pendant que le `import()`
 * du bouchon résout ne doit pas ouvrir une SECONDE connexion de fixtures. */
let fixturesConnecting = false;
/** Le pont d'appel de la connexion courante (#6382) — refait à chaque connexion. */
let unbridgeCalls: (() => void) | null = null;

/**
 * Les écrans qui écoutent la socket vivante le temps où ils sont ouverts (#9899) :
 * le fil, pour `message:translation-shared`. La connexion se reconstruit à chaque
 * changement d'identité ; chaque observateur est détaché de l'ancienne et accroché
 * à la nouvelle par `bridgeCalls`, sans que `socket.ts` (chemin du démarrage) ne
 * connaisse l'événement.
 */
const liveWatchers = createLiveSocketWatchers();
export const watchLiveSocket = liveWatchers.watch;

/**
 * UNE SESSION RÉVOQUÉE DIT POURQUOI (#9613) — le motif est NOTÉ avant que la
 * session ne finisse, pour que l'écran de connexion l'explique
 * (`lib/session-end.ts`). Sans motif (jeton expiré), la session finit aussitôt ;
 * un module qui ne se charge pas ne la retient jamais ouverte.
 */
function endWithReason(reason?: string): void {
  if (reason === undefined) {
    endRevokedSession(sessionStore);
    return;
  }
  void import('@/lib/session-end')
    .then(({ sessionEnd }) => sessionEnd.note(reason))
    .catch(() => undefined)
    .finally(() => endRevokedSession(sessionStore));
}

/**
 * `auth:token-expired` SUR LA CONNEXION D'UN COMPTE (#23996, D-250) — le jeton
 * que la poignée de main a présenté se renouvelle, dans le même vol que le
 * transport HTTP. Renouvelé, le magasin change de jeton et la connexion se
 * refait d'elle-même (`realtimeIdentityOf` la clé par jeton) ; refusé, le
 * renouveleur ferme la session ; sans réponse, elle reste.
 */
const renewOnTokenExpired = (presentedToken: string) => (): void => void sessionRenewal.renewAfterRefusal(presentedToken);

function bridgeCalls(next: RealtimeConnection | null): void {
  unbridgeCalls?.();
  liveWatchers.connect(next === null ? null : next.socket);
  if (next === null) {
    unbridgeCalls = null;
    return;
  }
  const unbridge = callsAvailable() ? bridgeCallEvents(next.socket, { queryClient: appQueryClient }) : () => undefined;
  /* `presence:app-state` (B8) : la passerelle choisit la sonnerie socket ou la poussée selon que l'onglet est visible.
     Un onglet réveillé d'un long sommeil fait prouver sa connexion, ou la rouvre (#10573, #26647). */
  const unwatch =
    typeof document === 'undefined'
      ? () => undefined
      : bindAppStatePresence({ socket: next.socket, visibility: documentVisibility(document), returns: next.returns });
  /* « est dans la conversation » (#8892) : l'écran de fil s'annonce, les pairs annoncés portent le point primaire. */
  const unview = typeof document === 'undefined' ? () => undefined : bindConversationViewing({ socket: next.socket, visibility: documentVisibility(document), store: viewingStore, viewerId: currentViewerId });
  /* 👀 (#26258) : l'aperçu s'annonce, et chaque liste montre qui épie une conversation tant qu'il dure. */
  const unpeek = typeof document === 'undefined' ? () => undefined : bindConversationPeeking({ socket: next.socket, visibility: documentVisibility(document), store: peekingStore, viewing: viewingStore, viewerId: currentViewerId });
  /* « N (M) 🔥 » (#8906) : la passerelle pousse l'état d'engagement au seul lecteur crédité. */
  const unengage = bindConversationEngagement({ socket: next.socket, store: engagementStore });
  /* « · +99 » (#9570) : ce qu'un post a rapporté au lecteur crédité, posé sur chaque caisse qui montre sa carte. */
  const unengagePosts = bindPostEngagement({ socket: next.socket, queryClient: appQueryClient });
  /* `profile:decor-updated` (#10632) : le contour et la bannière équipés sur un autre de mes appareils. */
  const undecor = bindProfileDecorSync({ socket: next.socket, queryClient: appQueryClient });
  /* `sticker:library-updated` (#16515) : un sticker ajouté, remonté ou retiré sur un autre de mes appareils. */
  const unstickers = bindStickerLibrarySync({ socket: next.socket, queryClient: appQueryClient });
  /* `message:new` (#26350) : le sticker qu'un message porte par référence se lit dès son arrivée. */
  const unwarm = bindStickerRefWarmUp({ socket: next.socket });
  /* `pack:installation-updated` (#20354) : un pack acheté, GAGNÉ ou retiré sur un autre de mes appareils.
     Un pack gagné n'a aucun geste local qui l'annonce — sans cet écouteur, le navigateur ne pouvait RIEN en savoir. */
  const unpacks = bindPackInstallationSync({ socket: next.socket, queryClient: appQueryClient });
  /* `game:updated` (#10900) : une frappe ou un gain faits ailleurs mettent le Jeu à jour, jamais avec un état plus ancien. */
  const ungame = bindGameStateSync({ socket: next.socket, queryClient: appQueryClient });
  /* `user:preferences-updated` (#10663, #18914) : le fond, l'accent, l'épingle, la sourdine, l'archive, le nom personnel,
     la catégorie, le favori, l'historique vidé et les réglages d'application changés ailleurs, sans fil ouvert. */
  const unpreferences = bindPreferencesLiveLazily({ socket: next.socket, queryClient: appQueryClient, conversations: conversationStore, gestures: appRowGestures });
  /* Les gestes de rangée faits sans réseau (#18917) : leurs overrides se revoient dès l'ouverture, ils partent à chaque (ré)authentification. */
  appRowGestures();
  next.socket.on<unknown>(SERVER_EVENTS.AUTHENTICATED, replayAppRowGestures);
  /* `profile:updated` (#18924) : mes langues, mon nom, ma photo et ma bannière changés sur un autre appareil, sans relire `GET /me`. */
  const unprofile = bindOwnProfileLiveLazily({ socket: next.socket, queryClient: appQueryClient });
  /* Un lien baissé, une personne bloquée ou débloquée sur un autre de mes appareils (#19366). */
  const unrelations = bindOwnRelationGesturesLazily({ socket: next.socket, queryClient: appQueryClient });
  /* `community:updated` (#18435) et `community:member-*` (#18766) : un renommage, une entrée, un départ ou un rôle se voient chez chaque membre. */
  /* Les interlocuteurs des directes relus à chaque (ré)authentification (#23311) : un nom, une photo ou un contour changés hors ligne repeignent la liste, au plus 300, au plus toutes les 5 min. */
  const uninterlocutors = bindInterlocutorRevalidationLazily({
    socket: next.socket,
    queryClient: appQueryClient,
    viewerId: currentViewerId,
    repaint: (entry) => repaintKnownIdentity(appQueryClient, entry),
  });
  const uncommunity = bindCommunityLiveLazily({ socket: next.socket, queryClient: appQueryClient, viewerId: currentViewerId });
  /* La présence vivante (#10571) : `user:status`, `presence:snapshot` et la frappe tiennent chaque pastille à jour. */
  const unpresence = bindPresenceLive({ socket: next.socket, store: presenceStore, viewerId: currentViewerId });
  /* Les envois en file qui n'ont jamais atteint la passerelle (#20224) : un socket qui se rouvre SANS
     changement de réseau (redémarrage de la passerelle) ne lève aucun `online`, et la file restait
     bloquée jusqu'à un geste. Même signal que `replayAppRowGestures` ci-dessus ; iOS porte ce
     déclencheur depuis `ConversationSocketHandler.triggerSyncIfNeeded`. */
  const unqueuedSends = bindQueuedSendsReplay({ socket: next.socket });
  /* `notification:deleted` ferme aussi la bannière du service worker (#8752), comme la coque et iOS. */
  const unrevoke = bridgeBannerRevocations(next.socket);
  unbridgeCalls = () => {
    unbridge();
    unwatch();
    unview();
    unpeek();
    unengage();
    unengagePosts();
    undecor();
    unstickers();
    unwarm();
    unpacks();
    ungame();
    unpreferences();
    next.socket.off<unknown>(SERVER_EVENTS.AUTHENTICATED, replayAppRowGestures);
    unprofile();
    unrelations();
    uninterlocutors();
    uncommunity();
    unpresence();
    unqueuedSends();
    unrevoke();
  };
}

function currentViewerId(): string {
  return resolveViewer({ source: apiDeps.source, session: sessionStore.getState().session }).id ?? '';
}

/** La connexion de la passerelle réelle, une par identité (`keepRealtimeConnection`). */
const liveConnection = keepRealtimeConnection<RealtimeConnection>({
  open: (auth, account) =>
    createRealtimeConnection(auth, {
      base: apiConfig.base,
      socketFactory: createSocketIOClient,
      queryClient: appQueryClient,
      typing: typingStore,
      conversationStore,
      outbox: outboxStore,
      viewerId: currentViewerId,
      onClearSession: endWithReason,
      ...(typeof auth.token === 'string' ? { onTokenExpired: renewOnTokenExpired(auth.token) } : {}),
      notificationsApi: apiDeps,
      onAccountDeleted: retireDeletedAccountLater,
      account,
      onGuestAccessEnded: (reason) => endGuestAccess({ reason, store: sessionStore, end: endRevokedSession, navigate }),
      onConversationGone: (conversationId) =>
        leaveThreadOfGoneConversation(conversationId, {
          pathname: window.location.pathname,
          threadPath: (id) => href('thread', { conversation: id }),
          listPath: href('list'),
          go: (path) => navigate(path, true),
        }),
    }),
  onChange: (next) => {
    connection = next;
    bridgeCalls(next);
  },
});

function syncConnection(): void {
  /**
   * FIXTURES ⇒ TOUJOURS CONNECTÉ, même doctrine que la garde de route
   * (`session-guard.ts` : « FIXTURES ⇒ TOUJOURS `allow` — le POC et ses
   * captures n'ont pas de session réelle à faire respecter »). Sous
   * fixtures, `sessionStore` reste `anonymous` — AUCUN écran de connexion
   * n'exige `establish()` — donc guetter `authenticated` n'ouvrirait JAMAIS
   * de connexion et le bouchon de fixtures ne s'exécuterait pour personne.
   * Le jeton est un LITTÉRAL sans conséquence : `createFixturesSocketClient`
   * (`fixtures-realtime.ts`) ne le lit jamais.
   */
  if (__FIXTURES__ && apiConfig.source === 'fixtures') {
    if (connection !== null || fixturesConnecting) return;
    fixturesConnecting = true;
    void import('./fixtures-realtime').then(({ createFixturesSocketClient }) => {
      fixturesConnecting = false;
      if (connection !== null) return;
      connection = createRealtimeConnection(
        { token: 'fixtures', sessionToken: 'fixtures' },
        {
          base: apiConfig.base,
          socketFactory: createFixturesSocketClient,
          queryClient: appQueryClient,
          typing: typingStore,
          conversationStore,
          outbox: outboxStore,
          viewerId: currentViewerId,
          onClearSession: () => undefined,
          notificationsApi: apiDeps,
        },
      );
      bridgeCalls(connection);
    });
    return;
  }

  liveConnection.sync(sessionStore.getState().session);
}

/* Les magasins en mémoire d'une identité (outbox, overrides de rangée,
   frappe) se vident dès qu'elle change (#8674, `identity-scoped-stores.ts`). */
watchIdentityScopedStores({ session: sessionStore, outbox: outboxStore, conversations: conversationStore, typing: typingStore, engagement: engagementStore, endToEndRegime: endToEndRegimeLedger });
/* LA SESSION SUIT LE PROFIL SERVI (#18914) — une langue, un nom ou une photo
   changés sur un autre appareil arrivent par `GET /me` — la réponse que la
   page a déjà reçue, puis chaque relecture de reconnexion
   (`CATCH_UP_FAMILIES`) —, avec le même assemblage que les gestes du profil. */
followServedProfile(appProfileActionDeps());
/* CHANGER DE LANGUE RELIT LES FILS TENUS (#26651) — une fenêtre lue sans une
   langue que le lecteur demande désormais n'en porte pas les traductions. */
watchThreadLanguages(appQueryClient);
/* LE CLIENT SE DÉCLARE (#9611) — appris après la première peinture, publié
   pour le flux de connexion (`auth.ts`) ; la socket le relit elle-même. */
void import('@/lib/net/client-session').then(({ publishClientDeclaration }) => publishClientDeclaration()).catch(() => undefined);

sessionStore.subscribe(syncConnection);
// La session peut déjà être authentifiée au moment où ce module se charge
// (restauration `localStorage`, `main.tsx` § « LA SESSION EST TENUE » —
// exécutée AVANT ce `import()` : sans cet appel explicite, une session
// restaurée n'ouvrirait jamais de connexion, faute d'un CHANGEMENT d'état à
// observer). Sous fixtures, c'est aussi cet appel qui ouvre la connexion
// (aucun événement `sessionStore` ne survient jamais).
syncConnection();

/**
 * L'ÉMISSION S'ENREGISTRE, ELLE NE S'IMPORTE PAS (revue-correction #5793) —
 * `view/use-typing-emitter.ts` appelle `emitTyping` depuis `typing-emit.ts`,
 * un module SANS dépendance. L'importer DEPUIS ce fichier-ci faisait de
 * `socket.io-client` une dépendance STATIQUE du chunk du fil (mesuré sur
 * `dist/assets/thread-*.js`), ce que le libellé `on_demand_chunks` de
 * `budgets.json` niait — et ce que les 40+ surfaces à venir auraient copié.
 * Le sens de la dépendance est donc inversé ICI : le possesseur s'annonce.
 *
 * La connexion est relue À CHAQUE APPEL (jamais capturée) : `syncConnection`
 * la remplace sur tout changement d'identité, et un émetteur figé parlerait
 * alors dans un socket détruit.
 */
setTypingEmitter((conversationId, isTyping) => connection?.emitTyping(conversationId, isTyping));

/** La réaction à une PIÈCE (#6303) — même inversion que la frappe : la visionneuse appelle le port, jamais ce module. */
setAttachmentReactionEmitter((request) => sendAttachmentReaction(connection?.socket ?? null, request));

/**
 * UN APPEL REÇU CHARGE LE MOTEUR (#6382) — le port d'appel garde en file tout
 * `call:*` arrivé avant lui et appelle ceci ; le moteur (WebRTC, écrans) n'est
 * donc jamais payé par qui ne reçoit ni ne passe d'appel. Un chargement raté se
 * retente, puis se dit pendant la sonnerie (#25894, `call-incoming-wake.ts`).
 */
setCallEngineWake(
  createIncomingWake({
    load: () => import('@/lib/calls/call-actions').then((module) => module.loadCallEngine()),
    mayRing: pendingCallMayRing,
    fail: (retry) => callEngineFailureStore.setState({ retry }),
    recovered: forgetCallEngineFailure,
    withdraw: withdrawCallEngineFailure,
    expire: forgetPendingRings,
    now: Date.now,
    later: (run, ms) => void setTimeout(run, ms),
    online: (run) => {
      if (typeof window === 'undefined') return () => undefined;
      window.addEventListener('online', run);
      return () => window.removeEventListener('online', run);
    },
  }),
);
