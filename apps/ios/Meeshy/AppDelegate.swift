import UIKit
@preconcurrency import UserNotifications
import FirebaseCore
import FirebaseCrashlytics
import MeeshySDK
import MeeshyUI
import os

private let logger = MeeshyLog.logger(.push)

class AppDelegate: NSObject, UIApplicationDelegate {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}

    /// #17442 — le bouton « Arrêter » de l'alarme d'un Bring s'exécute dans l'app, parfois lancée en arrière-plan pour
    /// lui : le branchement se pose à la construction du délégué, avant tout lancement.
    private let bringAlarmStopBinding: Void = BringAlarmStopRouter.handler = { BringCenter.shared.stop(bringId: $0) }
    /// #23276 : la capacité `identity-ref` s'annonce (ou non) à la naissance du délégué, avant toute requête de l'app.
    private let identityRefAnnouncement: Void = IdentityRefAnnouncement.apply()

    /// Un réveil en arrière-plan (push silencieux, app tuée) ne passe jamais par
    /// `checkExistingSession` : `APIClient` n'a pas de jeton alors que le
    /// Keychain en tient un valide. Le jeton de la session restaurée l'amorce ;
    /// un jeton déjà posé n'est pas remplacé par un nil.
    @MainActor
    static func primeAPITokenFromSession() {
        guard let token = AuthManager.shared.authToken else { return }
        APIClient.shared.authToken = token
    }

    // MARK: - Application Lifecycle

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        // Configure Firebase synchronously before anything else so Crashlytics
        // installs its NSExceptionHandler and signal handlers BEFORE we wire
        // up our own. CrashDiagnosticsManager captures whatever handler is
        // currently installed as `previousExceptionHandler` and chains to it
        // — meaning any NSException that reaches us will also be forwarded
        // to Crashlytics. Returns a `CrashReporting` we hand to the manager
        // so MetricKit diagnostics also reach the Crashlytics dashboard
        // (those don't trigger the live signal handlers since they're
        // delivered at next launch from the OS).
        let crashReporter = Self.bootCrashReporting()

        // Les copies brutes que le composeur, la bande récente et les retouches posent dans `tmp` ne sont
        // retirées par personne quand la publication n'aboutit pas : une semaine plus tard, elles partent.
        Task.detached(priority: .background) { TemporaryMediaSweeper.sweep() }

        // Install the crash & hang observer first so any crash that happens
        // during the rest of `didFinishLaunching` (or at any later point in
        // this session) is captured. MetricKit also delivers diagnostics
        // recorded during *previous* sessions here.
        //
        // P3 wire-up (Sprint 4):
        // - `MeeshyMetricsSubscriber.shared.register()` attaches to
        //   `MXMetricManager` so the `MXSignpostMetric` entries produced by
        //   `TimelineSignposter` are aggregated into the rolling 24h window.
        //   Without this call the docstring promise of "automatic
        //   aggregation" is vacuous: the signposts appear in Instruments
        //   but no payload ever lands. It is `@MainActor`-isolated and
        //   idempotent — safe to invoke alongside the crash observer install
        //   in the same MainActor hop.
        Task { @MainActor in
            CrashDiagnosticsManager.shared.install(crashReporter: crashReporter)
            ProtectedContentSnapshotVeil.shared.install()
            ContentCaptureReporter.shared.install() // #9617 — une capture d'un contenu qui disparaît s'annonce
            SocialEventsV2Reporter.installHub() // #10499 — les événements v2 émis par le SDK rejoignent la file de l'app
            SceneContentCards.provider = SceneContentCardProvider.shared // #26806 — la scène montre la carte des publications citées
            AnalyticsConsentStanding.installOnCountingBatches() // #10552 — le lot de comptage déclare le même consentement que le lot v2
            DeletedAccountRetirement.shared.install() // #10482 — un compte supprimé quitte l'appareil, avec son jeu
            MeeshyMetricsSubscriber.shared.register()
            AnalyticsManager.shared.syncCollectionState()
            // P1.5 — surface DependencyContainer boot diagnostics now that
            // the crash reporter is wired: a corrupted SQLite file no longer
            // crashes the container, but its recovery must be reported.
            Self.reportDependencyContainerDiagnostics(
                DependencyContainer.shared.initDiagnostics,
                reporter: crashReporter
            )
        }

        UNUserNotificationCenter.current().delegate = self
        Self.scheduleNotificationCategoriesRegistration()
        BackgroundTaskManager.shared.registerTasks()

        // VoIP push registration MUST happen unconditionally, on every
        // process launch (including background launches iOS triggers to
        // deliver a VoIP push itself), per Apple's PushKit contract —
        // PKPushRegistry has to exist with its delegate wired before a VoIP
        // push can even reach `didReceiveIncomingPushWith`, let alone report
        // it to CallKit in time. This used to live ONLY inside a SwiftUI
        // `.task` gated on `authManager.isAuthenticated` (MeeshyApp.swift) —
        // on a fresh install (not yet logged in) the registry was never
        // created at all, and even once logged in, a `.task` isn't a
        // reliable place for launch-time OS contracts. `register()` is
        // idempotent (no-ops if already registered), so this is safe
        // alongside the existing call in MeeshyApp.swift's push bootstrap.
        //
        // Called DIRECTLY, not `Task { @MainActor in }` — this method is
        // itself @MainActor-isolated (SWIFT_DEFAULT_ACTOR_ISOLATION, same
        // as the `BackgroundTaskManager.shared.registerTasks()` call two
        // lines above), so wrapping in a Task only defers `register()` to
        // a later run-loop turn instead of running inline. That deferral
        // reopens exactly the race this call was moved into AppDelegate to
        // close: a VoIP push delivered immediately at launch could still
        // reach the OS before `PKPushRegistry` exists. Regression:
        // `AppInitWireupTests.test_app_init_registersVoIPPushSynchronously`.
        VoIPPushManager.shared.register()

        // Masquer le spinner natif d'iOS pour les pull-to-refresh
        // SwiftUI `.refreshable`. `.tint(.clear)` au site d'utilisation
        // ne suffit pas sur iOS 17+ — l'UIRefreshControl sous-jacent
        // garde sa couleur systeme par defaut. En forcant tintColor
        // = .clear AU NIVEAU de l'appearance proxy, le ProgressView
        // natif est totalement invisible et seul notre `MeeshyPullIndicator`
        // brand est visible pendant le refresh.
        UIRefreshControl.appearance().tintColor = .clear

        // NotificationCoordinator (unread/badge) and the HealthKit fall observer (#18748, woken in background) are
        // wired at launch, before any view is in the hierarchy. The explicit hop is needed since the delegate
        // method's isolation is inferred from UIKit preconcurrency annotations.
        Task { @MainActor in
            NotificationCoordinator.shared.widgetSink = WidgetDataManager.shared
            NotificationCoordinator.shared.start()
            FallDetectionCenter.start()
        }

        return true
    }

    func application(
        _ application: UIApplication,
        supportedInterfaceOrientationsFor window: UIWindow?
    ) -> UIInterfaceOrientationMask {
        OrientationManager.shared.orientationLock
    }

    // MARK: - Remote Notifications

    func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        Task { @MainActor in
            PushNotificationManager.shared.registerDeviceToken(deviceToken)
        }
    }

    func application(
        _ application: UIApplication,
        didFailToRegisterForRemoteNotificationsWithError error: Error
    ) {
        Task { @MainActor in
            PushNotificationManager.shared.handleRegistrationError(error)
        }
    }

    /// Silent / content-available push: refresh unread counts + widgets without UI.
    ///
    /// Previously this handler fired `completionHandler(.newData)` synchronously
    /// before the async work finished, letting iOS freeze the process mid-flight
    /// and leaving caches + badges stale. We now guard the full flow under a
    /// `beginBackgroundTask` umbrella and only call the completion handler when
    /// every subtask is done (or the OS budget is exhausted). This also gives
    /// us a deterministic place to emit the delivery receipt (double-check
    /// cursor) so the sender sees their message as "received" even when the
    /// recipient never foregrounds the app.
    /// #13142 — le réveil d'un signal chiffré de bout en bout : un push opaque, le
    /// même pour tout signal, qui ne nomme ni le signal ni la conversation.
    /// L'appareil relit ses enveloppes et applique les signaux reçus.
    private static func handledEndToEndWake(
        _ userInfo: [AnyHashable: Any], completionHandler: @escaping (UIBackgroundFetchResult) -> Void
    ) -> Bool {
        guard (userInfo["type"] as? String) == EndToEndSessionBridge.wakePushType else { return false }
        Task { @MainActor in
            primeAPITokenFromSession()
            await EndToEndSessionBridge.shared.wake()
            completionHandler(.newData)
        }
        return true
    }

    func application(
        _ application: UIApplication,
        didReceiveRemoteNotification userInfo: [AnyHashable: Any],
        fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
    ) {
        // Sonnerie fantôme — le gateway envoie une push background `call_cancel`
        // quand l'appel se termine sans avoir été décroché : si CallKit sonne
        // encore pour ce callId (socket jamais monté, le fanout call:ended ne
        // nous a pas atteints), on coupe. Gardes FSM dans CallManager — un
        // cancel tardif ne touche jamais un appel décroché.
        if (userInfo["type"] as? String) == "call_cancel",
           let cancelCallId = userInfo["callId"] as? String, !cancelCallId.isEmpty {
            Logger.network.info("call_cancel silent push received (callId=\(cancelCallId, privacy: .public))")
            Task { @MainActor in
                CallManager.shared.incomingRing.endRingingFromCancellation(callId: cancelCallId)
                completionHandler(.noData)
            }
            return
        }
        if Self.handledEndToEndWake(userInfo, completionHandler: completionHandler) || BatteryCenter.handledPullWake(userInfo, completionHandler: completionHandler) || PhoneReachabilityCenter.handledProbeWake(userInfo, completionHandler: completionHandler) || FallDetectionCenter.handledClearingWake(userInfo, completionHandler: completionHandler) { return }
        // Multi-device : un autre appareil du compte a décroché — pendant
        // socketless de `call:already-answered` (voir sendCallCancellationPushes
        // côté gateway pour le rationale réseau). Le device qui a décroché
        // reçoit aussi cette push et l'ignore par garde FSM.
        if (userInfo["type"] as? String) == "call_answered_elsewhere",
           let answeredCallId = userInfo["callId"] as? String, !answeredCallId.isEmpty {
            Logger.network.info("call_answered_elsewhere silent push received (callId=\(answeredCallId, privacy: .public))")
            Task { @MainActor in
                CallManager.shared.incomingRing.endRingingAnsweredElsewhere(callId: answeredCallId)
                completionHandler(.noData)
            }
            return
        }

        // Révocation (features 4/5) : le gateway retire une notification déjà
        // poussée (message supprimé, demande d'ami annulée, effacée depuis un
        // autre appareil) par un push de contrôle silencieux. Ce canal est
        // précisément celui qu'emprunte l'app quand le socket n'est PAS là
        // (arrière-plan) : il doit donc faire les QUATRE choses que fait le
        // socket `notification:deleted` app ouverte — bannière, cache,
        // compteur ET badge de la cloche — pas seulement la bannière (#3894).
        // Mêmes atomes que le socket : `NotificationActionHandler.revokeDeliveredBanners`
        // (bannière) et `NotificationToastManager.applyServerRevocation`
        // (cache + compteur/badge — ce push ne porte aucun compteur, donc
        // cette méthode le redemande elle-même, comme `delete()` le fait déjà
        // pour le geste local équivalent). On termine en `.noData` une fois
        // les DEUX retraits effectués (le centre de notifications répond en
        // asynchrone : compléter avant, c'est laisser iOS suspendre le
        // processus avec la bannière encore affichée).
        if let revocation = NotificationRevocationPayload(userInfo: userInfo) {
            Logger.network.info("notification_revoked silent push received (count=\(revocation.notificationIds.count, privacy: .public))")
            Task { @MainActor in
                // Même amorce que `NotificationActionHandler.handle()` : un
                // cold-launch en arrière-plan ne passe jamais par
                // `checkExistingSession`, donc `APIClient.shared.authToken`
                // reste nil malgré un jeton Keychain valide — et
                // `applyServerRevocation` en a besoin pour son GET
                // `/notifications/unread-count`.
                Self.primeAPITokenFromSession()
                await NotificationActionHandler.shared.revokeDeliveredBanners(notificationIds: revocation.notificationIds)
                await NotificationToastManager.shared.applyServerRevocation(notificationIds: revocation.notificationIds)
                completionHandler(.noData)
            }
            return
        }

        // Le gateway sérialise `unreadCount` en STRING dans `data` — le cast
        // `as? Int` échouait toujours et le compteur de la cloche n'était
        // jamais appliqué au réveil silencieux.
        let unreadTotal = (userInfo["unreadCount"] as? Int)
            ?? (userInfo["unreadCount"] as? String).flatMap(Int.init)
        let convId = userInfo["conversationId"] as? String
        let convUnread = (userInfo["conversationUnread"] as? Int)
            ?? (userInfo["conversationUnread"] as? String).flatMap(Int.init)
        let pushed = PushedMessage(userInfo: userInfo)
        // Phase A real-time instrumentation — log the silent-push arrival
        // so we can correlate `perf:push.sendViaAPNS` (gateway side) with
        // the actual moment APN delivers it to the device, and measure the
        // background-task completion delta separately.
        let notifReceivedAt = Date()
        Logger.network.info("perf:ios.notif.silent-push messageId=\(pushed.id ?? "nil", privacy: .public) conversationId=\(convId ?? "nil", privacy: .public) unreadTotal=\(unreadTotal ?? -1, privacy: .public) appState=\(application.applicationState.rawValue, privacy: .public)")

        // Guard the entire async chain with a background task so iOS gives us
        // the full ~25s budget instead of suspending the process the moment
        // this delegate returns. We track both the task id and the completion
        // state in a small actor so the expiration handler and the happy
        // path can't race — whichever fires first wins.
        Task { @MainActor in
            PushNotificationManager.shared.noteMessageActivity(userInfo: userInfo)
            let state = SilentPushState(completionHandler: completionHandler)
            let taskId = UIApplication.shared.beginBackgroundTask(withName: "meeshy.silent-push") {
                Task { @MainActor in state.expire() }
            }
            state.attach(taskId: taskId)
            // Lancement à froid en arrière-plan : aucun `checkExistingSession`,
            // `APIClient` sans jeton — synchro, accusé et préchargement
            // partaient en 401. Même amorce que la branche révocation.
            Self.primeAPITokenFromSession()

            if let unreadTotal {
                NotificationCoordinator.shared.setInAppNotificationUnread(unreadTotal)
            }
            if let convId, let convUnread {
                NotificationCoordinator.shared.applyConversationUnread(
                    conversationId: convId,
                    unreadCount: convUnread
                )
            }

            await withTaskGroup(of: Void.self) { group in
                group.addTask {
                    await NotificationCoordinator.shared.syncNow()
                }
                if let convId {
                    group.addTask {
                        await PushDeliveryReceiptService.shared.ack(
                            conversationId: convId,
                            messageId: pushed.id
                        )
                    }
                    group.addTask {
                        // A silent push is authoritative evidence a new
                        // message exists — bypass the cache TTL so a recently
                        // loaded (still `.fresh`) cache doesn't suppress the
                        // fetch and leave the conversation missing the message.
                        await BackgroundCatchUp.withoutReplay { await pushed.bring(into: convId) }
                    }
                }
            }

            // #8358 — la photo reçue app suspendue rejoindra l'album : le push
            // NOTE, le premier plan VIDE (aucun téléchargement sur ce budget).
            if let convId {
                PushedMediaAutoSaveQueue.shared.notePush(conversationId: convId, messageId: pushed.id)
                if application.applicationState == .active { await PushedMediaAutoSaveQueue.shared.drain() }
            }

            // **#3945 — ce qui vient d'être synchronisé doit avoir touché le
            // DISQUE avant qu'on rende le budget.**
            //
            // `syncNow()` et `ensureMessages(force:)` écrivent par le chemin
            // standard de `GRDBCacheStore` : L1 tout de suite, SQLite après un
            // débounce de 2 s. `state.finish()` termine la tâche d'arrière-plan
            // ET le `completionHandler` — il REND le budget, il ne l'attend pas.
            // Entre ce retour et le débounce, rien ne retient le processus : iOS
            // suspend puis tue couramment un réveil d'arrière-plan avant les 2 s,
            // et le message reçu disparaît. Les ~25 s sont un PLAFOND, jamais une
            // attente ; c'est exactement le défaut de #3894, sur un chemin
            // beaucoup plus fréquent — chaque message reçu app fermée.
            //
            // La deadline vient du budget RESTANT (`SilentPushDurability`), pas
            // d'un délai fixe : coupé au milieu, `flushAll(deadline:)` laisse des
            // stores sales, et un délai fixe se trompe dans les deux sens.
            await CacheCoordinator.shared.flushAll(
                deadline: SilentPushDurability.flushDeadline(
                    now: Date(),
                    backgroundTimeRemaining: UIApplication.shared.backgroundTimeRemaining
                )
            )

            let handledMs = Int(Date().timeIntervalSince(notifReceivedAt) * 1000)
            Logger.network.info("perf:ios.notif.silent-push.handled messageId=\(pushed.id ?? "nil", privacy: .public) conversationId=\(convId ?? "nil", privacy: .public) durationMs=\(handledMs, privacy: .public)")
            state.finish()
        }
    }

    // MARK: - Universal Links (cold launch)

    func application(
        _ application: UIApplication,
        continue userActivity: NSUserActivity,
        restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void
    ) -> Bool {
        guard userActivity.activityType == NSUserActivityTypeBrowsingWeb,
              let url = userActivity.webpageURL,
              let scheme = url.scheme?.lowercased(),
              scheme == "https" || scheme == "http" else { return false }

        // The Universal Link router is @MainActor, so the actual
        // pendingDeepLink mutation has to hop. We can still answer iOS
        // synchronously by parsing the URL ourselves first: if it isn't
        // a route we know, return `false` so iOS falls back to opening
        // the URL in Safari instead of silently swallowing it. Returning
        // `true` for an unrecognised URL would tell iOS we handled it
        // and the user would just see the app land on the home screen.
        let recognised = DeepLinkParser.isMeeshyDeepLink(url)
        if recognised {
            Task { @MainActor in
                _ = DeepLinkRouter.shared.handle(url: url)
            }
        }
        return recognised
    }

    // MARK: - Crash Reporting Bootstrap

    /// Configures Firebase + Crashlytics if a `GoogleService-Info.plist` is
    /// bundled with this build (production / staging schemes). Debug builds
    /// without the plist fall through to `NoOpCrashReporter` so the rest of
    /// the launch flow stays unchanged. Idempotent: safe to call multiple
    /// times — only the first call configures, subsequent calls return the
    /// already-active reporter.
    /// Forward the database init diagnostics to the crash reporter so the
    /// recovered-from-corruption / in-memory-fallback paths are visible in
    /// the dashboard. Silent recoveries used to leave no trace; this
    /// signal lets us notice when a fleet of users hits SQLITE_CORRUPT.
    private static func reportDependencyContainerDiagnostics(
        _ diagnostics: DatabaseInitDiagnostics,
        reporter: CrashReporting
    ) {
        guard diagnostics.recoveryAttempted
            || diagnostics.fellBackToSecondaryPath
            || diagnostics.fellBackToEphemeralStorage else { return }
        let summary: String
        if diagnostics.fellBackToEphemeralStorage {
            summary = "DB init fell back to an ephemeral temp-file pool"
        } else if diagnostics.fellBackToSecondaryPath {
            summary = "DB init fell back to the Application Support path (app-group container unusable)"
        } else {
            summary = "DB recovered from corruption"
        }
        reporter.log("[db-init] \(summary) — first-attempt-error=\(diagnostics.firstAttemptError ?? "nil") quarantined=\(diagnostics.quarantinedFilePath ?? "nil")")
    }

    private static func bootCrashReporting() -> CrashReporting {
        guard Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil else {
            Logger.crash.info("Firebase not configured (GoogleService-Info.plist missing); using NoOp reporter")
            return NoOpCrashReporter()
        }
        if FirebaseApp.app() == nil {
            FirebaseApp.configure()
        }
        let crashlytics = Crashlytics.crashlytics()
        #if DEBUG
        // Debug builds must not pollute the production Crashlytics dashboard.
        // Firebase is still configured (Analytics, Messaging work), but crash
        // collection is disabled so developer crashes stay local-only.
        crashlytics.setCrashlyticsCollectionEnabled(false)
        Logger.crash.info("Crashlytics collection disabled (DEBUG)")
        return NoOpCrashReporter()
        #else
        if let bundleVersion = Bundle.main.infoDictionary?["CFBundleVersion"] as? String {
            crashlytics.setCustomValue(bundleVersion, forKey: "build")
        }
        if let shortVersion = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String {
            crashlytics.setCustomValue(shortVersion, forKey: "version")
        }
        Logger.crash.info("Crashlytics configured")
        return CrashlyticsReporter()
        #endif
    }
}


/// Le ménage de `tmp` au lancement : les copies d'ingestion du composeur, de la bande des médias récents et des
/// retouches, plus vieilles qu'une semaine. Aucun composeur n'est ouvert au lancement, et la file de publication
/// des stories ne retient pas une copie une semaine — au-delà, le brouillon durable vit ailleurs (autosave,
/// outbox), et une copie de `tmp` n'est plus que du poids.
nonisolated enum TemporaryMediaSweeper {
    static let prefixes = ["composer_camera_", "composer_file_", "composer_photo_", "composer_sound_",
                           "recent_", "retouche-", "video_look_", "meeshy-imagine-", PickedMediaStaging.filePrefix,
                           "\(ImportedCopyName.Door.conversationFile.rawValue)_", "edited_", "optimistic-thumb-"]
    static let maximumAge: TimeInterval = 7 * 24 * 3600

    /// Les noms à retirer parmi `entries` (nom, date de modification) à l'instant `now`.
    static func expired(_ entries: [(name: String, modified: Date)], now: Date) -> [String] {
        entries.filter { entry in
            prefixes.contains { entry.name.hasPrefix($0) } && now.timeIntervalSince(entry.modified) > maximumAge
        }.map(\.name)
    }

    static func sweep(in directory: URL = FileManager.default.temporaryDirectory, now: Date = Date()) {
        for folder in [KernelKeptFile.folder, KernelExitFile.folder] {
            KernelKeptFile.sweep(in: directory.appendingPathComponent(folder.lastPathComponent, isDirectory: true))
        }
        let fm = FileManager.default
        let keys: [URLResourceKey] = [.contentModificationDateKey]
        guard let urls = try? fm.contentsOfDirectory(at: directory, includingPropertiesForKeys: keys) else { return }
        let entries = urls.map { url in
            (name: url.lastPathComponent,
             modified: (try? url.resourceValues(forKeys: Set(keys)).contentModificationDate) ?? now)
        }
        for name in expired(entries, now: now) {
            fm.removeItemLogging(at: directory.appendingPathComponent(name), context: "tmp media sweep")
        }
    }
}

// MARK: - UNUserNotificationCenterDelegate

extension AppDelegate: @preconcurrency UNUserNotificationCenterDelegate {

    /// Called when a notification arrives while the app is in the foreground.
    ///
    /// Policy (simplified): the Socket.IO connection is the
    /// authoritative signal.
    /// - **Socket connected** → the in-app toast (driven by Socket.IO
    ///   `notification:new`) will fire. Suppress the iOS banner, list entry
    ///   and sound to avoid double-display. We keep `.badge` so the unread
    ///   counter on the app icon stays correct.
    /// - **Socket disconnected** → no in-app toast will fire. Show the full
    ///   system banner so the user is notified by *something*. This covers
    ///   both the foreground-but-offline case and the background case (iOS
    ///   tears the socket down ~30s after the app leaves the foreground, so
    ///   "socket connected" is effectively a proxy for "app is reading").
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        let userInfo = notification.request.content.userInfo
        if BatteryCenter.routesForegroundPush(notification.request.content) || PhoneReachabilityCenter.routesForegroundPush(notification.request.content) || FallDetectionCenter.routesForegroundPush(userInfo) || UnwellCenter.routesForegroundPush(notification.request.content) || CallAvailabilityCenter.routesForegroundPush(notification.request.content) || routeBringPush(userInfo) { return completionHandler([]) }
        if let options = ownPresentation(of: userInfo) { return completionHandler(options) }
        let convId = userInfo["conversationId"] as? String
        let pushed = PushedMessage(userInfo: userInfo)

        Task { @MainActor in
            PushNotificationManager.shared.noteMessageActivity(userInfo: userInfo)
            // #10507 — « affichée » au premier plan.
            if let displayed = SocialNotificationEvents.event(.displayed, userInfo: userInfo) {
                SocialEventsV2Reporter.shared.emit(displayed)
            }

            // Trigger real-time sync for foreground notifications so the DB
            // and cache stay fresh even when the socket is lagging or the
            // push arrived via a different path.
            if let convId {
                await withTaskGroup(of: Void.self) { group in
                    group.addTask {
                        // Foreground banner = a message just landed; force the
                        // fetch past the cache TTL so the open (or about-to-
                        // open) conversation reflects it even if the socket
                        // lagged or the push arrived via a different path.
                        await BackgroundCatchUp.withoutReplay { await pushed.bring(into: convId) }
                    }
                    group.addTask {
                        await PushDeliveryReceiptService.shared.ack(
                            conversationId: convId,
                            messageId: pushed.id
                        )
                    }
                }
                // #8358 — au premier plan, la photo synchronisée rejoint l'album tout de suite.
                PushedMediaAutoSaveQueue.shared.notePush(conversationId: convId, messageId: pushed.id)
                await PushedMediaAutoSaveQueue.shared.drain()
            }
        }
        let options = foregroundPresentation(of: userInfo)

        // Un push de REMPLACEMENT (édition, réaction changée) annule la bannière d'avant AVANT
        // que la version d'après soit présentée — même règle que la NSE, pour
        // le cas où elle n'a pas tourné (expirée, push non mutable).
        guard let replacement = NotificationReplacement(userInfo: userInfo) else {
            completionHandler(options)
            return
        }
        Task { @MainActor in
            await NotificationActionHandler.removeDeliveredNotificationsAwaiting(
                matching: { replacement.covers($0) }
            )
            completionHandler(options)
        }
    }

    private func foregroundPresentation(of userInfo: [AnyHashable: Any]) -> UNNotificationPresentationOptions {
        let type = userInfo["type"] as? String ?? "unknown"
        let conversationId = userInfo["conversationId"] as? String
        let postId = userInfo["postId"] as? String

        let socketConnected = MessageSocketManager.shared.isConnected
        logger.info("Foreground notification: type=\(type) conversation=\(conversationId ?? "-") postId=\(postId ?? "-") socketConnected=\(socketConnected)")

        // Socket vivant → le toast in-app (gaté par les préférences) prend le
        // relais, pas de bannière native. Socket down → bannière système
        // UNIQUEMENT si les préférences l'autorisent (master push, DND, toggle
        // par catégorie), son/badge gatés par « Sons »/« Badges ».
        return NotificationPresentationResolver.options(
            socketConnected: socketConnected,
            prefs: UserPreferencesManager.shared.notification,
            rawType: userInfo["type"] as? String,
            conversationType: userInfo["conversationType"] as? String,
            conversationId: conversationId,
            // iPad multi-fenêtre : une conversation affichée dans N'IMPORTE
            // QUELLE fenêtre tait sa bannière, pas seulement la plus récente.
            activeConversationId: conversationId.flatMap {
                NotificationToastManager.shared.isConversationOpen($0) ? $0 : nil
            } ?? MessageSocketManager.shared.activeConversationId,
            isConversationProtected: conversationId.map {
                ConversationLockManager.shared.mayBeLocked($0, for: PushTapAccountRoute.recipient(of: userInfo))
            } ?? false
        )
    }

    /// Called when the user interacts with a notification (tap, action button, etc.).
    ///
    /// R1 — the actual work lives in `NotificationActionHandler` (injectable,
    /// unit-tested). The handler wraps itself in a `beginBackgroundTask` and
    /// `completionHandler()` fires AFTER the awaited work — previously it was
    /// called synchronously while the work ran in a detached Task, letting
    /// iOS suspend the process mid-send on background cold-launch.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let userInfo = response.notification.request.content.userInfo
        let actionIdentifier = response.actionIdentifier
        let replyText = (response as? UNTextInputNotificationResponse)?.userText
        logger.info("Notification response: action=\(actionIdentifier)")
        // Arrêter un Bring, avec ou sans réponse, ne le refait pas sonner : le routage de la sonnerie est sauté.
        if actionIdentifier != UNNotificationDismissActionIdentifier,
           !BringNotificationReply.stopsTheBring(actionIdentifier) {
            _ = routeBringPush(userInfo)
            _ = routeTalkieWake(userInfo)
        }

        Task { @MainActor in
            // #10507 — « ouverte », ou « écartée » sur une catégorie qui le déclare.
            let action: SocialNotificationEvent.Action = actionIdentifier == UNNotificationDismissActionIdentifier ? .dismissed : .opened
            if let event = SocialNotificationEvents.event(action, userInfo: userInfo) {
                SocialEventsV2Reporter.shared.emit(event)
            }
            await NotificationActionHandler.shared.handle(
                actionIdentifier: actionIdentifier,
                userInfo: userInfo,
                replyText: replyText
            )
            completionHandler()
        }
    }
}



extension AppDelegate {
    /// Un Bring d'un autre compte du téléphone reste une bannière ; le réveil d'un talkie n'en montre aucune. `nil` : ni
    /// l'un ni l'autre.
    fileprivate func ownPresentation(of userInfo: [AnyHashable: Any]) -> UNNotificationPresentationOptions? {
        if BringCenter.ringsAnotherAccount(userInfo, activeUserId: PushTapAddressee.currentUserId()) { return [.banner, .list, .sound] }
        guard routeTalkieWake(userInfo) else { return nil }
        return []
    }

    /// #13936 — le push `bring` / `bring_stopped` va au centre du Bring, jamais en bannière : au premier plan il ne
    /// fait pas DEUX sonneries (dédoublonné avec `bring:ring`), et toucher sa bannière ouvre l'écran d'où UN geste
    /// l'arrête partout. Rend `false` pour tout autre push. Les valeurs sont ramenées `Sendable` avant le saut.
    fileprivate func routeBringPush(_ userInfo: [AnyHashable: Any]) -> Bool {
        guard BringCenter.handlesPush(userInfo),
              !BringCenter.ringsAnotherAccount(userInfo, activeUserId: PushTapAddressee.currentUserId()) else { return false }
        let ring = BringRing(push: userInfo, to: PushTapAccountRoute.recipient(of: userInfo))
        let stopped = BringStopped(push: userInfo)
        let name = userInfo["fromName"] as? String
        let avatarURL = userInfo["fromAvatar"] as? String
        Task { @MainActor in
            BringCenter.shared.receive(push: ring, stopped: stopped, name: name, avatarURL: avatarURL)
        }
        return true
    }
}

extension AppDelegate {
    /// #17143 — le réveil d'un talkie (`talkie_incoming`) : au premier plan comme au toucher de la notification, l'app
    /// rejoint la prise de parole (`talkie:join`) et la passerelle rejoue la voix, que `TalkieCenter` lit. Au premier
    /// plan, aucune bannière : la voix sort déjà. Rend `false` pour tout autre push.
    fileprivate func routeTalkieWake(_ userInfo: [AnyHashable: Any]) -> Bool {
        guard let push = TalkieWakePush(userInfo: userInfo) else { return false }
        Task { @MainActor in TalkieWakeJoiner.shared.wake(push) }
        return true
    }
}

extension AppDelegate {
    /// #20764 — avant qu'un lien ou un push n'ouvre un compte : qui était là hérite des codes de chats communs, et lui seul.
    func application(
        _ application: UIApplication,
        willFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        SharedLockHeirs.countAtLaunch()
        return true
    }
}
