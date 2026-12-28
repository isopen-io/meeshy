import SwiftUI
import Combine
import UserNotifications
import MeeshySDK
import MeeshyUI
import os

struct MeeshyApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    let dependencies = DependencyContainer.shared
    @StateObject private var toastManager = FeedbackToastManager.shared
    @StateObject private var pushManager = PushNotificationManager.shared
    @StateObject var deepLinkRouter = DeepLinkRouter.shared
    @StateObject private var theme = ThemeManager.shared
    @StateObject private var a11yPrefs = MeeshyAccessibilityPreferences.shared
    /// La célébration de l'arrivée, au-dessus de la racine connectée.
    @StateObject private var arrivalCelebration = ArrivalCelebrationController.shared
    @AppStorage("hasCompletedOnboarding") private var hasCompletedOnboarding = false
    /// Le splash et sa loi de vie : il tombe dès que la session et la
    /// liste en cache sont prêtes, et à son plafond quoi que fasse le démarrage.
    @StateObject var launchSplash = LaunchSplashController()
    @State var hasCheckedSession = false
    @State private var activeGuestSession: GuestSession?
    /// Le contenu d'un lien ouvert sans session, au-dessus de la connexion.
    @StateObject private var visitorPresenter = VisitorContentPresenter.shared
    @State private var crashReportsToShow: [CrashDiagnostic] = []
    @State private var showCrashSheet = false
    @State private var hasSurfacedCrashReports = false
    @Environment(\.colorScheme) private var colorScheme

    // Kept alive for the process lifetime so the Combine pipeline is never
    // deallocated. A static var on the App struct survives SwiftUI re-evaluations.
    private static var nearCapacityCancellable: AnyCancellable?

    init() {
        // Prisme Linguistique — l'override de langue UI est écrit AVANT
        // `UIApplicationMain`, par `MeeshyLaunch.main()` : le bundle fige sa
        // localisation au lancement, un override tardif ne l'atteindrait pas.

        // Les extensions de notification tournent dans leur propre
        // processus : elles lisent cette langue dans le groupe d'app, et les
        // catégories que l'AppDelegate enregistre juste après aussi.
        UILanguageOverride.publishInterfaceLanguageInBackground()

        // Le mot qui me désigne dans le préfixe d'auteur d'une ligne de liste.
        // Lu APRÈS l'override de `MeeshyLaunch.main()` : c'est lui
        // qui décide dans quelle langue le catalogue va répondre.
        //
        // Le SDK ne lit pas le catalogue de l'app ; il reçoit ce mot une fois,
        // et ses chemins (pont socket, moteur de synchro) le relaient.
        ConversationListAuthor.configureReaderLabel(ConversationListViewModel.youAuthorLabel)
        // La citation d'un avis (appel, arrivée, départ — #17441) se dit dans la
        // langue de l'app : le SDK reçoit nos libellés, il n'en porte aucun.
        QuotedNotice.lend(strings: { ConversationPreviewCatalog.strings() })

        // Sortie de bêta : la clé de la préférence « Activer les bêta » est effacée de l'appareil.
        LentilleFeatureFlag.removeRetiredBetaPreference()
        // L'ancien cache des aperçus de liens restait dans Documents/, donc dans la sauvegarde,
        // tant qu'aucune carte n'était montée : il part dès le lancement (R-6, #12768). Une
        // seule vérification d'existence quand il n'y est plus.
        LinkPreviewStore.removeLegacyBackedUpCache(inDocuments: URL.documentsDirectory)

        // Publier, inviter par e-mail ou créer un lien sans adresse
        // prouvée ouvre la validation, puis la requête repart (`APIClient`).
        EmailVerificationGate.current = EmailVerificationGateController.shared
        SheetKeyboardDismissal.install()

        #if DEBUG
        // Filet de diagnostic dev : capture la stack des SIGSEGV que
        // ReportCrash throttle et que MetricKit tronque (stack overflows du
        // décodeur de métadonnées — cf. ConversationFirstRenderWarmup).
        CrashStackDumper.install()
        #endif

        // Task 1.3 — register the BGProcessingTask identifier BEFORE the
        // scene is created. `BGTaskScheduler.register` MUST run before
        // `application(_:didFinishLaunchingWithOptions:)` returns, which
        // for SwiftUI apps means inside the App initializer. Registering
        // later (e.g. in `.task`) is a programmer error and crashes with
        // a clear "All launch handlers must be registered before
        // application finishes launching" exception. The coordinator
        // submits the request later, when `willTerminate` fires.
        CacheBackgroundFlushTask().register()

        // Wire the "is a call active?" guard into both socket
        // managers. While a call is active, `forceReconnect()` (token rotation,
        // re-auth, lifecycle) is suppressed so the realtime socket carrying the
        // WebRTC signaling is never torn down mid-call (which strands the call on
        // "connecting" + leaves a phantom). The closure reads a thread-safe
        // nonisolated flag — the SDK stays call-agnostic (SDK purity).
        MessageSocketManager.shared.isCallActiveGuard = { CallManager.isCallActiveFlag }
        SocialSocketManager.shared.isCallActiveGuard = { CallManager.isCallActiveFlag }

        Self.installOfflineQueueNearCapacityToast()

        // Arrière-plan, retour et ouverture/fermeture de session : une fois par
        // transition de l'APPLICATION, même quand l'iPad a fermé la fenêtre
        // principale (`AppLifecycleHooks`).
        Self.installApplicationLifecycleHooks()
    }

    // Surface a one-shot toast when the offline outbox reaches 80% of its
    // 500-item capacity. removeDuplicates() in nearCapacityPublisher ensures
    // the toast fires exactly once per true→false→true crossing, not on
    // every new enqueue while near capacity.
    //
    // Le saut sur le main PRÉCÈDE le filter : `OfflineQueue` est un actor
    // et émet depuis son exécuteur. Une fermeture écrite ici est isolée au
    // MainActor ; reçue hors du main, elle trappe
    // (`_dispatch_assert_queue_fail`) — même forme que le plantage
    // TestFlight 1915/1916. Garde : OffMainCombineHopSourceGuardTests.
    private static func installOfflineQueueNearCapacityToast() {
        Self.nearCapacityCancellable = OfflineQueue.shared.nearCapacityPublisher
            .receive(on: DispatchQueue.main)
            .filter { $0 }
            .sink { _ in
                Task { @MainActor in
                    FeedbackToastManager.shared.showError(
                        String(localized: "offline.queue.near_capacity",
                               defaultValue: "File d'envoi presque pleine — reconnectez-vous pour vider la file.",
                               bundle: .main)
                    )
                }
            }
    }

    /// L'aperçu DEBUG de l'onboarding REMPLACE l'écran de connexion au lieu de
    /// s'y superposer : un frère de `ZStack` est proposé la taille du plus
    /// grand, et `LoginView` en arabe sur iPhone SE en annonce 666 pour 647 —
    /// le calque débordait alors de 19 pt, coupant son bouton au bord.
    /// Le catalogue du kit le remplace aussi, et aucun des deux n'est recouvert
    /// par l'accueil plein écran : sans compte, il recouvrait le catalogue une
    /// demi-seconde après son apparition (#17397).
    private static var debugPreviewReplacesLogin: Bool {
        #if DEBUG
        OnboardingPreviewLaunch.isActive || KitCatalogLaunch.isActive || ComposerBarPreviewLaunch.isActive
        #else
        false
        #endif
    }

    /// Les scènes ne reçoivent que des fonctions `nonisolated` (#11167) : sous iOS 27, le rendu asynchrone de
    /// SwiftUI peut redemander le contenu d'une fenêtre hors du fil principal, et une fermeture héritant du main
    /// actor y trappait à son entrée (SIGTRAP, `closure #1 in MeeshyApp.body.getter`). Le contenu est construit
    /// ici, sur le fil principal ; la scène ne fait que le relire.
    var body: some Scene {
        WindowGroup(content: PrebuiltSceneContent(mainWindow).make)
            .commands(content: PrebuiltSceneContent(MeeshyCommands()).make)
        detachedWindows
    }

    @ViewBuilder
    private var mainWindow: some View {
        let inputs = rootInputs
        MainWindowGate {
        SystemThemeDetector {
            AppRootGate { session, commands in
                RootScene(
                    session: session,
                    commands: commands,
                    state: inputs.scene,
                    actions: RootSceneActions(
                        onLoginAppear: { deepLinkRouter.discardPendingCallRequest() },
                        onSkipCelebration: { arrivalCelebration.dismiss() },
                        holdSplashUntilCeiling: { await launchSplash.holdUntilCeiling() }
                    )
                )
                .modifier(GuestSessionCover(
                    guest: inputs.activeGuestSession,
                    isAuthenticated: session.isAuthenticated,
                    actions: guestSessionCoverActions
                ))
                .onReceive(NotificationCenter.default.publisher(for: .meeshyGuestSessionEnded).receive(on: DispatchQueue.main)) { endGuestSession($0) }
                .visitorContentCover(
                    presenter: visitorPresenter,
                    isEligible: RootPresentationRules.visitorContentIsEligible(
                        isAuthenticated: session.isAuthenticated,
                        hasGuestSession: inputs.activeGuestSession != nil,
                        splashPhase: inputs.splashPhase
                    )
                )
                .fullScreenCover(isPresented: .init(
                    get: {
                        RootPresentationRules.showsOnboarding(
                            hasCompletedOnboarding: inputs.hasCompletedOnboarding,
                            isAuthenticated: session.isAuthenticated,
                            splashPhase: inputs.splashPhase,
                            hasGuestSession: inputs.activeGuestSession != nil,
                            hasVisitorRequest: inputs.hasVisitorRequest,
                            previewReplacesLogin: Self.debugPreviewReplacesLogin
                        )
                    },
                    set: { _ in }
                )) {
                    WelcomeView(hasCompletedOnboarding: $hasCompletedOnboarding)
                }
                .modifier(OverlayHost(crashReports: inputs.crashReports, isCrashSheetPresented: $showCrashSheet))
                .environmentObject(AuthManager.shared)
                .environmentObject(deepLinkRouter)
                .meeshyMotionRoot()
                .meeshyHardwareKeyboardHost()
                .environment(\.meeshyForceReduceMotion, a11yPrefs.reduceMotion)
                .meeshyThemeRoot(theme)
                .modifier(ExternalEntryHandlers(dispatcher: LiveExternalEntryDispatcher(router: deepLinkRouter)))
                .task { await runLaunchSequence() }
                .adaptiveOnChange(of: session.isAuthenticated) { _, isAuth in
                    if isAuth { activeGuestSession = nil }
                }
                .adaptiveOnChange(of: deepLinkRouter.pendingDeepLink) { _, link in
                    handleGuestDeepLink(link)
                }
                .adaptiveOnChange(of: deepLinkRouter.requestedGuestJoin) { _, identifier in
                    openRequestedGuestJoin(identifier)
                }
                .adaptiveOnChange(of: deepLinkRouter.requestedWorldEntry) { _, entry in
                    openRequestedWorldEntry(entry)
                }
                .adaptiveOnChange(of: session.systemLanguage) { _, newLanguage in
                    UILanguageOverride.cache(from: newLanguage)
                    UILanguageOverride.refreshNotificationLanguage()
                }
            }
        }
        }
        .publishingSceneWindowSize()
    }

    @SceneBuilder
    private var detachedWindows: some Scene {
        // Les fenêtres DÉTACHÉES (iPad) : une conversation, ou le fil de réels, à côté de la fenêtre principale.
        WindowGroup(
            id: DetachedWindowOpener.sceneId,
            for: DetachedWindowContent.self,
            content: DetachedWindowScene(decoration: DetachedWindowDecoration(
                reduceMotion: a11yPrefs.reduceMotion,
                deepLinkRouter: deepLinkRouter,
                theme: theme
            )).make
        )
        .handlesExternalEvents(matching: [DetachedWindowOpener.activityIdentifier])
    }

    private var rootInputs: RootInputs {
        RootInputs(
            hasCheckedSession: hasCheckedSession,
            activeGuestSession: activeGuestSession,
            splashPhase: launchSplash.phase,
            isCelebrating: arrivalCelebration.isShowing,
            pendingDeepLink: deepLinkRouter.pendingDeepLink,
            hasCompletedOnboarding: hasCompletedOnboarding,
            hasVisitorRequest: visitorPresenter.request != nil,
            crashReports: crashReportsToShow,
            previewReplacesLogin: Self.debugPreviewReplacesLogin
        )
    }

    private var guestSessionCoverActions: GuestSessionCoverActions {
        GuestSessionCoverActions(
            dismiss: { dismissGuestSession() },
            sessionCreated: { guest, context in
                if !AnonymousSessionStore.save(context) {
                    toastManager.showError(String(localized: "guest.session.save.error", defaultValue: "Impossible d'enregistrer la session", bundle: .main))
                }
                activeGuestSession = GuestSession(
                    identifier: guest.identifier,
                    context: context,
                    isDeliberate: guest.isDeliberate,
                    origin: guest.origin
                )
            },
            accountRequested: { guest, entry in
                deepLinkRouter.requestAccount(entry, forShareLink: guest.identifier)
                dismissGuestSession()
            },
            newLink: { guest, identifier in
                activeGuestSession = GuestSession(
                    identifier: identifier,
                    context: AnonymousSessionStore.load(linkId: identifier),
                    isDeliberate: guest.isDeliberate
                )
            }
        )
    }

    private func openRequestedGuestJoin(_ identifier: String?) {
        guard let identifier else { return }
        deepLinkRouter.requestedGuestJoin = nil
        activeGuestSession = GuestSession(
            identifier: identifier,
            context: AnonymousSessionStore.load(linkId: identifier),
            isDeliberate: true
        )
    }

    private func openRequestedWorldEntry(_ entry: WorldEntry?) {
        guard let entry else { return }
        deepLinkRouter.requestedWorldEntry = nil
        activeGuestSession = GuestSession(
            identifier: entry.shareLinkIdentifier,
            context: AnonymousSessionStore.load(linkId: entry.shareLinkIdentifier),
            origin: .world(entry)
        )
    }

    // MARK: - Test seam (DEBUG)

    /// Reproduces the `.background` branch of `adaptiveOnChange(of: scenePhase)`
    /// in a testable, static form. Kept aligned with the production handler:
    /// when the conversation audio coordinator is actively playing we do NOT
    /// tear down the shared `AVAudioSession`, so iOS keeps streaming the
    /// engine in background under the `UIBackgroundModes: audio` declaration.
    static func handleScenePhaseForTesting(_ newPhase: ScenePhase) async {
        switch newPhase {
        case .background:
            if !ConversationAudioCoordinator.sharedForTesting.isPlaying {
                // `deactivateForBackground()` owns the `deactivateCount` probe
                // increment (post `callActive` guard) — do NOT pre-count here or
                // a single background transition double-counts.
                await MediaSessionCoordinator.shared.deactivateForBackground()
            }
        default:
            break
        }
    }

    // MARK: - Push Notifications

    /// Un RELAIS vers le site unique (`PushPermissionPrompt`), jamais une
    /// seconde copie : le fil d'envoi la déclenche aussi. Au démarrage
    /// à froid, le report de l'inscription et la carte 5 de l'onboarding
    /// passent d'abord.
    func requestPushPermissionIfNeeded() async {
        await PushPermissionPrompt.onColdStart(request: { await PushPermissionPrompt.requestIfNeeded(using: pushManager) })
    }

    /// VoIP registration must run unconditionally, before the notification-
    /// permission request. PushKit needs no user permission at all, but
    /// `requestPushPermission` awaits the system permission alert, which can
    /// stay on screen indefinitely if the user backgrounds the app instead
    /// of dismissing it. Sequencing it first previously left `PKPushRegistry`
    /// uncreated — and no VoIP token registered with the backend — for as
    /// long as that alert was pending, silently dropping any call placed to
    /// the device in that window (most commonly right after a fresh install).
    static func runPushBootstrapSequence(
        voipRegister: () -> Void,
        requestPushPermission: () async -> Void
    ) async {
        voipRegister()
        await requestPushPermission()
    }

    // MARK: - Crash Diagnostics Surfacing

    /// Drains the queue of crash/hang reports captured since the last
    /// foreground and shows a single toast describing the most recent one.
    /// Each report is also logged via `Logger.crash` (subsystem `me.meeshy.app`
    /// / category `crash`) as its summary and size only: the raw MetricKit
    /// JSON weighs up to 10 MB and is shared in full from `CrashReportSheet`
    /// (#22106).
    func surfacePendingCrashReports() {
        guard !hasSurfacedCrashReports else { return }
        hasSurfacedCrashReports = true

        let reports = CrashDiagnosticsManager.shared.consumePending()
        guard let mostRecent = reports.first else { return }

        for report in reports {
            let when = WireDate.string(from: report.timestamp)
            Logger.crash.error("""
                [\(report.kind.rawValue, privacy: .public)] \
                \(when, privacy: .public) — \
                \(report.summary, privacy: .public) \
                (\(report.details.utf8.count, privacy: .public) octets)
                """)
        }

        crashReportsToShow = reports

        let kindLabel = mostRecent.kind.localizedLabel
        let extra = reports.count > 1 ? " (+\(reports.count - 1))" : ""
        toastManager.show(
            String(
                format: String(
                    localized: "crash.toast.previous",
                    defaultValue: "%1$@ précédent%2$@ : %3$@",
                    bundle: .main
                ),
                kindLabel, extra, mostRecent.summary
            ),
            type: .info
        ) { [self] in
            showCrashSheet = true
        }
    }

    // MARK: - Guest Session Lifecycle

    private func dismissGuestSession() {
        if let ctx = activeGuestSession?.context {
            Task { try? await ShareLinkService.shared.leaveAnonymousSession(sessionToken: ctx.sessionToken) }
        }
        if let id = activeGuestSession?.identifier {
            AnonymousSessionStore.delete(linkId: id)
        }
        activeGuestSession = nil
    }

    /// La passerelle a terminé la session (lien échu, accès retiré) :
    /// l'appareil l'oublie (trousseau, jeton, socket et ses reconnexions) et
    /// le fil laisse place à l'écran qui le dit.
    private func endGuestSession(_ notification: Notification) {
        guard let session = activeGuestSession, let end = GuestSessionEnd(notification: notification),
              session.isEnded(byRefusedToken: GuestSessionEnd.refusedSessionToken(in: notification)) else { return }
        session.storedSessionKeys.forEach { AnonymousSessionStore.delete(linkId: $0) }
        APIClient.shared.anonymousSessionToken = nil
        MessageSocketManager.shared.disconnect()
        activeGuestSession = session.ended(by: end)
    }

    // MARK: - Guest Deep Link (handles join/chat links when not authenticated)

    func handleGuestDeepLink(_ link: DeepLink?) {
        guard let link else { return }
        // Hold the link until the session check finishes. Otherwise an
        // incoming join/chat link would activate a guest session BEFORE
        // `checkExistingSession` flips `isAuthenticated` to true, leaving
        // the user stranded in an anonymous flow even though they have a
        // valid token. The `.task` block below re-invokes this method
        // after `hasCheckedSession = true`, so the link survives in
        // `deepLinkRouter.pendingDeepLink` and is processed then.
        guard hasCheckedSession else { return }
        guard !AuthManager.shared.isAuthenticated else { return }
        switch link {
        case .joinLink(let id), .chatLink(let id):
            activeGuestSession = GuestSession(identifier: id, context: AnonymousSessionStore.load(linkId: id))
            deepLinkRouter.consumePendingDeepLink()
        case .magicLink, .emailVerificationLink:
            // Cold-launch Universal Link sign-in link. `AppDelegate
            // .application(_:continue:)` set `pendingDeepLink = .magicLink`
            // before any view mounted, and `RootView` (the warm consumer)
            // never mounts while unauthenticated — so this is the ONLY place
            // a cold-launch magic link gets validated. Consume first so the
            // `.task` + `.onChange` callers don't double-fire the request.
            deepLinkRouter.consumePendingDeepLink()
            if let signIn = SignInLink(link) {
                Task { await SignInLinkOpener.open(signIn) }
            }
        case .externalLink(let url):
            // `/l/<token>` de cible EXTERNAL reçu SANS compte : `RootView` n'est
            // pas monté, donc personne d'autre ne l'ouvrirait. Le lien vise le
            // web ouvert — aucune session n'est requise pour le suivre.
            deepLinkRouter.consumePendingDeepLink()
            UIApplication.shared.open(url)
        default:
            // Une publication ou un réel s'affiche au visiteur, SANS
            // consommer le lien : il s'ouvrira encore après la connexion.
            visitorPresenter.present(link)
        }
    }
}

// MARK: - Detached window scene (#11167)

/// Le contenu d'une fenêtre détachée, sans fermeture isolée : la scène appelle `make` (non isolée) avec la
/// liaison de la fenêtre ; la décoration a été construite par le `body` de l'`App`, sur le fil principal.
nonisolated struct DetachedWindowScene {
    let decoration: DetachedWindowDecoration

    func make(_ content: Binding<DetachedWindowContent?>) -> ModifiedContent<DetachedWindowSlot, DetachedWindowDecoration> {
        DetachedWindowSlot(content: content.wrappedValue).modifier(decoration)
    }
}

nonisolated struct DetachedWindowSlot: View {
    let content: DetachedWindowContent?

    @MainActor var body: some View {
        DetachedWindowView(content: content)
    }
}

/// Mêmes barrière d'âge, préférence d'animation, routeur et thème que la fenêtre principale.
struct DetachedWindowDecoration: ViewModifier {
    let reduceMotion: Bool
    let deepLinkRouter: DeepLinkRouter
    let theme: ThemeManager

    func body(content: Content) -> some View {
        content
            .environment(\.mentionContactsProvider, MentionContactsAudienceBridge())
            .feedbackToastOverlay()
            .ageGateOverlay()
            .meeshyMotionRoot()
            .environment(\.meeshyForceReduceMotion, reduceMotion)
            .environmentObject(AuthManager.shared)
            .environmentObject(deepLinkRouter)
            .meeshyThemeRoot(theme)
            .publishingSceneWindowSize()
    }
}

// MARK: - System Theme Detector
// Sits OUTSIDE preferredColorScheme to always see the real system colorScheme
struct SystemThemeDetector<Content: View>: View {
    @Environment(\.colorScheme) private var systemScheme
    let content: () -> Content

    init(@ViewBuilder content: @escaping () -> Content) {
        self.content = content
    }

    var body: some View {
        content()
            .adaptiveOnChange(of: systemScheme) { _, newScheme in
                ThemeManager.shared.syncWithSystem(newScheme)
            }
            .onAppear {
                ThemeManager.shared.syncWithSystem(systemScheme)
            }
    }
}

// MARK: - Profile sheet environment

struct ProfileSheetEnvironment: ViewModifier {
    /// « Sa Légende » dans la Vitrine d'un membre — et nulle part ailleurs, ni sur sa bannière (#19773) : ce que SA
    /// visibilité autorise, rien sinon. « En direct » dès Proche (#19416). Le chargeur de profil (cache, conversations partagées) est posé au même endroit : une seule
    /// injection, toutes les feuilles de profil la reçoivent.
    /// La connectivité que la fiche lit pour « Parler » hors ligne (#18857) : le moniteur réseau de l'app, pas le
    /// dernier chargement de la fiche.
    @ObservedObject private var network = NetworkMonitor.shared

    func body(content: Content) -> some View {
        content
            .environment(\.profileNetworkIsOffline, network.isOffline)
            .environment(\.profileGameSection, ProfileGameSection(
                card: { userId, tint in ProfileSlot.view(.gameCard, userId: userId, displayName: "", tint: tint) }
            ))
            .environment(\.profileLiveSection, ProfileLiveSection { request in
                ProfileSlot.view(.live, userId: request.userId, displayName: request.displayName, liveRequest: request)
            })
            .environment(\.profileRelationSection, ProfileRelationSection { userId, displayName, standing, tint in
                ProfileSlot.view(.relation, userId: userId, displayName: displayName, standing: standing, tint: tint)
            })
            .environment(\.profileRelationPill, ProfileRelationPill { userId, displayName, standing in
                ProfileSlot.view(.pill, userId: userId, displayName: displayName, standing: standing)
            })
            // La voix du talkie autour du grand avatar de la fiche, son compteur dessous quand c'est moi qui parle (#20531).
            .environment(\.profileHeroVoice, TalkieProfileHeroVoice.shared)
            .environment(\.profileActionsParts, ProfileActionsParts { part, request in
                ProfileSlot.view(.actions, userId: request.userId, displayName: request.displayName,
                                 liveRequest: request, actionsPart: part)
            })
            .environment(\.profileLocationMap, ProfileLocationMap(
                isOffered: { userId in ProfileWhereCard.isShown(for: userId) },
                offeredChanges: { userId in ProfileWhereCard.offeredChanges(for: userId) },
                destination: { request in
                    ProfileSlot.view(.locationMap, userId: request.userId, displayName: request.displayName,
                                     mapRequest: request)
                },
                preview: { request, openMap in
                    ProfileSlot.view(.whereTheyAre, userId: request.userId, displayName: request.displayName,
                                     openMap: openMap)
                }
            ))
            .environment(\.profileUnavailableExits, ProfileUnavailableExits(
                scanner: { onOpened in ProfileSlot.view(.scanner, userId: "", displayName: "", onOpened: onOpened) }
            ))
            .environment(\.profileSendSheet, ProfileSendHost.sheet)
            .environment(\.profileCommunityDoor, ProfileCommunityDoor(
                open: { id in DeepLinkRouter.shared.pendingDeepLink = .community(id: id) },
                join: { id in (try? await CommunityService.shared.join(communityId: id))?.isJoined == true }
            ))
            .environment(\.profileLoading, LiveProfileLoading())
            .environment(\.avatarListeningSource, ListeningCenter.shared.source)
            .environment(\.conversationPeekSource, PresenceManager.shared.peekers.source)
            // La batterie de la personne, en icône à côté du grand avatar de sa fiche (#20178) : rien hors épisode.
            .environment(\.profileHeroBattery, ProfileHeroBattery(states: BatteryLiveState.stream(of:),
                                                                  describe: BatteryLiveState.signal(for:)))
    }
}

/// Les emplacements opaques de la fiche de profil, effacés en UN seul point : le jeu sur la bannière et le cercle à la
/// place de « Connectés » (#13940), la pilule du cercle commun sous le nom (#18870), la voix du talkie autour de
/// l'avatar et son compteur (#20531). Le cercle se reconstruit à chaque membre (`.id`) : la fiche garde ses vues d'un
/// membre à l'autre, et le niveau du précédent ne doit jamais se peindre sous le nom du suivant.
enum ProfileSlot {
    case relation, pill, locationMap, whereTheyAre, scanner, gameCard, live, actions, send, voiceBubble, voiceClock

    static func view(_ slot: ProfileSlot, userId: String, displayName: String,
                     standing: Binding<ProfileRelationStanding> = .constant(.unresolved),
                     mapRequest: ProfileLocationMapRequest? = nil, openMap: (() -> Void)? = nil,
                     onOpened: (() -> Void)? = nil, tint: Color? = nil,
                     liveRequest: ProfileLiveRequest? = nil, actionsPart: ProfileActionsPart? = nil,
                     send: ProfileSendHost? = nil, voice: TalkieBubbleGeometry? = nil) -> AnyView {
        AnyView(ProfileSlotContent(slot: slot, userId: userId, displayName: displayName, standing: standing,
                                   mapRequest: mapRequest, openMap: openMap, onOpened: onOpened, tint: tint,
                                   liveRequest: liveRequest, actionsPart: actionsPart, send: send, voice: voice))
    }
}

private struct ProfileSlotContent: View {
    let slot: ProfileSlot
    let userId: String
    let displayName: String
    @Binding var standing: ProfileRelationStanding
    let mapRequest: ProfileLocationMapRequest?
    let openMap: (() -> Void)?
    let onOpened: (() -> Void)?
    /// L'accent remis par la fiche ; `nil` quand elle n'en remet aucun (le cercle reprend alors sa propre couleur).
    let tint: Color?
    let liveRequest: ProfileLiveRequest?
    let actionsPart: ProfileActionsPart?
    let send: ProfileSendHost?
    let voice: TalkieBubbleGeometry?

    var body: some View {
        switch slot {
        case .relation:
            ProfileCircleSection(userId: userId, displayName: displayName, standing: $standing, tint: tint)
                .id(userId)
        case .pill:
            ProfileRelationPillView(userId: userId, displayName: displayName, standing: $standing)
                .id(userId)
        case .locationMap:
            UnifiedMapPersonDoor(userId: userId, displayName: displayName,
                                 onWrite: mapRequest?.onWrite, onCall: mapRequest?.onCall,
                                 profile: mapRequest?.profile)
        case .whereTheyAre:
            ProfileWhereCard(userId: userId, displayName: displayName, openMap: openMap ?? {})
        case .scanner:
            ProfileQRScannerSheet(onOpened: onOpened ?? {})
        case .gameCard:
            GameProfileBoardSource(userId: userId, tint: tint ?? .clear)
                .id(userId)
        case .live:
            if let liveRequest {
                ProfileLiveSource(request: liveRequest)
                    .id(userId)
            }
        case .actions:
            if let liveRequest, let actionsPart {
                ProfileActionsPartContent(part: actionsPart, request: liveRequest)
            }
        case .send:
            if let send { send }
        case .voiceBubble:
            if let voice { TalkieVoiceBubble(userId: userId, geometry: voice) }
        case .voiceClock:
            TalkieVoiceClock(userId: userId)
        }
    }
}
