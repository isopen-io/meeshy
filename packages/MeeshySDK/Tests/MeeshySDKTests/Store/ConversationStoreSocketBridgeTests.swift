import XCTest
import Combine
import os
@testable import MeeshySDK

/// La relecture SERVIE des préférences par conversation, scriptée appel par
/// appel : chaque relecture rend la page suivante (puis rien), et garde le
/// filigrane qu'on lui a demandé.
final class ServedPreferencesFeed: Sendable {
    private let state: OSAllocatedUnfairLock<(pages: [[APIConversationPreferences]], asked: [Date?])>

    init(_ pages: [[APIConversationPreferences]]) {
        state = OSAllocatedUnfairLock(initialState: (pages: pages, asked: []))
    }

    var asked: [Date?] { state.withLock { $0.asked } }

    func serve(changedSince: Date?) -> [APIConversationPreferences] {
        state.withLock { feed in
            feed.asked.append(changedSince)
            guard !feed.pages.isEmpty else { return [] }
            return feed.pages.removeFirst()
        }
    }
}

@MainActor
final class ConversationStoreSocketBridgeTests: XCTestCase {

    // MARK: Builders

    private func makeStore() -> ConversationStore {
        let outboxPath = FileManager.default.temporaryDirectory
            .appendingPathComponent("bridge-outbox-\(UUID().uuidString).db").path
        return ConversationStore(
            preferenceService: MockPreferenceWriter(),
            conversationService: MockLifecycleWriter(),
            outbox: ConversationStateOutbox(dbPath: outboxPath)
        )
    }

    private func makeConv(id: String) -> MeeshyConversation {
        MeeshyConversation(
            id: id, identifier: id, type: .direct,
            lastMessageAt: Date(timeIntervalSince1970: 1_700_000_000),
            createdAt: Date(timeIntervalSince1970: 1_700_000_000),
            updatedAt: Date(timeIntervalSince1970: 1_700_000_000),
            userState: ConversationUserState(version: 1)
        )
    }

    /// Jumeau RENOMMABLE : `merging` ignore le `title` d'un payload visant une
    /// conversation `.direct` (son titre client est le nom du participant, cf.
    /// `ConversationStoreTests.test_merging_directConversation_neverTakesTheRawTitle`).
    /// Un test dont le sujet est « le pont transmet bien le renommage » doit
    /// donc partir d'une conversation qui accepte d'être renommée, sinon il
    /// mesure la garde au lieu du pont.
    private func makeGroupConv(id: String) -> MeeshyConversation {
        MeeshyConversation(
            id: id, identifier: id, type: .group,
            lastMessageAt: Date(timeIntervalSince1970: 1_700_000_000),
            createdAt: Date(timeIntervalSince1970: 1_700_000_000),
            updatedAt: Date(timeIntervalSince1970: 1_700_000_000),
            userState: ConversationUserState(version: 1)
        )
    }

    @MainActor
    private struct BridgeEnv {
        let bridge: ConversationStoreSocketBridge
        let conversationUpdated = PassthroughSubject<ConversationUpdatedEvent, Never>()
        let deleted = PassthroughSubject<ConversationDeletedSocketEvent, Never>()
        let obsoleted = PassthroughSubject<ConversationObsoletedEvent, Never>()
        let participantLeft = PassthroughSubject<ParticipantLeftEvent, Never>()
        let participantBanned = PassthroughSubject<ParticipantBannedEvent, Never>()
        let prefsUpdated = PassthroughSubject<UserPreferencesConversationUpdatedSocketEvent, Never>()
        let reordered = PassthroughSubject<UserPreferencesReorderedSocketEvent, Never>()
        let readStatus = PassthroughSubject<ReadStatusUpdateEvent, Never>()
        let userUpdated = PassthroughSubject<UserUpdatedEvent, Never>()
        let categoryCreated = PassthroughSubject<CategorySocketEvent, Never>()
        let categoryUpdated = PassthroughSubject<CategorySocketEvent, Never>()
        let categoryDeleted = PassthroughSubject<CategoryDeletedSocketEvent, Never>()
        let categoriesReordered = PassthroughSubject<CategoriesReorderedSocketEvent, Never>()
        let didReconnect = PassthroughSubject<Void, Never>()
        let didConnect = PassthroughSubject<Void, Never>()

        init(
            store: ConversationStore, categoryStore: UserCategoryStore, currentUserId: String? = "me",
            onReadingModePreferenceChanged: (@Sendable (String, String) -> Void)? = nil,
            servedPreferences: ServedPreferencesFeed = ServedPreferencesFeed([]),
            joined: PreferencesSnapshot? = nil,
            watermarkStore: ConversationPreferencesWatermarkStore = .inMemory()
        ) {
            bridge = ConversationStoreSocketBridge(
                store: store,
                categoryStore: categoryStore,
                currentUserId: { currentUserId },
                fetchChangedPreferences: { changedSince in servedPreferences.serve(changedSince: changedSince) },
                servedLists: { _ in joined },
                watermarkStore: watermarkStore
            )
            bridge.activate(
                conversationUpdated: conversationUpdated.eraseToAnyPublisher(),
                conversationDeleted: deleted.eraseToAnyPublisher(),
                conversationObsoleted: obsoleted.eraseToAnyPublisher(),
                participantLeft: participantLeft.eraseToAnyPublisher(),
                participantBanned: participantBanned.eraseToAnyPublisher(),
                userPreferencesUpdated: prefsUpdated.eraseToAnyPublisher(),
                userPreferencesReordered: reordered.eraseToAnyPublisher(),
                userUpdated: userUpdated.eraseToAnyPublisher(),
                readStatusUpdated: readStatus.eraseToAnyPublisher(),
                categoryCreated: categoryCreated.eraseToAnyPublisher(),
                categoryUpdated: categoryUpdated.eraseToAnyPublisher(),
                categoryDeleted: categoryDeleted.eraseToAnyPublisher(),
                categoriesReordered: categoriesReordered.eraseToAnyPublisher(),
                didReconnect: didReconnect.eraseToAnyPublisher(),
                didConnect: didConnect.eraseToAnyPublisher(),
                onReadingModePreferenceChanged: onReadingModePreferenceChanged
            )
        }
    }

    private func makePrefsEvent(
        conversationId: String,
        version: Int,
        reset: Bool = false,
        isPinned: Bool = false,
        isMuted: Bool = false,
        readingMode: String = "auto"
    ) -> UserPreferencesConversationUpdatedSocketEvent {
        let prefs: UserPreferencesConversationUpdatedSocketEvent.Preferences? = reset ? nil : .init(
            isPinned: isPinned, isMuted: isMuted, mentionsOnly: false, isArchived: false,
            tags: [], categoryId: nil, orderInCategory: nil, customName: nil,
            reaction: nil, deletedForUserAt: nil, clearHistoryBefore: nil,
            readingMode: readingMode
        )
        return UserPreferencesConversationUpdatedSocketEvent(
            userId: "me", conversationId: conversationId, version: version, reset: reset, preferences: prefs
        )
    }

    private func makeReadEvent(
        conversationId: String,
        userId: String?,
        lastReadAt: Date?,
        unreadCount: Int?,
        type: String = "read"
    ) -> ReadStatusUpdateEvent {
        ReadStatusUpdateEvent(
            conversationId: conversationId,
            participantId: "p1",
            userId: userId,
            type: type,
            updatedAt: Date(),
            summary: ReadStatusSummary(totalMembers: 2, deliveredCount: 1, readCount: 1),
            lastReadAt: lastReadAt,
            unreadCount: unreadCount
        )
    }

    /// Poll an async condition (the routing hops through `Task { await … }`,
    /// so the store mutation lands shortly after the publisher fires).
    private func waitUntil(timeout: TimeInterval = 2, _ condition: () async -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if await condition() { return true }
            try? await Task.sleep(nanoseconds: 15_000_000)
        }
        return await condition()
    }

    private func makeConversationUpdatedEvent(
        conversationId: String,
        lastMessageAt: Date? = nil,
        lastMessage: LastMessageIdentity = .unchanged,
        lastMessagePreview: String? = nil,
        title: String? = nil,
        location: SharedPlace? = nil,
        previewRecalculated: Bool = false
    ) -> ConversationUpdatedEvent {
        ConversationUpdatedEvent(
            conversationId: conversationId,
            title: title,
            lastMessageAt: lastMessageAt,
            lastMessage: lastMessage,
            lastMessagePreview: lastMessagePreview,
            location: location,
            updatedAt: "2024-01-01T00:00:00.000Z",
            previewRecalculated: previewRecalculated
        )
    }

    // MARK: conversation:updated

    func test_conversationUpdated_newerLastMessageAt_bumpsConversationToTop() async {
        let store = makeStore()
        let t0 = Date(timeIntervalSince1970: 1_700_000_000)
        let t1 = Date(timeIntervalSince1970: 1_700_001_000)
        await store.hydrate(makeConv(id: "c1"))  // lastMessageAt = t0
        var c2 = makeConv(id: "c2")
        c2.lastMessageAt = t1
        await store.hydrate(c2)
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        let t2 = Date(timeIntervalSince1970: 1_700_002_000)
        env.conversationUpdated.send(makeConversationUpdatedEvent(conversationId: "c1", lastMessageAt: t2))

        let applied = await waitUntil { (await store.conversation(id: "c1"))?.lastMessageAt == t2 }
        XCTAssertTrue(applied, "bridge must route conversation:updated → applyConversationUpdated for lastMessageAt")
    }

    func test_conversationUpdated_staleLastMessageAt_dropped() async {
        let store = makeStore()
        let t0 = Date(timeIntervalSince1970: 1_700_000_000)
        await store.hydrate(makeConv(id: "c1"))  // lastMessageAt = t0
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        let olderDate = Date(timeIntervalSince1970: 1_699_000_000)
        env.conversationUpdated.send(makeConversationUpdatedEvent(conversationId: "c1", lastMessageAt: olderDate))

        let overwritten = await waitUntil { (await store.conversation(id: "c1"))?.lastMessageAt != t0 }
        XCTAssertFalse(overwritten, "a stale lastMessageAt must not overwrite the current value")
    }

    /// Le témoin de bout en bout du recul autorisé, et il porte plus que la
    /// règle de fusion : `mapConversationUpdated` ne recopie qu'un SOUS-ENSEMBLE
    /// des champs décodés, et un drapeau décodé mais jamais transmis serait
    /// exactement aussi inerte qu'un drapeau absent. C'est la moitié du chemin
    /// qu'un test de `merging` seul ne peut pas voir.
    func test_conversationUpdated_recalculatedPreview_appliedThroughTheBridge() async {
        let store = makeStore()
        let t0 = Date(timeIntervalSince1970: 1_700_000_000)
        var c1 = makeConv(id: "c1")  // lastMessageAt = t0
        c1.lastMessageId = "msg-latest"
        c1.lastMessagePreview = "le dernier message"
        await store.hydrate(c1)
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        let previous = Date(timeIntervalSince1970: 1_699_000_000)
        env.conversationUpdated.send(makeConversationUpdatedEvent(
            conversationId: "c1",
            lastMessageAt: previous,
            lastMessage: .replaced("msg-previous"),
            lastMessagePreview: "celui d avant",
            previewRecalculated: true
        ))

        let applied = await waitUntil {
            let c = await store.conversation(id: "c1")
            return c?.lastMessageId == "msg-previous" && c?.lastMessageAt == previous
        }
        XCTAssertTrue(applied,
                      "the bridge must forward previewRecalculated — a flag decoded but not mapped is inert")
        XCTAssertNotEqual(t0, previous)
    }

    /// L'autre moitié du chemin, celle qu'un test de `merging` seul ne peut pas
    /// voir — et c'est exactement là que l'épingle se perdait.
    ///
    /// `ConversationUpdatedEvent` DÉCODE `location` depuis le cycle 50, mais
    /// `mapConversationUpdated` ne recopie qu'un sous-ensemble des champs
    /// décodés : le champ arrivait sur le fil, était décodé, puis tombait au
    /// passage du pont. Aussi inerte qu'un champ absent — même défaut que celui
    /// que le témoin du drapeau `previewRecalculated` ci-dessus existe pour
    /// interdire.
    func test_conversationUpdated_positionMessage_pinCrossesTheBridge() async {
        let store = makeStore()
        var c1 = makeConv(id: "c1")  // lastMessageAt = t0
        c1.lastMessageId = "msg-texte"
        await store.hydrate(c1)
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        env.conversationUpdated.send(makeConversationUpdatedEvent(
            conversationId: "c1",
            lastMessageAt: Date(timeIntervalSince1970: 1_700_002_000),
            lastMessage: .replaced("msg-position"),
            lastMessagePreview: "",
            location: SharedPlace(latitude: 48.858, longitude: 2.294, name: "Tour Eiffel")
        ))

        let applied = await waitUntil {
            (await store.conversation(id: "c1"))?.lastMessageLocation?.name == "Tour Eiffel"
        }
        XCTAssertTrue(applied,
                      "le pont doit transmettre location — un champ décodé mais non mappé est inerte")
    }

    func test_conversationUpdated_lastMessageId_andPreview_applied() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        let newAt = Date(timeIntervalSince1970: 1_700_002_000)
        env.conversationUpdated.send(makeConversationUpdatedEvent(
            conversationId: "c1",
            lastMessageAt: newAt,
            lastMessage: .replaced("msg-99"),
            lastMessagePreview: "Hello!"
        ))

        let applied = await waitUntil {
            let c = await store.conversation(id: "c1")
            return c?.lastMessageId == "msg-99" && c?.lastMessagePreview == "Hello!"
        }
        XCTAssertTrue(applied, "bridge must apply lastMessageId and lastMessagePreview from conversation:updated")
    }

    /// Le tri-état traverse le pont. Un pont qui aplatirait `.replaced(nil)` en
    /// `nil` rendrait le correctif entièrement inerte sans casser un seul
    /// témoin de décodage ni de fusion — c'est exactement l'oubli que le
    /// cycle 46 bis a payé sur `previewRecalculated`.
    func test_conversationUpdated_clearedLastMessage_reachesTheStore() async {
        let store = makeStore()
        var c1 = makeConv(id: "c1")
        c1.lastMessageId = "msg-only"
        c1.lastMessagePreview = "le seul message"
        await store.hydrate(c1)
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        env.conversationUpdated.send(makeConversationUpdatedEvent(
            conversationId: "c1",
            lastMessage: .replaced(nil),
            previewRecalculated: true
        ))

        let cleared = await waitUntil {
            let c = await store.conversation(id: "c1")
            return c?.lastMessageId == nil && c?.lastMessagePreview == nil
        }
        XCTAssertTrue(cleared, "the bridge must forward the cleared tri-state, not flatten it to an absence")
    }

    func test_conversationUpdated_metadataTitle_applied() async {
        let store = makeStore()
        await store.hydrate(makeGroupConv(id: "c1"))
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        env.conversationUpdated.send(makeConversationUpdatedEvent(conversationId: "c1", title: "New Group Name"))

        let applied = await waitUntil { (await store.conversation(id: "c1"))?.title == "New Group Name" }
        XCTAssertTrue(applied, "bridge must apply title updates from conversation:updated")
    }

    func test_conversationUpdated_unknownConversation_ignoredSilently() async {
        let store = makeStore()
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        let newAt = Date(timeIntervalSince1970: 1_700_002_000)
        env.conversationUpdated.send(makeConversationUpdatedEvent(conversationId: "unknown", lastMessageAt: newAt))

        // No crash, no state corruption — just wait a moment.
        try? await Task.sleep(nanoseconds: 50_000_000)
        let conv = await store.conversation(id: "unknown")
        XCTAssertNil(conv, "a conversation:updated for an unknown id must be silently ignored")
    }

    // MARK: didReconnect

    func test_didReconnect_rehydratesCategoryStore() async {
        let service = MockCategoryWriter()
        let freshCat = ConversationCategory(id: "cat-1", name: "Work", color: nil, icon: nil, order: 0, isExpanded: true)
        service.listResult = [freshCat]
        let categoryStore = UserCategoryStore(service: service)

        let env = BridgeEnv(store: makeStore(), categoryStore: categoryStore)

        env.didReconnect.send(())

        let hydrated = await waitUntil { service.listCallCount >= 1 }
        XCTAssertTrue(hydrated, "didReconnect must trigger categoryStore.hydrate() to resync server-side deletions")

        // The store must reflect the fresh list returned by the mock.
        let resynced = await waitUntil { await categoryStore.categories().contains { $0.id == "cat-1" } }
        XCTAssertTrue(resynced, "categoryStore must hold the fresh category after hydrate on reconnect")
    }

    func test_didReconnect_flushesOutbox() async throws {
        let prefs = MockPreferenceWriter()
        // First call will fail transiently so the mutation queues in the outbox.
        prefs.errorToThrow = MeeshyError.server(statusCode: 503, message: "down")
        let outboxPath = FileManager.default.temporaryDirectory
            .appendingPathComponent("bridge-reconnect-\(UUID().uuidString).db").path
        let store = ConversationStore(
            preferenceService: prefs,
            conversationService: MockLifecycleWriter(),
            outbox: ConversationStateOutbox(dbPath: outboxPath)
        )
        await store.hydrate(makeConv(id: "c1"))
        // Pin the conversation — transient failure keeps it in the outbox.
        try await store.apply(.setPinned(true), for: "c1")
        XCTAssertEqual(prefs.calls.count, 1, "setup: transient call must have been attempted")

        // Now let the mock succeed so the flush can drain the outbox.
        prefs.errorToThrow = nil
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        env.didReconnect.send(())

        // Outbox flush retries the queued preference mutation → 2nd call.
        let flushed = await waitUntil { prefs.calls.count >= 2 }
        XCTAssertTrue(flushed, "didReconnect must trigger flushOutbox, retrying the queued preference mutation")
    }

    // MARK: Préférences posées ailleurs pendant la coupure (#18916)

    private func makeServedRow(
        _ conversationId: String,
        version: Int,
        isPinned: Bool = false,
        isMuted: Bool = false,
        isArchived: Bool = false,
        updatedAt: Date = Date(timeIntervalSince1970: 1_700_000_900)
    ) -> APIConversationPreferences {
        APIConversationPreferences(
            isPinned: isPinned, isMuted: isMuted, isArchived: isArchived, tags: [],
            categoryId: nil, reaction: nil, customName: nil, mentionsOnly: false, version: version,
            conversationId: conversationId, orderInCategory: nil, updatedAt: updatedAt
        )
    }

    /// Le rattrapage traverse un `debounce` de 250 ms puis la file sérialisée
    /// (#20341) : la relecture se SONDE, elle ne se suppose pas.
    private func trigger(
        _ signal: PassthroughSubject<Void, Never>, on env: BridgeEnv,
        untilAsked count: Int, by feed: ServedPreferencesFeed
    ) async {
        signal.send(())
        _ = await waitUntil { feed.asked.count >= count }
        await env.bridge.awaitPendingEvents()
    }

    /// #26646 — les listes jointes à la lecture des préférences suffisent : aucune route unitaire ne part.
    func test_didReconnect_withTheListsJoined_readsNoUnitRoute() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let writer = MockCategoryWriter()
        let categories = UserCategoryStore(service: writer)
        let feed = ServedPreferencesFeed([])
        let row = APIConversationPreferences(
            isPinned: true, version: 5, conversationId: "c1", updatedAt: Date(timeIntervalSince1970: 1_700_000_500))
        let env = BridgeEnv(
            store: store, categoryStore: categories, servedPreferences: feed,
            joined: PreferencesSnapshot(
                preferences: .defaults,
                categories: [ConversationCategory(id: "cat-1", name: "Work", color: nil, icon: nil, order: 0, isExpanded: true)],
                conversations: [row]))

        env.didReconnect.send(())

        let pinned = await waitUntil { await store.conversation(id: "c1")?.userState.isPinned == true }
        let listed = await categories.categories().map(\.id)
        XCTAssertTrue(pinned)
        XCTAssertEqual(listed, ["cat-1"])
        XCTAssertEqual(writer.listCallCount, 0)
        XCTAssertEqual(feed.asked.count, 0)
    }

    /// L'iPhone dormait quand le web a épinglé et archivé « c1 ». La passerelle
    /// n'écrit que `UserConversationPreferences` : ni `/sync` ni le delta ne
    /// resservent la ligne, et la diffusion manquée n'est jamais rejouée.
    func test_didReconnect_whenPreferencesChangedElsewhere_appliesServedPreferences() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let feed = ServedPreferencesFeed([[], [makeServedRow("c1", version: 3, isPinned: true, isArchived: true)]])
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()), servedPreferences: feed)
        await trigger(env.didConnect, on: env, untilAsked: 1, by: feed)

        await trigger(env.didReconnect, on: env, untilAsked: 2, by: feed)

        let state = await store.conversation(id: "c1")?.userState
        XCTAssertEqual(state?.isArchived, true, "la reconnexion relit les préférences servies")
        XCTAssertEqual(state?.isPinned, true)
        XCTAssertEqual(state?.version, 3)
    }

    /// La ligne servie par `/user-preferences/conversations` ne porte pas
    /// `clearHistoryBefore` : un rattrapage branché sur `applyRemote` l'aurait
    /// remis à `nil`, et l'historique effacé serait réapparu.
    func test_didReconnect_servedRowWithoutClearHistory_keepsLocalClearHistoryBefore() async {
        let store = makeStore()
        let clearedAt = Date(timeIntervalSince1970: 1_700_000_500)
        var cleared = makeConv(id: "c1")
        cleared.userState.clearHistoryBefore = clearedAt
        await store.hydrate(cleared)
        let feed = ServedPreferencesFeed([[], [makeServedRow("c1", version: 2, isArchived: true)]])
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()), servedPreferences: feed)
        await trigger(env.didConnect, on: env, untilAsked: 1, by: feed)

        await trigger(env.didReconnect, on: env, untilAsked: 2, by: feed)

        let state = await store.conversation(id: "c1")?.userState
        XCTAssertEqual(state?.isArchived, true, "le champ servi s'applique")
        XCTAssertEqual(state?.clearHistoryBefore, clearedAt, "le champ que la route ne sert pas ne s'efface pas")
    }

    /// `didReconnect` ne part pas au premier connect : quand la connexion
    /// trouve le store VIDE, le démarrage à froid se rattrape à la PREMIÈRE
    /// hydratation qui la suit — une seule fois (#20341).
    func test_firstHydration_catchesUpPreferencesChangedWhileTheAppWasClosed() async {
        let store = makeStore()
        let categories = MockCategoryWriter()
        let feed = ServedPreferencesFeed([[makeServedRow("c1", version: 4, isMuted: true)]])
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: categories), servedPreferences: feed)
        env.didConnect.send(())
        _ = await waitUntil { categories.listCallCount >= 1 }
        await env.bridge.awaitPendingEvents()
        XCTAssertEqual(feed.asked.count, 0, "un store vide ne reçoit pas de préférences : le geste attend l'hydratation")

        await store.hydrate(makeConv(id: "c1"))
        await store.hydrate(makeConv(id: "c2"))
        _ = await waitUntil { feed.asked.count >= 1 }
        await env.bridge.awaitPendingEvents()

        let state = await store.conversation(id: "c1")?.userState
        XCTAssertEqual(state?.isMuted, true, "la première hydratation relit les préférences servies")
        XCTAssertEqual(feed.asked.count, 1, "une seule relecture : la première hydratation, pas chacune")
    }

    /// La route trie `updatedAt desc` : la relecture suivante ne demande que ce
    /// qui a changé depuis la ligne servie la plus récente — l'horloge du
    /// SERVEUR, jamais celle de l'appareil.
    func test_didReconnect_asksOnlyForPreferencesChangedSinceTheNewestServed() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let newest = Date(timeIntervalSince1970: 1_700_000_900)
        let feed = ServedPreferencesFeed([[
            makeServedRow("c1", version: 2, isPinned: true, updatedAt: newest),
            makeServedRow("c2", version: 1, updatedAt: newest.addingTimeInterval(-60))
        ]])
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()), servedPreferences: feed)
        await trigger(env.didConnect, on: env, untilAsked: 1, by: feed)

        await trigger(env.didReconnect, on: env, untilAsked: 2, by: feed)

        XCTAssertEqual(feed.asked, [nil, newest], "la première relecture lit tout, la suivante part du filigrane servi")
    }

    // MARK: ConversationStore routes

    func test_conversationDeleted_routesToApplyConversationDeleted() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        env.deleted.send(ConversationDeletedSocketEvent(userId: "u", conversationId: "c1"))

        let removed = await waitUntil { await store.conversation(id: "c1") == nil }
        XCTAssertTrue(removed, "bridge must route conversation:deleted → applyConversationDeleted")
    }

    func test_conversationObsoleted_routesToApplyConversationDeleted() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        env.obsoleted.send(ConversationObsoletedEvent(
            conversationId: "c1", obsoletedBy: "admin-1",
            obsoletedAt: "2026-11-02T10:00:00.000Z", purgeAfter: "2026-11-04T10:00:00.000Z"
        ))

        let removed = await waitUntil { await store.conversation(id: "c1") == nil }
        XCTAssertTrue(removed, "une conversation rendue obsolète quitte le store de chaque membre")
    }

    // MARK: - Les trois AUTRES fins d'appartenance
    //
    // `conversation:deleted` (« supprimer pour moi ») n'est qu'une des quatre
    // manières dont une conversation cesse d'être la mienne. Les trois autres —
    // partir, être retiré, être banni — arrivent par `participant-left` /
    // `participant-banned`, et le store les ignorait : la conversation restait
    // en RAM, son non-lu pesant sur l'agrégat inter-conversations, alors que
    // `GET /conversations` ne la sert plus.
    //
    // Le DELTA les unifie déjà côté serveur (`deletedConversationIds`,
    // `delta-tombstones.ts`) ; seul le chemin temps réel les séparait.

    private func makeLeftEvent(conversationId: String, userId: String) throws -> ParticipantLeftEvent {
        let json = """
        {"conversationId": "\(conversationId)", "userId": "\(userId)",
         "displayName": "X", "leftAt": "2026-01-01T00:00:00.000Z", "memberCount": 2}
        """
        return try JSONDecoder().decode(ParticipantLeftEvent.self, from: Data(json.utf8))
    }

    private func makeBannedEvent(
        conversationId: String, userId: String, membershipEnded: Bool = true
    ) throws -> ParticipantBannedEvent {
        let json = """
        {"conversationId": "\(conversationId)", "userId": "\(userId)",
         "bannedBy": {"id": "admin"}, "bannedAt": "2026-01-01T00:00:00.000Z",
         "membershipEnded": \(membershipEnded), "memberCount": 2}
        """
        return try JSONDecoder().decode(ParticipantBannedEvent.self, from: Data(json.utf8))
    }

    func test_participantLeft_self_routesToApplyConversationDeleted() async throws {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        env.participantLeft.send(try makeLeftEvent(conversationId: "c1", userId: "me"))

        let removed = await waitUntil { await store.conversation(id: "c1") == nil }
        XCTAssertTrue(removed, "quitter depuis un autre appareil doit retirer la conversation du store")
    }

    func test_participantLeft_peer_leavesTheConversationInPlace() async throws {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        env.participantLeft.send(try makeLeftEvent(conversationId: "c1", userId: "someone-else"))

        try? await Task.sleep(nanoseconds: 100_000_000)
        let stillThere = await store.conversation(id: "c1")
        XCTAssertNotNil(stillThere, "le départ d'un PAIR ne retire rien de ma liste — il change un effectif")
    }

    func test_participantBanned_self_routesToApplyConversationDeleted() async throws {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        env.participantBanned.send(try makeBannedEvent(conversationId: "c1", userId: "me"))

        let removed = await waitUntil { await store.conversation(id: "c1") == nil }
        XCTAssertTrue(removed, "être banni doit retirer la conversation du store")
    }

    // `membershipEnded: false` dit que la cible était DÉJÀ partie. Le drapeau
    // protège un COMPTEUR, jamais une ligne : c'est justement le ban qui suit
    // un départ non synchronisé, donc le cas où la ligne fantôme est encore là.
    func test_participantBanned_self_removesEvenWhenNoMembershipWasEnded() async throws {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        env.participantBanned.send(
            try makeBannedEvent(conversationId: "c1", userId: "me", membershipEnded: false)
        )

        let removed = await waitUntil { await store.conversation(id: "c1") == nil }
        XCTAssertTrue(removed, "le court-circuit `membershipEnded` protège un compteur, pas une ligne")
    }

    // L'auth peut n'être pas encore résolue quand un événement arrive. Sans le
    // garde `me.isEmpty`, une identité vide des deux côtés retirerait une ligne
    // au hasard.
    func test_participantLeft_withoutAResolvedIdentity_removesNothing() async throws {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let env = BridgeEnv(
            store: store,
            categoryStore: UserCategoryStore(service: MockCategoryWriter()),
            currentUserId: nil
        )

        env.participantLeft.send(try makeLeftEvent(conversationId: "c1", userId: ""))

        try? await Task.sleep(nanoseconds: 100_000_000)
        let stillThere = await store.conversation(id: "c1")
        XCTAssertNotNil(stillThere, "sans identité résolue, aucun retrait ne doit avoir lieu")
    }

    func test_userPreferencesReordered_routesToApplyRemoteReorder() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        env.reordered.send(UserPreferencesReorderedSocketEvent(
            userId: "u",
            updates: [.init(conversationId: "c1", orderInCategory: 7)]
        ))

        let applied = await waitUntil {
            (await store.conversation(id: "c1"))?.userState.orderInCategory == 7
        }
        XCTAssertTrue(applied, "bridge must route user:preferences-reordered → applyRemoteReorder")
    }

    // MARK: user:preferences-updated (conversation scope)

    func test_userPreferencesUpdated_newerVersion_routesToApplyRemote() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))   // version 1, unpinned
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        env.prefsUpdated.send(makePrefsEvent(conversationId: "c1", version: 2, isPinned: true))

        let applied = await waitUntil {
            let s = (await store.conversation(id: "c1"))?.userState
            return s?.isPinned == true && s?.version == 2
        }
        XCTAssertTrue(applied, "bridge must route conversation-scope prefs → applyRemote")
    }

    func test_userPreferencesUpdated_staleVersion_dropped() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))   // version 1
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        // version 1 is NOT > local 1 → must be dropped, isPinned stays false.
        env.prefsUpdated.send(makePrefsEvent(conversationId: "c1", version: 1, isPinned: true))

        let pinned = await waitUntil { (await store.conversation(id: "c1"))?.userState.isPinned == true }
        XCTAssertFalse(pinned, "a non-newer version must be dropped by applyRemote")
    }

    func test_userPreferencesUpdated_reset_restoresDefaults() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        env.prefsUpdated.send(makePrefsEvent(conversationId: "c1", version: 2, isPinned: true))
        _ = await waitUntil { (await store.conversation(id: "c1"))?.userState.isPinned == true }

        env.prefsUpdated.send(makePrefsEvent(conversationId: "c1", version: 3, reset: true))

        let reset = await waitUntil {
            let s = (await store.conversation(id: "c1"))?.userState
            return s?.isPinned == false && s?.version == 3
        }
        XCTAssertTrue(reset, "reset must restore defaults while preserving the bumped version")
    }

    // MARK: readingMode relay (G-124)
    //
    // `readingMode` n'appartient PAS à `userState`/`RemotePreferencesPayload` —
    // c'est un canal SÉPARÉ (`onReadingModePreferenceChanged`), volontairement
    // découplé de `applyRemote`. Ces témoins couvrent ce canal seul ; les
    // trois au-dessus couvrent déjà `applyRemote` sans y toucher.

    func test_userPreferencesUpdated_relaysReadingModeThroughDedicatedCallback() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        // `SyncBox` et non un `var` capturé : `onReadingModePreferenceChanged`
        // est `@Sendable`, et sous Swift 6 muter une variable locale depuis une
        // telle fermeture est une ERREUR de compilation, pas un avertissement.
        // Le témoin lit d'ailleurs depuis un autre contexte que celui qui écrit
        // (`waitUntil` boucle pendant que le pont relaie) — la boîte à verrou
        // est donc la forme juste, pas seulement celle qui compile.
        let received = SyncBox<[(String, String)]>([])
        let env = BridgeEnv(
            store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()),
            onReadingModePreferenceChanged: { conversationId, readingMode in
                received.mutate { $0.append((conversationId, readingMode)) }
            }
        )

        env.prefsUpdated.send(makePrefsEvent(conversationId: "c1", version: 2, readingMode: "script"))

        let relayed = await waitUntil { received.value.contains { $0 == ("c1", "script") } }
        XCTAssertTrue(relayed, "un readingMode reçu doit atteindre le callback SANS transformation")
    }

    /// `reset == true` porte `preferences == nil` — rien à relayer, le
    /// callback ne doit PAS être invoqué (l'app garde sa valeur locale).
    func test_userPreferencesUpdated_reset_doesNotInvokeReadingModeCallback() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let callCount = SyncBox(0)
        let env = BridgeEnv(
            store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()),
            onReadingModePreferenceChanged: { _, _ in callCount.mutate { $0 += 1 } }
        )

        env.prefsUpdated.send(makePrefsEvent(conversationId: "c1", version: 2, reset: true))
        // Laisse le temps à un éventuel (mauvais) appel de se produire.
        _ = await waitUntil(timeout: 0.3) { false }

        XCTAssertEqual(callCount.value, 0, "reset ⇒ preferences nil ⇒ rien à relayer")
    }

    /// Un appelant qui ne branche rien (`onReadingModePreferenceChanged` par
    /// défaut `nil`) doit continuer de fonctionner exactement comme avant ce
    /// lot — `applyRemote` toujours routé, aucun crash sur l'appel optionnel.
    func test_userPreferencesUpdated_noReadingModeCallback_stillRoutesApplyRemote() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))

        env.prefsUpdated.send(makePrefsEvent(conversationId: "c1", version: 2, isPinned: true, readingMode: "resume"))

        let applied = await waitUntil { (await store.conversation(id: "c1"))?.userState.isPinned == true }
        XCTAssertTrue(applied, "l'absence de callback readingMode ne doit rien changer au chemin existant")
    }

    // MARK: read-status:updated

    func test_readStatus_currentUser_routesToApplyReadReceipt() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()), currentUserId: "me")

        let readAt = Date(timeIntervalSince1970: 1_700_001_000)
        env.readStatus.send(makeReadEvent(conversationId: "c1", userId: "me", lastReadAt: readAt, unreadCount: 0))

        let applied = await waitUntil { (await store.conversation(id: "c1"))?.userState.lastReadAt == readAt }
        XCTAssertTrue(applied, "bridge must route own read-status → applyReadReceipt")
    }

    func test_readStatus_foreignUser_ignored() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()), currentUserId: "me")

        let readAt = Date(timeIntervalSince1970: 1_700_001_000)
        // A PEER reading must NOT advance our own read cursor.
        env.readStatus.send(makeReadEvent(conversationId: "c1", userId: "someone-else", lastReadAt: readAt, unreadCount: 0))

        let leaked = await waitUntil { (await store.conversation(id: "c1"))?.userState.lastReadAt != nil }
        XCTAssertFalse(leaked, "a peer's read receipt must not touch the current user's cursor")
    }

    func test_readStatus_anonymousActor_ignored() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()), currentUserId: "me")

        let readAt = Date(timeIntervalSince1970: 1_700_001_000)
        // An ANONYMOUS actor has no `User` row, so the gateway sends `userId: null`
        // — a real case on share-link conversations, where the automatic delivery
        // receipt now reaches anonymous participants. Nil matches nobody, which is
        // exactly right: it must not be mistaken for "this is me".
        env.readStatus.send(makeReadEvent(conversationId: "c1", userId: nil, lastReadAt: readAt, unreadCount: 0))

        let leaked = await waitUntil { (await store.conversation(id: "c1"))?.userState.lastReadAt != nil }
        XCTAssertFalse(leaked, "an anonymous actor's receipt must not touch the current user's cursor")
    }

    func test_readStatus_receivedType_ignored() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()), currentUserId: "me")

        let readAt = Date(timeIntervalSince1970: 1_700_001_000)
        // A 'received' (delivery) event must never advance the read cursor.
        env.readStatus.send(makeReadEvent(conversationId: "c1", userId: "me", lastReadAt: readAt, unreadCount: 0, type: "received"))

        let leaked = await waitUntil { (await store.conversation(id: "c1"))?.userState.lastReadAt != nil }
        XCTAssertFalse(leaked, "a 'received' delivery event must not touch the read cursor")
    }

    func test_readStatus_missingFields_ignored() async {
        let store = makeStore()
        await store.hydrate(makeConv(id: "c1"))
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()), currentUserId: "me")

        let readAt = Date(timeIntervalSince1970: 1_700_001_000)
        // lastReadAt present but unreadCount absent (partial/legacy payload):
        // must be dropped, never coerced to a bogus unreadCount = 0.
        env.readStatus.send(makeReadEvent(conversationId: "c1", userId: "me", lastReadAt: readAt, unreadCount: nil))

        let applied = await waitUntil { (await store.conversation(id: "c1"))?.userState.lastReadAt != nil }
        XCTAssertFalse(applied, "a read event missing unreadCount must not be applied")
    }

    // MARK: UserCategoryStore routes

    func test_categoryCreated_routesToApplyRemoteCreated() async {
        let categoryStore = UserCategoryStore(service: MockCategoryWriter())
        let env = BridgeEnv(store: makeStore(), categoryStore: categoryStore)

        let cat = ConversationCategory(id: "cat-7", name: "Work", color: nil, icon: nil, order: 0, isExpanded: true)
        env.categoryCreated.send(CategorySocketEvent(userId: "u", category: cat))

        let added = await waitUntil { await categoryStore.categories().contains { $0.id == "cat-7" } }
        XCTAssertTrue(added, "bridge must route category:created → UserCategoryStore.applyRemote(.created)")
    }

    func test_categoryDeleted_routesToApplyRemoteDeleted() async {
        let categoryStore = UserCategoryStore(service: MockCategoryWriter())
        let env = BridgeEnv(store: makeStore(), categoryStore: categoryStore)
        await categoryStore.applyRemote(.created(
            ConversationCategory(id: "cat-9", name: "Temp", color: nil, icon: nil, order: 0, isExpanded: true)
        ))

        env.categoryDeleted.send(CategoryDeletedSocketEvent(userId: "u", categoryId: "cat-9"))

        let removed = await waitUntil { await categoryStore.categories().contains { $0.id == "cat-9" } == false }
        XCTAssertTrue(removed, "bridge must route category:deleted → UserCategoryStore.applyRemote(.deleted)")
    }

    /// `user:updated` — la gateway le diffuse depuis des mois et iOS n'avait
    /// aucun listener : le bridge est le maillon qui manquait entre le socket
    /// et la ligne de liste.
    func test_userUpdated_routesToApplyUserUpdated() async {
        let store = makeStore()
        let env = BridgeEnv(store: store, categoryStore: UserCategoryStore(service: MockCategoryWriter()))
        await store.hydrate(MeeshyConversation(
            id: "conv-1", identifier: "conv-1", type: .direct, title: "Alice Smith",
            lastMessageAt: Date(timeIntervalSince1970: 1_700_000_000),
            createdAt: Date(timeIntervalSince1970: 1_700_000_000),
            updatedAt: Date(timeIntervalSince1970: 1_700_000_000),
            participantUserId: "u-1", participantUsername: "alice"
        ))

        let json = """
        {"userId":"u-1","changes":{"displayName":"Bob Jones","firstName":null,"lastName":null,"username":"bob"}}
        """
        let event = try! JSONDecoder().decode(UserUpdatedEvent.self, from: Data(json.utf8))
        env.userUpdated.send(event)

        let renamed = await waitUntil { await store.conversation(id: "conv-1")?.title == "Bob Jones" }
        XCTAssertTrue(renamed, "bridge must route user:updated → ConversationStore.applyUserUpdated")
    }
}
