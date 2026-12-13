import Foundation
import Combine
import os
import MeeshySDK

/// Bridge between `StoryPublishQueue` (SDK actor, no UIKit awareness) and the
/// app's StoryViewModel (which owns the actual TUS upload pipeline + the
/// in-memory media). Implementers reconstruct an upload from a queue item
/// and run it to completion.
///
/// The protocol stays in the app target because it references types the SDK
/// can't see (UIImage, the concrete TUS uploader chain). The queue handler
/// in `StoryPublishService` calls through to whatever object set itself as
/// the executor — typically the `StoryViewModel` mounted in `RootView`.
@MainActor
protocol StoryPublishExecutor: AnyObject, Sendable {
    /// Runs the upload encoded in the queue item to completion. Must throw
    /// on retryable failure (network, 5xx) so the queue keeps the item, or
    /// throw `StoryPublishUnrecoverableError` for permanent failures (4xx,
    /// missing media, etc.). Returns the server-assigned post id of the
    /// published story (last slide's id for multi-slide stories).
    func executeQueuedPublish(item: StoryPublishQueueItem) async throws -> String
}

/// App-side orchestrator for `StoryPublishQueue`. Owns three responsibilities :
///
///   1. Registers the publish handler at app startup so the queue can drive
///      retry attempts. The handler delegates each queued item to the
///      app-side `StoryPublishExecutor` (mounted by RootView via
///      `setExecutor`), which reconstructs a headless `StoryUploadState`
///      from the serialized payload and runs the full TUS upload pipeline.
///      When no executor is mounted yet (boot race, post-logout window
///      before RootView mounts), the handler throws a retryable
///      `StoryPublishDeferredError` so the queue preserves the item WITHOUT charging its retry budget
///      until the next attempt.
///
///   2. Subscribes to the queue's success / failure publishers and surfaces
///      user-facing toasts. Centralizing this here means every queue
///      consumer (StoryViewModel, FeedViewModel, future schedulers) gets
///      consistent messaging for free.
///
///   3. Exposes a `pendingCount: Int` `@Published` so views (StoryTrayView,
///      StatusBubble) can render a "N en attente" indicator without
///      having to subscribe to the queue actor directly.
///
/// Reference: SOTA audit Pilier 22, V3 (offline-first publish).
@MainActor
final class StoryPublishService: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    static let shared = StoryPublishService()

    /// Number of items currently in the queue (refreshed on every queue
    /// event + on app foreground). Surface this in the UI for "N en attente"
    /// badges — pattern used by WhatsApp, Telegram for offline messaging.
    @Published private(set) var pendingCount: Int = 0

    /// Permanently-failed items waiting for a manual retry or discard,
    /// surfaced by `MyStoriesView` alongside the published stories. Mirrors
    /// `StoryPublishQueue.failedPendingItems` — refreshed at the same points
    /// as `pendingCount` (see `refreshQueueState`).
    @Published private(set) var failedItems: [StoryPublishQueueItem] = []

    /// Les stories EN ATTENTE d'envoi (#10331) — dans la file, ni en échec ni
    /// revendiquées par un téléversement : celles que l'auteur peut annuler.
    @Published private(set) var waitingItems: [StoryPublishQueueItem] = []

    /// Executor that actually runs queued uploads. Set by the view that owns
    /// the StoryViewModel (typically RootView via .onAppear). Held weakly so
    /// a logout / view-rebuild does not trap stale references.
    weak var executor: StoryPublishExecutor?

    /// Magasin des brouillons — injectable pour les tests (même patron que
    /// `StoryDraftsViewModel`/`StoryViewModel.resumeFailedItem`). Consomme le
    /// `draftId` porté par `StoryPublishSuccess`/`StoryPublishFailure` : le
    /// brouillon gelé au hand-off (`freezeCurrentDraftForPublish`) ne
    /// disparaît qu'au succès serveur CONFIRMÉ ; un échec PERMANENT le rend
    /// éditable avec son erreur. Ce chemin couvre les publications passées
    /// PAR LA FILE (offline, ou reprise au cold-start) — le succès online
    /// direct (piloté par `StoryViewModel.launchUploadTask`, silencieux côté
    /// queue) est consommé là-bas, et l'édition dans `runStoryUpdate`.
    var draftStore: StoryDraftStore = .shared

    private let logger = MeeshyLog.logger(.storyPublishService)
    private var cancellables = Set<AnyCancellable>()
    private var configured = false

    private init() {}

    /// Sets up listeners and pendingCount refresh. Idempotent. Safe to
    /// call early in app bootstrap (before any executor is mounted) — the
    /// publish handler is NOT registered here. `setExecutor` is the single
    /// entry point that registers the handler so the queue never invokes
    /// it without an executor backing the call.
    ///
    /// This separation closes the race that existed when configure() was
    /// called before the StoryViewModel mounted : the M5 auto-drain on
    /// setPublishHandler would fire with a nil executor and burn retry
    /// budget on a guaranteed-to-fail handler.
    /// E10 — cœur PUR du balayage des dossiers orphelins (testable) : un
    /// dossier de `meeshy_offline_queue/` sans item de queue vivant ET plus
    /// vieux que `cutoff` est un reliquat (fuite pré-it.16 ou crash entre
    /// dequeue et rm). La garde d'âge évite la course avec un enqueue en
    /// cours (dossier créé AVANT l'insertion de l'item).
    nonisolated static func orphanedQueueDirectories(
        children: [URL],
        liveTempIds: Set<String>,
        cutoff: Date,
        modificationDate: (URL) -> Date?
    ) -> [URL] {
        children.filter { dir in
            guard !liveTempIds.contains(dir.lastPathComponent) else { return false }
            let mtime = modificationDate(dir) ?? .distantPast
            return mtime < cutoff
        }
    }

    /// Les dossiers médias encore VIVANTS : ceux de la file d'attente ET ceux
    /// de l'historique d'échecs (#14879), que « Réessayer » et « Reprendre »
    /// relisent. Un échec n'est pas un orphelin : son média reste jusqu'à
    /// l'envoi ou l'abandon.
    nonisolated static func liveTempStoryIds(
        pending: [StoryPublishQueueItem],
        failed: [StoryPublishQueueItem]
    ) -> Set<String> {
        Set((pending + failed).map(\.tempStoryId))
    }

    /// E10 — balayage one-shot au boot, best-effort et hors chemin critique.
    private func sweepOrphanedQueueMediaDirectories() {
        Task.detached(priority: .utility) {
            let fm = FileManager.default
            let root = fm.urls(for: .documentDirectory, in: .userDomainMask)[0]
                .appendingPathComponent("meeshy_offline_queue")
            guard let children = try? fm.contentsOfDirectory(
                at: root, includingPropertiesForKeys: [.contentModificationDateKey]
            ) else { return }
            let queue = StoryPublishQueue.shared
            let liveTempIds = Self.liveTempStoryIds(pending: await queue.pendingItems, failed: await queue.failedPendingItems)
            let orphans = Self.orphanedQueueDirectories(
                children: children,
                liveTempIds: liveTempIds,
                cutoff: Date().addingTimeInterval(-3600),
                modificationDate: { url in
                    (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
                }
            )
            for dir in orphans {
                fm.removeItemLogging(at: dir, context: "stale story staging dir")
            }
        }
    }

    func configure() {
        guard !configured else { return }
        configured = true
        // E6 — draine l'ancien fichier `StoryOfflineQueue` (JSON legacy sous
        // applicationSupport/) dans la queue unifiée AVANT tout le reste :
        // les items migrés doivent exister quand `setExecutor` enregistre le
        // handler (dont l'auto-drain M5 publie la queue). One-shot idempotent
        // (no-op sans fichier legacy ; JSON corrompu quarantainé) — c'était
        // écrit et testé mais jamais appelé en prod.
        Task {
            let migrated = await StoryQueueMigrator.migrateLegacyOfflineQueue()
            if migrated > 0 {
                Logger.stories.info("StoryQueueMigrator: \(migrated) legacy item(s) migrated into StoryPublishQueue")
            }
            await self.refreshQueueState()
        }
        sweepOrphanedQueueMediaDirectories()

        // Subscribe to the success / failure streams. The publishers are
        // exposed as nonisolated SendablePassthrough so we can subscribe
        // without entering the actor — the receive(on:) hop puts the toast
        // calls on the main thread where FeedbackToastManager expects them.
        StoryPublishQueue.shared.publishSucceeded.publisher
            .receive(on: DispatchQueue.main)
            .sink { [weak self] payload in
                self?.handleSuccess(payload)
            }
            .store(in: &cancellables)

        StoryPublishQueue.shared.publishFailed.publisher
            .receive(on: DispatchQueue.main)
            .sink { [weak self] payload in
                self?.handleFailure(payload)
            }
            .store(in: &cancellables)

        // Refresh the pending count on app lifecycle events so the badge
        // is accurate whether the user just unlocked the device or relaunched
        // the app.
        Task { [weak self] in
            await self?.refreshQueueState()
        }
        NotificationCenter.default.publisher(for: UIApplication.willEnterForegroundNotification)
            .sink { [weak self] _ in
                Task { await self?.refreshQueueState() }
            }
            .store(in: &cancellables)

        logger.info("StoryPublishService configured (listeners only — executor pending)")
    }

    /// Registers the upload executor AND the queue's publish handler. Call
    /// this AFTER the executor object is fully initialized — typically
    /// from RootView.task once the ViewModel exists. Calling it triggers
    /// the M5 auto-drain on the queue, which now has a real executor to
    /// delegate to.
    func setExecutor(_ executor: StoryPublishExecutor) {
        self.executor = executor
        Task { [weak self] in
            await self?.registerPublishHandler()
        }
    }

    // MARK: - Public surface

    /// Snapshot of the items currently in the queue. Use cases : a "Queued
    /// stories" debug screen, surfacing item-level details in a banner, etc.
    /// For just rendering a count, prefer the `@Published pendingCount`.
    func pendingItems() async -> [StoryPublishQueueItem] {
        await StoryPublishQueue.shared.pendingItems
    }

    /// Drops every queued item. Used by the "Settings → Storage → Clear
    /// pending publications" debug action. NOT exposed in production UI
    /// today since users have no way to recover lost drafts after this.
    func clearAll() async {
        await StoryPublishQueue.shared.clearAll()
        await refreshQueueState()
    }

    /// **Annule une story en attente d'envoi** (#10331) : rien ne part au
    /// retour du réseau. Un item en vol reste à son téléversement.
    func cancelPending(_ item: StoryPublishQueueItem) async -> StoryPendingCancellation {
        let verdict = await StoryPublishQueue.shared.cancelPendingItem(item.id)
        await refreshQueueState()
        return verdict
    }

    func refresh() async {
        await refreshQueueState()
    }

    /// Moves a permanently-failed item back into the active retry queue and
    /// kicks off an immediate drain attempt. Called from `MyStoriesView`'s
    /// failed-items history row.
    func retry(_ item: StoryPublishQueueItem) async {
        await StoryPublishQueue.shared.retryFailedItem(item.id)
        await refreshQueueState()
    }

    /// Abandons a failed item for good : removes it from the history and
    /// deletes its local media. The caller must also clear any optimistic
    /// `pending_<uuid>` row still referencing `item.tempStoryId` (see
    /// `StoryViewModel.removeOptimisticStories`).
    func discard(_ item: StoryPublishQueueItem) async {
        await StoryPublishQueue.shared.discardFailedItem(item.id)
        await refreshQueueState()
    }

    // MARK: - Handler registration

    private func registerPublishHandler() async {
        await StoryPublishQueue.shared.setPublishHandler { [weak self] item in
            guard let self else { throw StoryPublishDeferredError() }
            // The handler runs off the actor — hop to the main actor to
            // dereference the executor (which is @MainActor-isolated). If
            // no executor is registered (app boot race, post-logout window
            // before RootView mounts), throw a retryable error so the
            // queue preserves the item until the next attempt.
            let executor: StoryPublishExecutor? = await MainActor.run {
                self.executor
            }
            guard let executor else {
                self.logger.warning("StoryPublishQueue handler invoked with no executor — keeping item for next attempt")
                throw StoryPublishDeferredError()
            }
            return try await executor.executeQueuedPublish(item: item)
        }
    }

    // MARK: - Toast handlers

    private func handleSuccess(_ payload: StoryPublishSuccess) {
        logger.info("Story \(payload.tempStoryId, privacy: .public) published as \(payload.publishedStoryId, privacy: .public)")
        RecentUsageLedger.shared.record(.published, id: payload.publishedStoryId)
        FeedbackToastManager.shared.showSuccess(
            String(localized: "story.publish.queue.published",
                   defaultValue: "Story enfin publiée",
                   bundle: .main)
        )
        // succès serveur CONFIRMÉ — seul événement qui
        // efface le brouillon gelé au hand-off. `nil` = item legacy (queue
        // persistée avant ce champ) : rien à faire, comportement inchangé.
        if let draftId = payload.draftId {
            draftStore.delete(draftId: draftId)
        }
        Task { await refreshQueueState() }
    }

    private func handleFailure(_ payload: StoryPublishFailure) {
        let message: String
        switch payload.reason {
        case .maxRetriesReached:
            message = String(localized: "story.publish.queue.maxRetries",
                             defaultValue: "Impossible de publier la story après plusieurs tentatives. Réessaie depuis le brouillon.",
                             bundle: .main)
        case .missingLocalMedia:
            message = String(localized: "story.publish.queue.missingMedia",
                             defaultValue: "Un média n'est plus disponible. Recompose la story et publie à nouveau.",
                             bundle: .main)
        case .unrecoverable(let reason):
            message = String(
                localized: "story.publish.queue.unrecoverable",
                defaultValue: "La publication a été rejetée par le serveur : \(reason)",
                bundle: .main
            )
        }
        logger.error("Story \(payload.tempStoryId, privacy: .public) publish failed : \(message, privacy: .public)")
        FeedbackToastManager.shared.showError(message)
        // Échec PERMANENT (budget de retry épuisé, média local disparu, ou
        // rejet serveur non retryable) : le brouillon revient éditable, avec
        // cette erreur affichable — et dégelé (`recordPublishFailure` retire
        // `pendingPublishAt`), donc à nouveau visible dans les reprises.
        if let draftId = payload.draftId {
            draftStore.recordPublishFailure(draftId: draftId, message: message)
        }
        Task { await refreshQueueState() }
    }

    // MARK: - Pending / failed state cache

    private func refreshQueueState() async {
        pendingCount = await StoryPublishQueue.shared.count
        failedItems = await StoryPublishQueue.shared.failedPendingItems
        waitingItems = await StoryPublishQueue.shared.waitingItems
    }
}

// MARK: - Sentinel errors

/// Marker error thrown when no executor has been registered yet. Kept
/// retryable (NOT StoryPublishUnrecoverableError) so the queue preserves
/// the item until the executor mounts.

// MARK: - UIKit import for foreground notification

#if canImport(UIKit)
import UIKit
#endif

/// **« Annuler l'envoi » d'une story en attente** (#10331). Retirée de la file,
/// elle ne partira pas au retour du réseau : ses lignes optimistes quittent le
/// tray et son brouillon redevient éditable (sans erreur — rien n'a échoué,
/// l'auteur a changé d'avis), comme `StoryViewModel.cancelUpload`.
@MainActor
enum StoryWaitingCancellation {
    @discardableResult
    static func run(
        _ item: StoryPublishQueueItem,
        on viewModel: StoryViewModel,
        cancel: (StoryPublishQueueItem) async -> StoryPendingCancellation
    ) async -> Bool {
        let verdict = await cancel(item)
        if verdict == .removed {
            viewModel.removeOptimisticStories(tempStoryId: item.tempStoryId)
            if let draftId = item.draftId { viewModel.draftStore.clearPendingPublish(draftId: draftId) }
        }
        return PendingSendNotice.announce(verdict)
    }

    /// Depuis le lecteur (#15198), qui ne connaît que l'id de la story : l'item
    /// est celui de son id temporaire. Plus dans la file, elle est partie.
    static func run(
        storyId: String,
        queued: [StoryPublishQueueItem],
        on viewModel: StoryViewModel,
        cancel: (StoryPublishQueueItem) async -> StoryPendingCancellation
    ) async -> Bool {
        guard let tempStoryId = PendingStoryMarker.tempStoryId(of: storyId),
              let item = queued.first(where: { $0.tempStoryId == tempStoryId }) else {
            return PendingSendNotice.announce(StoryPendingCancellation.notFound)
        }
        return await run(item, on: viewModel, cancel: cancel)
    }

    /// Le lecteur retire une story en attente : elle n'existe pas pour le
    /// serveur, son envoi s'annule par la file courante, toast de « File » compris.
    static func cancelQueued(storyId: String, on viewModel: StoryViewModel) async -> Bool {
        let queued = await StoryPublishQueue.shared.pendingItems
        return await run(storyId: storyId, queued: queued, on: viewModel) { await StoryPublishService.shared.cancelPending($0) }
    }
}
