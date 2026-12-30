import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

// MARK: - iPad Root View (Two-Column Feed-First Layout)
//
// Layout contract:
//   Default state:   [Feed (left)]  [Conversation List (right)]
//   Conv opened:     [Conv List (left)]  [Conversation (right)]
//   Hub route:       [Feed (left)]  [Settings/Notifications/... (right)]
//
// The feed is always the most accessible view. Opening a conversation
// swaps the feed for the conversation list on the left, and shows
// the conversation on the right. A "Feed" button lets the user
// dismiss the open conversation and return to the default state.
//
// File split:
//   iPadRootView.swift              — struct, properties, body, columns, background
//   RootLayers/iPadRootViewLayers.swift — couches nominales (feuilles, covers, chrome) (#5837)
//   iPadRootView+Panels.swift       — iPadPanelDestination, iPadDivider
//   iPadRootView+Overlays.swift     — offline banner, toasts, notification toasts
//   iPadRootView+Navigation.swift   — all navigation & notification handlers

struct iPadRootView: View {
    @State var delayed = DelayedActions()
    @ObservedObject var storyViewModel: StoryViewModel
    @ObservedObject var statusViewModel: StatusViewModel
    // Possédé sans être observé (cf. ConversationListVMOwner, RootView.swift) :
    // évite le re-render de iPadRootView à chaque churn du VM (presence,
    // reloadFromCache). Exposé via la propriété calculée `conversationViewModel`,
    // consommée telle quelle par les extensions (+Sheets, +Navigation).
    let conversationVMOwner: ConversationListVMOwner
    var conversationViewModel: ConversationListViewModel { conversationVMOwner.viewModel }
    @StateObject var router = Router()
    /// Hoisted at the iPad root so deep-stack screens (e.g.
    /// `StoryNotificationTargetScreen` → `StoryActiveBridge`) can present
    /// the story viewer through `.environmentObject` injection without
    /// threading a binding through every parent view. Mirrors RootView's
    /// (iPhone) coordinator wiring; the cover is wired in
    /// `RootLayers/iPadRootViewLayers.swift` (`iPadCoversAndChromeLayer`).
    @StateObject var storyViewerCoordinator = StoryViewerCoordinator()
    /// Page « Mes stories » ouverte depuis la tuile Stories du profil —
    /// même hôte racine unique que RootView (cf. commentaire là-bas).
    @State private var showMyStoriesFromProfile = false
    @State private var myStoriesProfileFollowUp = DeferredSheetFollowUp<MyStoriesFollowUp>()
    @State private var editingStorySessionFromProfile: StoryEditSession?
    // CallManager n'est PLUS observé ici : la présentation d'appel passe par
    // `.modifier(CallPresentationLayer())` (partagé avec RootView) qui isole le
    // churn d'appel hors de `iPadRootView.body`. Cf. watchdog 0x8BADF00D.
    /// #7166, portage de #7010 — LE COMPTEUR SEUL EST OBSERVÉ.
    ///
    /// `NotificationToastManager` publie `unreadCount` ET `currentToast` :
    /// l'observer en bloc faisait ré-évaluer la racine iPad ENTIÈRE — la
    /// colonne des conversations, le fil ouvert, le composer — à chaque
    /// apparition ET chaque disparition de bannière, pour un contenu qu'elle
    /// ne dessine pas (`RootNotificationToastOverlay` l'observe pour son
    /// compte). `RootView` a reçu ce correctif ; la racine iPad ne l'avait
    /// jamais reçu, alors que son corps porte tout l'écran.
    ///
    /// Le gestionnaire reste atteignable par `notifications.manager` : un
    /// `let` sur un `ObservableObject` n'abonne à rien, et appeler une méthode
    /// ou la passer à une couche n'exige aucun abonnement.
    ///
    /// **Pas `private`, contrairement à `RootView`** : en Swift, `private`
    /// porte jusqu'aux extensions du MÊME FICHIER, et cette racine est éclatée
    /// sur quatre (`+Navigation`, `+Overlays`, `+Panels`). `RootView` tient en
    /// un seul, d'où sa déclaration plus fermée — recopier son modificateur
    /// ici ne compile pas.
    @ObservedObject var notifications: RootNotificationSource
    /// Ne publie que `launch` — une ouverture/fermeture de lecteur de réels,
    /// pas un flux. L'observer ne rejoue donc pas le churn que `CallManager`
    /// imposait ici (cf. watchdog 0x8BADF00D juste au-dessus).
    @ObservedObject var reelsPresenter: ReelsPresenter
    @EnvironmentObject var deepLinkRouter: DeepLinkRouter
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    @State var activeConversation: Conversation?
    @State var rightPanelRoute: Route?
    /// La pile du JEU dans le panneau droit (#9564, amendement n° 4) : une fiche poussée depuis Progression, une
    /// sous-page depuis sa fiche s'empilent AU-DESSUS de la page d'où elles partent — le retour y ramène, et la
    /// première page garde sa position de défilement, comme sur iPhone.
    @StateObject var gameTrail = GamePanelTrailStore()
    /// Mood à republier depuis la bulle (hôte racine) — composer pré-rempli.
    @State private var republishStatusEntry: StatusEntry?
    @State var showSharePicker = false
    @State var showNewConversation = false
    @State private var isScrollingDown = false
    @State private var feedIsVisible = true
    @SceneStorage("meeshy.ipad.leftColumnRatio") private var leftColumnRatio: Double = ColumnWidthLaw.defaultRatio

    /// Choix d'identité en attente sur un lien de partage — jumeau de
    /// `RootView`. Les deux vues partagent la RÉSOLUTION
    /// (`ShareLinkEntryResolver`) et ne gardent que leur présentation.
    @State var shareLinkChoice: ShareLinkIdentityChoice?

    /// Conversation surfaced by a long-press / pull-down on a notification toast
    /// — presented as a reusable `ConversationView` preview over the columns.
    /// Sur le tas (`iPadRootSheetTargets`, #8972) : en ligne, elle faisait
    /// franchir à la vue son budget de taille.
    @State var sheetTargets = iPadRootSheetTargets()
    /// Swallows the toast Button's release tap that can fire right after the
    /// long-press / drag opened the preview (prevents double action).
    @State var suppressToastTap = false

    /// U1 inc.2 — namespace zoom tray→viewer (parité RootView iPhone).
    @Namespace var storyZoomNamespace

    /// C4b — rupture cliente, jumeau de `RootView`. Rév. 2 du plan, remarque
    /// G6 : l'iPad a sa racine PROPRE. Sans cette observation-là, un iPad prend
    /// des 426 bruts en pleine publication et ne voit JAMAIS l'écran de mise à
    /// jour — les deux racines ne partagent pas une ligne.
    @ObservedObject var upgradeGate: UpgradeGateController

    init(scope: RootScopeModels, reelsPresenter: ReelsPresenter = .shared) {
        _storyViewModel = ObservedObject(wrappedValue: scope.story)
        _statusViewModel = ObservedObject(wrappedValue: scope.status)
        conversationVMOwner = scope.conversations
        _notifications = ObservedObject(wrappedValue: scope.notifications)
        _upgradeGate = ObservedObject(wrappedValue: scope.upgradeGate)
        _reelsPresenter = ObservedObject(wrappedValue: reelsPresenter)
    }

    private var isConversationOpen: Bool {
        activeConversation != nil
    }

    private var visibleConversationId: String? {
        iPadRightColumn.visibleConversationId(conversation: activeConversation, panelRoute: rightPanelRoute)
    }

    var body: some View {
        ZStack {
            RootThemedBackground(theme: ThemeManager.shared)

            GeometryReader { geometry in
                HStack(spacing: 0) {
                    leftColumn
                        .frame(width: ColumnWidthLaw.width(ratio: leftColumnRatio, windowWidth: geometry.size.width))

                    iPadResizableHandle(ratio: $leftColumnRatio, windowWidth: geometry.size.width)

                    rightColumn
                        .frame(maxWidth: .infinity)
                }
            }

            overlays
        }
        // Chaque couche est un `ViewModifier` NOMINAL (#5837) : la chaîne de
        // modificateurs — dont l'ancien `applyingSheets`, une fonction GÉNÉRIQUE
        // dont le type se re-nichait ici — imbriquait 69 niveaux dans le type de
        // ce `body`, ~1145 Ko de pile de démangleur contre 1008 Ko sur
        // l'appareil. L'ORDRE des couches, et celui des modificateurs dans
        // chacune, sont ceux de la chaîne d'origine. Garde :
        // `ConversationViewBodyTypeDepthTests`.
        //
        // Hôte UNIQUE de la bulle de mood pour toute la fenêtre iPad : couvre
        // les DEUX colonnes dans un seul repère. Les colonnes sont des vues
        // SŒURS — un hôte par colonne rendait DEUX bulles. La
        // bulle se ferme dès que le panneau droit navigue.
        .modifier(RootStatusBubbleLayer(
            navigationToken: AnyHashable(rightPanelRoute),
            shareLinkChoice: $shareLinkChoice,
            republishStatusEntry: $republishStatusEntry,
            statusViewModel: statusViewModel,
            onContinueWithAccount: joinViaShareLink(identifier:),
            onJoinAnonymously: { deepLinkRouter.requestedGuestJoin = $0 }
        ))
        .modifier(iPadEnvironmentLayer(
            router: router,
            storyViewModel: storyViewModel,
            statusViewModel: statusViewModel,
            conversationViewModel: conversationViewModel,
            storyViewerCoordinator: storyViewerCoordinator,
            storyZoomNamespace: storyZoomNamespace
        ))
        .modifier(iPadStoryAndLifecycleLayer(
            showMyStoriesFromProfile: $showMyStoriesFromProfile,
            myStoriesProfileFollowUp: $myStoriesProfileFollowUp,
            editingStorySessionFromProfile: $editingStorySessionFromProfile,
            storyViewModel: storyViewModel,
            statusViewModel: statusViewModel,
            conversationViewModel: conversationViewModel,
            router: router,
            storyViewerCoordinator: storyViewerCoordinator,
            isConversationOpen: isConversationOpen,
            onRevealFeed: closePanels,
            onAppear: installRouterCallbacks,
            onDisappear: uninstallRouterCallbacks,
            onStart: startRootServices,
            navigationStack: RootNavigationHandoff.stack(conversation: activeConversation, panelRoute: rightPanelRoute)
                + (rightPanelRoute.map { gameTrail.trail.routes(over: $0) } ?? []),
            onRestoreNavigation: restoreNavigation,
            sceneTitle: rightPanelRoute?.displayTitle ?? activeConversation?.name
                ?? String(localized: "route.title.conversations", defaultValue: "Conversations", bundle: .main)
        ))
        .modifier(RootIntentRoutingLayer(
            router: router,
            storyViewModel: storyViewModel,
            onNavigateToConversation: openConversation,
            onPushNotificationTap: handlePushNotificationTap,
            onNavigateToConversationId: { navigateToConversationById($0, highlightMessageId: $1) },
            isKnownConversation: { conversationId in
                conversationViewModel.conversations.contains { $0.id == conversationId }
            },
            onSendMessageToUser: handleSendMessageToUser,
            onPushNavigateToRoute: handlePushNavigateToRoute
        ))
        // La conversation ouverte quitte la liste (masquée, supprimée, quittée, retirée) : la colonne de
        // détail se referme, comme l'iPhone revient à la liste — jamais un fil mort où l'on écrit encore.
        .onReceive(conversationViewModel.conversationLeavesDetail) { removedId in
            guard iPadSelectionRule.closesDetail(activeConversationId: activeConversation?.id, removedId: removedId) else { return }
            meeshyWithMotion(iPadPanelMotion.token, reduceMotion: reduceMotion) { activeConversation = nil }
        }
        // `initial: true` covers the cold-launch race where a Universal Link
        // sets `pendingDeepLink` from AppDelegate.continue:userActivity: BEFORE
        // this view mounts. `consumePendingDeepLink` returns nil for the typical
        // cold-launch, so firing on the initial value is a free no-op.
        .adaptiveOnChange(of: deepLinkRouter.pendingDeepLink, initial: true) { _, newValue in
            handleDeepLink(newValue)
        }
        .modifier(iPadSheetsLayer(
            router: router,
            storyViewModel: storyViewModel,
            statusViewModel: statusViewModel,
            conversationViewModel: conversationViewModel,
            storyViewerCoordinator: storyViewerCoordinator,
            showSharePicker: $showSharePicker,
            showNewConversation: $showNewConversation, storyZoomNamespace: storyZoomNamespace,
            notificationPreviewConversation: $sheetTargets.notificationPreview,
            onOpenFullConversation: openConversation
        ))
        .modifier(iPadCoversAndChromeLayer(
            router: router,
            storyViewModel: storyViewModel,
            statusViewModel: statusViewModel,
            conversationViewModel: conversationViewModel,
            storyViewerCoordinator: storyViewerCoordinator,
            reelsPresenter: reelsPresenter,
            storyZoomNamespace: storyZoomNamespace,
            activeConversationId: activeConversation?.id,
            visibleConversationId: visibleConversationId,
            rightPanelRoute: rightPanelRoute,
            onStoryReply: handleStoryReply,
            onSyncPillTap: handleSyncPillTap,
            activeConversationIdForBanner: { visibleConversationId ?? sheetTargets.notificationPreview?.id },
            onMiniPlayerTap: {
                guard let target = MiniPlayerTapPolicy.target(
                    context: ConversationAudioCoordinator.shared.activeContext) else { return }
                navigateToConversationById(target.conversationId, highlightMessageId: target.highlightMessageId)
            },
            onRetryReel: { await revealReel(postId: $0, commentId: $1, parentCommentId: $2) }
        ))
        // C4b — la rupture, posée PAR-DESSUS les feuilles : elle les recouvre,
        // elle ne passe pas derrière. Binding CONSTANT — le contrôleur n'expose
        // aucun retour à `nil` et un `fullScreenCover` sur constante n'a aucun
        // geste de fermeture.
        .fullScreenCover(isPresented: .constant(upgradeGate.isBlocked)) {
            if let requirement = upgradeGate.requirement {
                UpgradeGateView(requirement: requirement)
            }
        }
    }

    // MARK: - Cycle de vie de la racine (monté par `iPadStoryAndLifecycleLayer`)

    private func installRouterCallbacks() {

        router.onRouteRequested = { route in
            // Le routeur a déjà refermé les surfaces et passé la porte du verrou
            // PIN (#11386) : la conversation se pose, sans seconde porte.
            if case .conversation(let conv) = route {
                placeConversation(conv)
                return true
            }
            if let root = rightPanelRoute, GameNavigationMap.stacks(route, over: root) {
                gameTrail.trail.push(route, over: root)
                return true
            }
            meeshyWithMotion(iPadPanelMotion.token, reduceMotion: reduceMotion) {
                gameTrail.trail = GamePanelTrail()
                rightPanelRoute = route
            }
            return true
        }

        router.detailConversationId = { visibleConversationId }
        router.onPopRequested = {
            if let root = rightPanelRoute, !gameTrail.trail.path(over: root).isEmpty {
                gameTrail.trail.pop()
                return
            }
            meeshyWithMotion(iPadPanelMotion.token, reduceMotion: reduceMotion) {
                if let route = rightPanelRoute {
                    rightPanelRoute = iPadPanelBack.route(poppedFrom: route)
                } else if activeConversation != nil {
                    activeConversation = nil
                }
            }
        }
    }

    /// Reprend la pile de la racine iPhone : son dernier fil dans la colonne, puis les routes qui le recouvraient,
    /// rejouées par le même chemin qu'une ouverture — une page du jeu s'empile sur Progression, comme toujours.
    private func restoreNavigation(_ routes: [Route]) {
        let placement = RootNavigationHandoff.tabletPlacement(of: routes)
        activeConversation = placement.conversation
        placement.panelRoutes.forEach { _ = router.onRouteRequested?($0) }
    }

    private func uninstallRouterCallbacks() {
        router.onRouteRequested = nil
        router.onPopRequested = nil
        router.detailConversationId = nil
    }

    /// Le corps du `.task` de la racine : connexion socket, abonnements,
    /// exécuteur de publication, chargements parallèles — miroir de `RootView`.
    private func startRootServices() async {

        MessageSocketManager.shared.connect()
        statusViewModel.subscribeToSocketEvents()
        // Sans cet appel, le SDK reçoit bien `story:created` mais
        // personne n'est sink'é sur `socialSocket.storyCreated` → la
        // story n'arrive jamais dans `storyGroups`.
        storyViewModel.subscribeToSocketEvents()
        // Même raison, pour le feed : `FeedSocketHandler` est le SEUL
        // écrivain disque des posts, commentaires et réactions.
        // `arm()` est idempotent — jamais désarmé (miroir de RootView).
        await RealtimeRelays.arm()

        Task.detached(priority: .background) {
            guard await cancellableSleep(for: .seconds(5)) else { return }
            await ConversationSyncEngine.shared.cleanupRetentionIfNeeded()
        }

        conversationViewModel.observeSync()

        #if DEBUG
        // Pré-résout à pile courte les métadonnées du 1er rendu de
        // ConversationView (classe de crashs stack-overflow du décodeur
        // Swift sur device Debug — cf. ConversationFirstRenderWarmup).
        ConversationFirstRenderWarmup.run()
        #endif

        // Réponse à un mood : résout/ouvre la DM avec l'auteur et amorce
        // le composer (voir RootView pour l'équivalent iPhone).
        StatusBubbleController.shared.onConfirmedReply = { entry in
            router.navigateToStoryReply(
                .status(statusId: entry.id, authorId: entry.userId,
                        authorName: entry.username, emoji: entry.moodEmoji,
                        content: entry.content, publishedAt: entry.createdAt),
                conversationList: conversationViewModel
            )
        }

        // En conversation, la boule de mood ouvre la page plein écran de
        // l'humeur (#13987) — la même que la notification « nouvelle humeur ».
        StatusBubbleController.shared.onOpenSpotlight = { entry in
            router.push(.moodSpotlight(statusId: entry.id))
        }

        // Republication d'un mood depuis la bulle (hôte racine) —
        // même câblage que RootView.
        StatusBubbleController.shared.onRepublish = { entry in
            republishStatusEntry = entry
        }
        StatusBubbleController.shared.reactionHandler = statusViewModel.reactionHandler

        // Exécuteur de la file de publication des stories. `setExecutor`
        // enregistre AUSSI le `publishHandler` de la file, dans le même
        // appel : sans lui, `StoryPublishQueue.processNext` journalise
        // « No publish handler set, skipping process » et rend la main à
        // chaque passage. Une story publiée depuis un iPad restait donc
        // en file INDÉFINIMENT, sans jamais partir.
        //
        // Ce câblage n'existait que dans `RootView` (iPhone). Il doit
        // vivre dans les DEUX racines, et non dans `MeeshyApp` : le
        // handler doit être posé de façon atomique avec l'exécuteur,
        // sinon le drain se déclenche sur un exécutif nul et brûle le
        // budget de reprise (cf. StoryPublishService.setExecutor).
        StoryPublishService.shared.setExecutor(storyViewModel)

        // Parallélisés comme sur RootView (iPhone) : les 4 chargements
        // sont indépendants — en série, l'écran visible (conversations)
        // attendait derrière stories et statuses.
        // C4b — plancher de version lu au démarrage, best-effort et
        // silencieux (miroir de RootView).
        async let versionFloor: Void = upgradeGate.checkFloor()
        async let storiesLoad: Void = storyViewModel.loadStories()
        async let statusesLoad: Void = statusViewModel.loadStatuses()
        async let conversationsLoad: Void = ConversationListVMOwner.loadAtLaunch(conversationViewModel)
        async let unreadRefresh: Void = notifications.manager.awaitUnreadCount()
        _ = await (storiesLoad, statusesLoad, conversationsLoad, unreadRefresh, versionFloor)
    }

    // MARK: - Left Column

    @ViewBuilder
    private var leftColumn: some View {
        if isConversationOpen {
            iPadConversationList(showFeedButton: true)
        } else {
            FeedView(conversationListViewModel: conversationViewModel)
        }
    }

    // MARK: - Right Column

    @ViewBuilder
    private var rightColumn: some View {
        switch iPadRightColumn.resolve(conversation: activeConversation, panelRoute: rightPanelRoute) {
        case .conversation(let conversation):
            ConversationView(
                conversation: conversation,
                replyContext: router.pendingReplyContext,
                // I-075 — override éphémère, jamais persistant : consommé ici
                // comme `pendingReplyContext` ci-dessus, jamais écrit en
                // préférence.
                forcedReadingMode: router.pendingForcedReadingMode,
                landsOnMessage: router.landsOnMessage(in: conversation.id)
            )
            .reportsConversationViewing(BloodConversationDirectory.shared.noting(conversation))
            .id(conversation.id).avatarPersonIn(conversation: conversation).modifier(ProtectedThreadCover(conversationId: conversation.id))
            .modifier(iPadThreadArrival(router: router))
        case .panel(let route):
            // Vue NOMINALE (#5837) : `NavigationStack` + toolbar + destination
            // entraient sinon dans le type de ce `body` — la branche la plus
            // profonde de la colonne droite.
            iPadRightPanel(
                route: route,
                rightPanelRoute: $rightPanelRoute,
                gamePath: Binding(
                    get: { gameTrail.trail.path(over: route) },
                    set: { gameTrail.trail = GamePanelTrail(root: route, path: $0, previous: gameTrail.trail) }
                ),
                notificationManager: notifications.manager,
                onOpenConversation: openConversation,
                onNotificationTap: handleNotificationTap,
                onPop: { router.pop() }
            )
        case .conversationList:
            iPadConversationList(showFeedButton: false)
        }
    }

    // MARK: - iPad Conversation List (shared between columns)

    @ViewBuilder
    private func iPadConversationList(showFeedButton: Bool) -> some View {
        let feedAction: (() -> Void)? = showFeedButton ? { closePanels() } : nil
        ConversationListView(
            isScrollingDown: $isScrollingDown,
            feedIsVisible: $feedIsVisible,
            onSelect: { conversation in openConversation(conversation) },
            onStoryViewRequest: { userId, _ in
                // Chemin coordinator : la requête porte son uid (l'ancien couple
                // @State uid + `isPresented` présentait le lecteur avec un uid
                // vide — « Story introuvable »). Couvercle unique : #11197.
                storyViewerCoordinator.present(
                    StoryViewerRequest(id: userId, startAtFirstUnviewed: true)
                )
            },
            onNewConversation: { showNewConversation = true },
            iPadNotificationCount: notifications.unreadCount,
            onNotificationsTap: { router.push(.notifications) },
            onSettingsTap: { router.push(.settings) },
            iPadFeedAction: feedAction,
            selectedConversationId: activeConversation?.id
        )
        .navigationBarHidden(true)
    }

}

/// Le ressort UNIQUE de la colonne droite de l'iPad (#18443) : une route du panneau, une conversation posée,
/// un retour ou une fermeture avancent au même rythme.
/// Jeton `travel` de MeeshyMotion, et sa variante réduite sous « Réduire les animations » (#21692).
enum iPadPanelMotion {
    static let token: MeeshyMotionToken = .travel

    static func animation(reduce: Bool) -> Animation? {
        MeeshyMotion.animation(token, reduce: reduce)
    }
}

/// Le fil monté dans la colonne de droite : sans barre, et ce que le routeur gardait pour cette ouverture est consommé.
/// Une seule couche nominale : chaque modificateur posé sur la racine coûte un niveau à toutes ses vues (#5837).
private struct iPadThreadArrival: ViewModifier {
    let router: Router

    func body(content: Content) -> some View {
        content
            .navigationBarHidden(true)
            .onAppear {
                if router.pendingReplyContext != nil { router.pendingReplyContext = nil } // #24171 : une écriture à vide réévalue toute la racine
                if router.pendingForcedReadingMode != nil { router.pendingForcedReadingMode = nil }
            }
    }
}
