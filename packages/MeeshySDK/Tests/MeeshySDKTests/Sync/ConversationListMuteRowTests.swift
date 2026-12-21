import XCTest
@testable import MeeshySDK

/// LA LIGNE MUETTE (#25185) — « Talkie Un : » et plus rien après.
///
/// Recette du 2026-12-20 : le dernier message est une position partagée
/// (contenu vide, lieu dans `metadata.location`). Après la lecture d'un vocal
/// plus haut dans le fil, la ligne perd son épingle, et son aperçu étant vide
/// par construction, il ne reste que l'auteur. Elle survit au redémarrage à
/// froid (le cache la grave) et au delta (`/sync` ne sert pas l'aperçu).
///
/// Deux moitiés : la SOURCE (un événement qui nomme le MÊME message sans
/// porter de lieu ne dit rien du lieu, il ne l'efface donc pas) et la
/// RÉPARATION au chargement d'une ligne déjà gravée muette, depuis le message
/// que le cache des messages tient.
final class ConversationListMuteRowTests: XCTestCase {

    private static let at = Date(timeIntervalSince1970: 1_788_512_400)
    private static let notreDame = SharedPlace(
        latitude: 48.853, longitude: 2.3499, name: "Notre-Dame de Paris", address: "Parvis Notre-Dame, Paris"
    )

    private func positionRow(id: String = "c-mute", pinned: Bool = true) -> MeeshyConversation {
        var row = MeeshyConversation(
            id: id, identifier: id, type: .direct,
            lastMessageAt: Self.at, createdAt: Self.at, updatedAt: Self.at
        )
        row.lastMessageId = "m-position"
        row.lastMessagePreview = ""
        row.lastMessageSenderName = "Talkie Un"
        row.lastMessageNature = LastMessageNature(messageType: "text")
        row.lastMessageLocation = pinned ? Self.notreDame : nil
        return row
    }

    private func positionMessage(id: String = "m-position", conversationId: String = "c-mute") -> MeeshyMessage {
        var message = TestFactories.makeMessage(
            id: id, conversationId: conversationId, senderId: "u-un", content: "", createdAt: Self.at
        )
        message.location = Self.notreDame
        return message
    }

    // MARK: - La source : un événement du MÊME message ne retire pas l'épingle

    func test_merging_sameMessageEventWithoutLocation_keepsThePin() {
        let event = ConversationUpdatedStoreEvent(
            conversationId: "c-mute",
            lastMessageAt: Self.at,
            lastMessage: .replaced("m-position"),
            lastMessagePreview: ""
        )

        let merged = ConversationStoreMergeRules.merging(positionRow(), with: event) ?? positionRow()

        XCTAssertEqual(merged.lastMessageLocation?.name, "Notre-Dame de Paris",
            "un payload qui nomme le MÊME message sans clé `location` ne dit rien du lieu : l'effacer rend la ligne muette")
    }

    func test_merging_otherMessageEventWithoutLocation_dropsThePreviousPin() {
        let event = ConversationUpdatedStoreEvent(
            conversationId: "c-mute",
            lastMessageAt: Self.at.addingTimeInterval(60),
            lastMessage: .replaced("m-texte"),
            lastMessagePreview: "Bonsoir"
        )

        let merged = ConversationStoreMergeRules.merging(positionRow(), with: event)

        XCTAssertNil(merged?.lastMessageLocation,
            "un AUTRE message sans lieu remplace celui qui en avait un : l'épingle du précédent ne survit pas")
        XCTAssertEqual(merged?.lastMessagePreview, "Bonsoir")
    }

    // MARK: - Le constat

    func test_isMute_emptyPreviewWithNothingElse_isMute() {
        XCTAssertTrue(ConversationListMuteRow.isMute(positionRow(pinned: false)))
    }

    func test_isMute_pinnedPosition_isNotMute() {
        XCTAssertFalse(ConversationListMuteRow.isMute(positionRow(pinned: true)))
    }

    func test_isMute_rowWithoutLastMessage_isNotMute() {
        var row = positionRow(pinned: false)
        row.lastMessageId = nil
        XCTAssertFalse(ConversationListMuteRow.isMute(row), "« Nouvelle conversation » n'est pas une ligne muette")
    }

    // MARK: - La réparation au chargement

    func test_repaired_muteRowAndItsMessage_takesTheMessagePlace() {
        let facet = LastMessageFacet(message: positionMessage(), preview: "")

        let repaired = ConversationListMuteRow.repaired([positionRow(pinned: false)], with: ["c-mute": facet])

        XCTAssertEqual(repaired?.first?.lastMessageLocation?.name, "Notre-Dame de Paris")
    }

    func test_repaired_muteVoiceRow_takesTheVoiceAttachment() {
        var row = positionRow(pinned: false)
        row.lastMessageId = "m-vocal"
        row.lastMessageNature = LastMessageNature(messageType: "audio")
        var vocal = TestFactories.makeMessage(id: "m-vocal", conversationId: "c-mute", content: "", createdAt: Self.at)
        vocal.attachments = [MeeshyMessageAttachment(id: "a-vocal", mimeType: "audio/mp4")]
        let facet = LastMessageFacet(message: vocal, preview: "")

        let repaired = ConversationListMuteRow.repaired([row], with: ["c-mute": facet])

        XCTAssertEqual(repaired?.first?.lastMessageAttachments.first?.mimeType, "audio/mp4",
            "le vocal se décrit par sa pièce jointe (« 🎤 Message vocal · 0:08 ») : la ligne la retrouve")
    }

    func test_repaired_facetOfAnotherMessage_leavesTheRowAlone() {
        let facet = LastMessageFacet(message: positionMessage(id: "m-plus-recent"), preview: "")

        XCTAssertNil(ConversationListMuteRow.repaired([positionRow(pinned: false)], with: ["c-mute": facet]),
            "la réparation ne décrit que le message que la ligne NOMME, jamais un autre")
    }

    func test_repair_muteRowInCache_readsItsPlaceFromTheCachedMessage() async throws {
        let engine = ConversationSyncEngine(
            cache: .shared,
            conversationService: MockConversationService(),
            messageService: MockMessageService(),
            messageSocket: MockMessageSocket(),
            socialSocket: MockSocialSocket(),
            api: MockAPIClient()
        )
        await CacheCoordinator.shared.conversations.invalidate(for: "list")
        try await CacheCoordinator.shared.conversations.save([positionRow(pinned: false)], for: "list")
        try await CacheCoordinator.shared.messages.save([positionMessage()], for: "c-mute")

        await ConversationListMuteRow.repair(for: engine)

        let row = await CacheCoordinator.shared.conversations.load(for: "list").snapshot()?.first { $0.id == "c-mute" }
        XCTAssertEqual(row?.lastMessageLocation?.name, "Notre-Dame de Paris",
            "une ligne gravée muette se répare au chargement depuis le message que le cache tient, sans réseau")
        await CacheCoordinator.shared.conversations.invalidate(for: "list")
        await CacheCoordinator.shared.messages.invalidate(for: "c-mute")
    }
}
