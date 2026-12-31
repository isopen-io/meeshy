import XCTest
@testable import MeeshySDK

/// #19307 — le filigrane du rattrapage des préférences est persisté par compte : un redémarrage ne relit que ce qui a
/// changé depuis, au lieu des 20 × 100 lignes.
final class ConversationPreferencesWatermarkTests: XCTestCase {

    private let stamp = Date(timeIntervalSince1970: 1_700_000_500)

    private func row(updatedAt: Date) -> APIConversationPreferences {
        APIConversationPreferences(isPinned: true, version: 2, updatedAt: updatedAt)
    }

    private func catchUp(
        as userId: String?, store: ConversationPreferencesWatermarkStore,
        asking: Locked<[Date?]>, serving rows: [APIConversationPreferences]
    ) async {
        await ConversationStoreSocketBridge.catchUpServedPreferences(
            into: ConversationStore(
                preferenceService: MockPreferenceWriter(),
                conversationService: MockLifecycleWriter(),
                outbox: ConversationStateOutbox(
                    dbPath: FileManager.default.temporaryDirectory
                        .appendingPathComponent("wm-outbox-\(UUID().uuidString).db").path)
            ),
            fetchingWith: { since in asking.mutate { $0.append(since) }; return rows },
            watermark: Locked<Date?>(nil),
            owner: { userId },
            persistedIn: store
        )
    }

    func test_catchUp_persistsTheServedWatermark_andARestartAsksOnlyWhatChangedSince() async {
        let store = ConversationPreferencesWatermarkStore.inMemory()
        let asked = Locked<[Date?]>([])

        await catchUp(as: "alice", store: store, asking: asked, serving: [row(updatedAt: stamp)])
        await catchUp(as: "alice", store: store, asking: asked, serving: [])

        XCTAssertEqual(asked.read { $0 }, [nil, stamp], "le second démarrage reprend au filigrane persisté")
    }

    /// #20764 — retiré de la liste des comptes, un compte se nomme encore par son filigrane.
    func test_accounts_namesWhoSynchronizedOnThisDevice() throws {
        let suite = "watermark-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set(1.0, forKey: "meeshy.conversationPrefsCatchUpWatermark.alice")
        defaults.set(1.0, forKey: "meeshy.autre.bob")

        XCTAssertEqual(ConversationPreferencesWatermarkStore.accounts(in: defaults), ["alice"])
    }

    func test_catchUp_theWatermarkIsPerAccount() async {
        let store = ConversationPreferencesWatermarkStore.inMemory()
        let asked = Locked<[Date?]>([])

        await catchUp(as: "alice", store: store, asking: asked, serving: [row(updatedAt: stamp)])
        await catchUp(as: "bob", store: store, asking: asked, serving: [])

        XCTAssertEqual(asked.read { $0 }, [nil, nil], "un autre compte repart de zéro")
    }

    /// Les deux comptes de l'appareil partagent une conversation : l'épingle de l'un ne se pose pas chez l'autre.
    func test_catchUp_whenTheAccountChangesDuringTheRead_appliesNothing() async {
        let conversations = ConversationStore(
            preferenceService: MockPreferenceWriter(),
            conversationService: MockLifecycleWriter(),
            outbox: ConversationStateOutbox(
                dbPath: FileManager.default.temporaryDirectory
                    .appendingPathComponent("wm-switch-\(UUID().uuidString).db").path))
        await conversations.hydrate(MeeshyConversation(
            id: "c1", identifier: "c1", type: .direct,
            lastMessageAt: stamp, createdAt: stamp, updatedAt: stamp,
            userState: ConversationUserState(version: 1)))
        let account = Locked("alice")
        let saved = ConversationPreferencesWatermarkStore.inMemory()
        let row = APIConversationPreferences(isPinned: true, version: 2, conversationId: "c1", updatedAt: stamp)

        let answered = await ConversationStoreSocketBridge.catchUpServedPreferences(
            into: conversations,
            fetchingWith: { _ in account.mutate { $0 = "bob" }; return [row] },
            watermark: Locked<Date?>(nil),
            owner: { account.read { $0 } },
            persistedIn: saved
        )

        let state = await conversations.conversation(id: "c1")?.userState
        XCTAssertEqual(state?.isPinned, false)
        XCTAssertFalse(answered)
        XCTAssertNil(saved.load("alice"))
        XCTAssertNil(saved.load("bob"))
    }
}
