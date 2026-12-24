import Foundation
import MeeshyCore
import Testing
@testable import MeeshySDK

/// #26334, #26356 — la durée de vie des messages et le fond de tous vivent sur la CONVERSATION :
/// servis par la liste, le détail et `/sync`, changés par `conversation:updated`, gardés en cache.
struct ConversationCommonSettingsSyncTests {

    private let instant = Date(timeIntervalSince1970: 1_700_000_000)
    private let azur = SharedConversationBackground(.solid(color: "azur"))
    private let sable = SharedConversationBackground(.solid(color: "sable"))

    private func served(_ extra: String) throws -> MeeshyConversation {
        let json = #"{"id":"c1","type":"direct","createdAt":"2026-12-01T00:00:00Z"\#(extra)}"#
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(APIConversation.self, from: Data(json.utf8)).toConversation(currentUserId: "me")
    }

    private func announced(_ extra: String) throws -> ConversationUpdatedEvent {
        let json = #"{"conversationId":"c1","updatedAt":"2026-12-24T10:00:00Z"\#(extra)}"#
        return try JSONDecoder().decode(ConversationUpdatedEvent.self, from: Data(json.utf8))
    }

    private func conversation(
        id: String = "c1", lifetime: Int? = nil, background: SharedConversationBackground? = nil
    ) -> MeeshyConversation {
        var conversation = MeeshyConversation(
            id: id, identifier: id, type: .direct, lastMessageAt: instant, createdAt: instant, updatedAt: instant
        )
        conversation.messageLifetimeSeconds = lifetime
        conversation.sharedBackground = background
        return conversation
    }

    private func makeStore() -> ConversationStore {
        let path = FileManager.default.temporaryDirectory.appendingPathComponent("common-settings-\(UUID().uuidString).db").path
        return ConversationStore(
            preferenceService: MockPreferenceWriter(),
            conversationService: MockLifecycleWriter(),
            outbox: ConversationStateOutbox(dbPath: path)
        )
    }

    // MARK: Servis

    @Test func test_served_bothSettingsReachTheConversation() throws {
        let conversation = try served(#","messageLifetimeSeconds":43200,"sharedBackground":{"v":1,"background":{"kind":"solid","color":"azur"}}"#)
        #expect(conversation.messageLifetimeSeconds == 43_200)
        #expect(conversation.sharedBackground == azur)
    }

    @Test func test_served_nothing_isDisabledAndWithoutCommonBackground() throws {
        for extra in ["", #","messageLifetimeSeconds":null,"sharedBackground":null"#] {
            let conversation = try served(extra)
            #expect(conversation.messageLifetimeSeconds == nil)
            #expect(conversation.sharedBackground == nil)
        }
    }

    @Test func test_served_unreadableBackground_neverDropsTheConversation() throws {
        let conversation = try served(#","sharedBackground":{"v":9,"background":{"kind":"hologram"}}"#)
        #expect(conversation.id == "c1")
        #expect(conversation.sharedBackground == nil)
    }

    // MARK: Cache

    @Test func test_cache_roundTrip_keepsBoth_andReadsAnOlderRow() throws {
        let kept = conversation(lifetime: 3_600, background: sable)
        let reopened = try JSONDecoder().decode(MeeshyConversation.self, from: JSONEncoder().encode(kept))
        #expect(reopened.messageLifetimeSeconds == 3_600)
        #expect(reopened.sharedBackground == sable)

        let older = try JSONDecoder().decode(MeeshyConversation.self, from: JSONEncoder().encode(conversation()))
        #expect(older.messageLifetimeSeconds == nil)
        #expect(older.sharedBackground == nil)
    }

    // MARK: Annoncés

    @Test func test_announced_absentKeys_changeNothing() throws {
        let known = conversation(lifetime: 3_600, background: sable)
        #expect(try announced(#","title":"Autre""#).commonSettings == .unchanged)
        #expect(known.adoptingCommonSettings(try announced(#","title":"Autre""#)) == nil)
    }

    @Test func test_announced_null_turnsBothOff() throws {
        let known = conversation(lifetime: 3_600, background: sable)
        let next = try #require(known.adoptingCommonSettings(try announced(#","messageLifetimeSeconds":null,"sharedBackground":null"#)))
        #expect(next.messageLifetimeSeconds == nil)
        #expect(next.sharedBackground == nil)
    }

    @Test func test_announced_oneOfThem_leavesTheOther() throws {
        let known = conversation(lifetime: 3_600, background: sable)
        let next = try #require(known.adoptingCommonSettings(try announced(#","messageLifetimeSeconds":86400"#)))
        #expect(next.messageLifetimeSeconds == 86_400)
        #expect(next.sharedBackground == sable)
    }

    @Test func test_announced_theSameValue_orAnotherConversation_changesNothing() throws {
        #expect(conversation(lifetime: 3_600).adoptingCommonSettings(try announced(#","messageLifetimeSeconds":3600"#)) == nil)
        #expect(conversation(id: "autre").adoptingCommonSettings(try announced(#","messageLifetimeSeconds":3600"#)) == nil)
    }

    @Test func test_store_announcedSettings_areWrittenLikeTheOtherOnes() async throws {
        let store = makeStore()
        await store.hydrate(conversation())
        let event = try announced(#","messageLifetimeSeconds":43200,"sharedBackground":{"v":1,"background":{"kind":"solid","color":"azur"}}"#)
        await store.applyConversationUpdated(ConversationStoreSocketBridge.mapConversationUpdated(event))
        let after = try #require(await store.conversation(id: "c1"))
        #expect(after.messageLifetimeSeconds == 43_200)
        #expect(after.sharedBackground == azur)
    }

    // MARK: Rattrapés

    @Test func test_deltaSync_carriesBoth_includingTheirRemoval() {
        let known = conversation(lifetime: 3_600, background: sable)
        let changed = ConversationDeltaRules.fusionneLigneDeSync(existante: known, recue: conversation(lifetime: 86_400, background: azur))
        #expect(changed.messageLifetimeSeconds == 86_400)
        #expect(changed.sharedBackground == azur)
        let removed = ConversationDeltaRules.fusionneLigneDeSync(existante: known, recue: conversation())
        #expect(removed.messageLifetimeSeconds == nil)
        #expect(removed.sharedBackground == nil)
    }

    /// Un fil resté ouvert pendant une coupure n'a reçu aucune annonce : la liste rafraîchie le lui dit.
    @Test func test_refreshedList_tellsTheOpenThread_andAFirstSeedDoesNot() async throws {
        let id = "conv-\(UUID().uuidString)"
        let heard = Locked([ConversationCommonSettingsUpdate]())
        let token = NotificationCenter.default.addObserver(
            forName: ConversationCommonSettingsChange.notification, object: nil, queue: nil
        ) { note in
            guard let update = ConversationCommonSettingsChange.update(in: note, for: id) else { return }
            heard.mutate { $0.append(update) }
        }
        defer { NotificationCenter.default.removeObserver(token) }

        let store = makeStore()
        await store.hydrateMetadata([conversation(id: id, lifetime: 3_600)])
        #expect(heard.read { $0 } == [])

        await store.hydrateMetadata([conversation(id: id, lifetime: 3_600, background: azur)])
        #expect(heard.read { $0 } == [ConversationCommonSettingsUpdate(messageLifetimeSeconds: .replaced(3_600), sharedBackground: .replaced(azur))])

        await store.hydrateMetadata([conversation(id: id, lifetime: 3_600, background: azur)])
        #expect(heard.read { $0 }.count == 1)
    }

    /// La ligne de liste ouvre le fil avec la valeur qu'elle a rendue : un réglage commun qui change la rend de nouveau.
    @Test func test_renderFingerprint_followsBothSettings() {
        let base = conversation().renderFingerprint
        #expect(conversation(lifetime: 3_600).renderFingerprint != base)
        #expect(conversation(background: azur).renderFingerprint != base)
    }
}
