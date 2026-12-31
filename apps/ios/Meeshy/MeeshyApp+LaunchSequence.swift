import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI
import os

extension MeeshyApp {
    func runLaunchSequence() async {
        prepareProcess()
        // De nouveau : un réveil avant le premier déverrouillage n'a pas pu lire les codes.
        ReinstalledSessionGate().settle()
        SharedLockHeirs.countAtLaunch()
        await wireNotificationToasts()
        await bootCaches()
        let bootSession = dependencies.storeRouter.current
        await bootOutbox(session: bootSession)
        await migrateSettingsQueue()
        sweepLegacyOutboxFiles()
        sweepOrphanPendingCopies(session: bootSession)
        drainOutboxAtBoot(session: bootSession)
        bootEngagementAndLiveActivities()
        SharedLocationSharingHolder.followAccounts()
        OwnProfileCacheFollower.followAccounts()
        await resolveStoredSession()
        if AuthManager.shared.isAuthenticated {
            await bootAuthenticatedSession()
        } else {
            handleGuestDeepLink(deepLinkRouter.pendingDeepLink)
        }
        await finishLaunch()
    }

    func prepareProcess() {
        ImageDownsamplingConfig.applyGlobal()
        KeychainManager.shared.migrateToAfterFirstUnlockOnce()
        #if DEBUG
        VitrineStage.preparer()
        #endif
        MeeshyConfig.shared.restoreEnvironment()
        ApplicationExecutionLeasing.attach(UIApplication.shared)
        AppearanceCatalog.prewarm()
        AvatarRingCatalog.prewarm()
    }

    func wireNotificationToasts() async {
        NotificationToastManager.shared.conversationPresentationProvider = { conversationId in
            WidgetDataManager.shared.conversationToastPresentation(forId: conversationId)
        }
        // À code ou rangée dans le Kernel, directe ou de groupe : jamais annoncée dans l'app (#26802).
        NotificationToastManager.shared.conversationIsProtected = { ConversationLockManager.shared.mayBeLocked($0) }
        NotificationToastManager.shared.hapticPlayer = {
            HapticFeedback.light()
        }
        NotificationToastManager.shared.deliveredBannerPurger = { ref in
            NotificationActionHandler.removeDeliveredBanners(forThreadOf: ref)
        }
        NotificationActionHandler.shared.observeRevocations(from: NotificationToastManager.shared.notificationWasDeleted.eraseToAnyPublisher())
        await NotificationActionHandler.sweepExpiredEphemeralBanners()
        NotificationActionHandler.shared.observeForegroundSweep()
        NotificationActionHandler.shared.observeSignOutsForAwaitingReplies(AuthManager.shared.$isAuthenticated.eraseToAnyPublisher())
    }

    func bootCaches() async {
        launchSplash.reach(.cache)
        await CacheAccountBinder.shared.bind(DependencyContainer.activeAccountStoreKey()).value
        await CacheCoordinator.shared.start()
        await StickerFilmStore.shared.keep(pinnedBy: StickerFilmPins())
        await StickerFilmStore.instants.keep(pinnedBy: StickerFilmPins())
        #if DEBUG
        await VitrineStage.remplirLesCaches()
        #endif
        _ = PresenceManager.shared
        _ = NetworkMonitor.shared
    }

    func bootOutbox(session bootSession: MessageStoreSession) async {
        launchSplash.reach(.outbox)
        await OfflineQueue.shared.configure(pool: bootSession.database.pool)
        Task { await SharePendingSendConsumer.shared.consumeAll() }
        Task { await ShareComposeHandoffConsumer.shared.consumeNext() }
        ShareRelayConsumer.shared.consumeNext()
        KernelQueueRunner.shared.recall()
        UserPreferencesManager.shared.onSettingsMutationEnqueued = {
            Task { await OutboxFlushTrigger.flushNow() }
        }
        Task.detached(priority: .background) {
            do {
                _ = try await OfflineQueue.shared.bootRecovery()
            } catch {
                Logger.messages.error("Boot recovery failed: \(error.localizedDescription, privacy: .public)")
            }
        }
        await OfflineQueue.shared.setRetrySend { @Sendable item in
            // #12985 — même loi que l'outbox : rien ne se rejoue en clair vers
            // une conversation chiffrée de bout en bout.
            if await EndToEndDestinationGuard.live(item.conversationId) { return nil }
            do {
                let request = SendMessageRequest(
                    content: item.content,
                    originalLanguage: item.originalLanguage,
                    replyToId: item.replyToId,
                    forwardedFromId: item.forwardedFromId,
                    forwardedFromConversationId: item.forwardedFromConversationId,
                    attachmentIds: item.attachmentIds,
                    clientMessageId: item.clientMessageId,
                    location: item.location
                )
                let response = try await MessageService.shared.send(
                    conversationId: item.conversationId, request: request
                )
                return response.id
            } catch {
                return nil
            }
        }
    }

    /// **Les éditions de profil gravées par les versions antérieures entrent
    /// dans la file unique** (#24933).
    ///
    /// `SettingsActionQueue` est partie : son fichier, lui, survit sur les
    /// appareils qui ont enregistré un profil hors ligne avant ce lot. Chaque
    /// ligne reconnue — un `PATCH` vers la route du profil, la seule qu'un site
    /// de production ait jamais enfilée — se traduit en ligne d'outbox et part
    /// comme une édition faite aujourd'hui ; une ligne d'adresse inconnue RESTE
    /// sur le disque, ni rejouée ni jetée.
    ///
    /// Posée ICI, avant la résolution de la session, et c'est sûr : la sortie
    /// de session efface le reliquat (`discardEngravedActions`), et une session
    /// qui ne se résout pas fait purger l'outbox entier par le crochet de fin
    /// de session. Une ligne ne peut donc pas partir sous le jeton d'un autre
    /// compte que celui qui l'a composée.
    ///
    /// L'enfilage passe par le site UNIQUE (`ProfileSaveTransport`) : deux
    /// appels écrits côte à côte divergeraient au premier champ ajouté.
    func migrateSettingsQueue() async {
        launchSplash.reach(.settingsQueue)
        let engraved = SettingsQueueMigration.engravedActions()
        guard !engraved.isEmpty else { return }

        let plan = SettingsQueueMigration.plan(for: engraved)
        let transport = ProfileSaveTransport()
        var refused: Set<String> = []
        for translated in plan.translated {
            if await transport.queue(translated.payload) { continue }
            refused.insert(translated.source.id)
        }

        // Le fichier ne se range qu'APRÈS, et ligne par ligne : une édition que
        // la file a refusée reste gravée — donc retentée au prochain démarrage
        // — au lieu d'être perdue entre les deux magasins.
        SettingsQueueMigration.keepOnDisk(
            SettingsQueueMigration.remaining(after: plan, refusing: refused)
        )
        Logger.settings.info("Migration de la file des réglages : \(plan.translated.count - refused.count, privacy: .public) enfilée(s), \(refused.count, privacy: .public) refusée(s), \(plan.unmigrated.count, privacy: .public) d'adresse inconnue")
    }

    func sweepLegacyOutboxFiles() {
        let didDeleteLegacyKey = "meeshy.outbox.legacyFilesDeleted"
        if !UserDefaults.standard.bool(forKey: didDeleteLegacyKey) {
            Task.detached(priority: .background) {
                OfflineQueue.deleteLegacyFile()
                await MainActor.run {
                    UserDefaults.standard.set(true, forKey: didDeleteLegacyKey)
                }
            }
        }
    }

    /// Personne de connecté ⇒ aucune base pour juger : rien ne s'efface (#16129).
    func sweepOrphanPendingCopies(session: MessageStoreSession) {
        guard session.key != nil else { return }
        let storeDirectory = dependencies.storeDirectory
        Task.detached(priority: .background) {
            await PendingCopySweep.sweepAtColdStart(
                activeBase: session.database.pool, activePath: session.path, storeDirectory: storeDirectory
            )
        }
    }

    func drainOutboxAtBoot(session bootSession: MessageStoreSession) {
        Task.detached(priority: .background) {
            do {
                _ = try await OfflineQueue.shared.bootRecovery()
            } catch {
                Logger.messages.error("Boot recovery (outbox flusher path) failed: \(error.localizedDescription, privacy: .public) — retried on next foreground")
            }
            let flusher = OutboxFlusher(
                pool: bootSession.database.pool,
                dispatcher: EndToEndOutboxGate(),
                onOutcome: { @Sendable outcome in
                    Task { await OfflineQueue.shared.publishOutcome(outcome) }
                },
                isNetworkReachable: { @Sendable in
                    await MainActor.run { NetworkConditionMonitor.shared.isOnline }
                }
            )
            let nextRetry = await flusher.flush()
            await OutboxRetryScheduler.shared.schedule(at: nextRetry)
            await OutboxRetryScheduler.shared.startObservingNetworkReconnect()
            await OutboxRetryScheduler.shared.startObservingMutationEnqueued()
            await OutboxRetryScheduler.shared.startObservingSocketReconnect()
        }
    }

    func bootEngagementAndLiveActivities() {
        Task { @MainActor in
            await EngagementOutbox.shared.bootSweep()
            await EngagementOutbox.shared.purge(olderThan: Date().addingTimeInterval(-7 * 86400), maxRows: 5000)
            await EngagementFlushTrigger.flushNow()
            EngagementRetryScheduler.shared.startObservingNetworkReconnect()
        }
        OutboxLiveActivityCoordinator.shared.start()
        LiveActivityCommandBinding.shared.install()
        LocationShareLiveActivityCoordinator.shared.followAccounts()
        SharedLocationArrivalLiveActivityCoordinator.shared.followAccounts()
    }

    func resolveStoredSession() async {
        Task { await FriendshipCache.shared.hydrate() }
        launchSplash.reach(.session)
        await AuthManager.shared.checkExistingSession()
        hasCheckedSession = true
        // #20764 — les codes communs d'avant se partagent AVANT toute connexion : un nouveau compte n'en reçoit rien.
        if !UserDefaults.standard.bool(forKey: SharedLockInheritance.settledKey) { _ = ConversationLockManager.shared }
        // #18942 — une déconnexion faite hors ligne (ou app tuée pendant la sortie) se rejoue ici et au retour du réseau.
        PendingSessionClosureReplay.start()
        UILanguageOverride.cache(from: AuthManager.shared.currentUser?.systemLanguage)
        UILanguageOverride.refreshNotificationLanguage()
    }

    func bootAuthenticatedSession() async {
        Task { await SessionManager.shared.migrateKeychainIfNeeded() }
        #if DEBUG
        await VitrineStage.remplir()
        VitrineStage.ouvrir(apres: launchSplash.$phase)
        #endif
        launchSplash.reach(.conversationList)
        Task { await ClosePeopleWidgetFeed.publishFromCache() }
        ConversationListVMOwner.prewarm(userId: AuthManager.shared.currentUser?.id ?? "")
        Task(priority: .utility) { await Self.buildStickerRevisionsOffMain() }
        Task(priority: .utility) { await Self.buildStoryRenderingOffMain() }
        _ = await CacheCoordinator.shared.conversations.load(for: "list")
        await ConversationListVMOwner.launchListIsPainted()
        await offerLastScreen()
        // #19365 — le miroir mémoire du fil (`FeedPostIndex`) se remplit en tâche de fond : un post vu dans le fil
        // montre sa carte dès la première image, même si l'onglet du fil n'a pas encore été ouvert.
        Task(priority: .utility) { _ = await SharedFeedCache().load(for: "main-feed") }
        Task {
            await Self.runPushBootstrapSequence(
                voipRegister: { VoIPPushManager.shared.register() },
                requestPushPermission: requestPushPermissionIfNeeded
            )
            await NotificationCoordinator.shared.syncNow()
            await NotificationToastManager.shared.awaitUnreadCount()
        }
    }

    /// Le dernier écran se pose SOUS le splash (#26156). Voile déjà tombé — au plafond —, l'utilisateur a la main :
    /// on ne le déplace plus. Un lien ou une notification qui a ouvert l'app l'emporte.
    private func offerLastScreen() async {
        #if DEBUG
        guard !VitrineLaunch.isActive else { return }
        #endif
        guard deepLinkRouter.pendingDeepLink == nil,
              PushNotificationManager.shared.pendingNotificationPayload == nil else { return }
        let known = await CacheCoordinator.shared.conversations.loadIgnoringExpiry(for: "list")?.items ?? []
        guard launchSplash.phase == .covering else { return }
        LastScreenKeeper.shared.offer(
            conversations: known,
            isInBackground: UIApplication.shared.applicationState == .background
        )
    }

    /// Hors du fil principal (`nonisolated async`) : la première conversation ouverte construisait ce magasin
    /// en énumérant les paquets de l'application (#24171).
    @concurrent nonisolated static func buildStickerRevisionsOffMain() async { _ = StickerPackRevisionStore.shared }

    /// Le contexte Core Image partagé (Metal) se crée hors du fil principal : sinon le premier post ou la
    /// première story le payaient au milieu de leur première image (≈ 20 ms mesurés, #24213).
    @concurrent nonisolated static func buildStoryRenderingOffMain() async { _ = StoryRenderingContext.shared }

    func finishLaunch() async {
        await launchSplash.markReady()
        WidgetDataManager.shared.publishAPIBaseURL()
        surfacePendingCrashReports()
        let retentionPersistence = dependencies.messagePersistence
        Task.detached(priority: .background) {
            do {
                let count = try await retentionPersistence.purgeOldMessages()
                if count > 0 {
                    MeeshyLog.logger(.retention, subsystem: .legacyApp)
                        .info("Purged \(count) messages older than \(MessagePersistenceActor.defaultRetentionMonths) months")
                }
            } catch {
                MeeshyLog.logger(.retention, subsystem: .legacyApp)
                    .error("purgeOldMessages failed: \(error.localizedDescription, privacy: .public)")
            }
        }
    }
}
