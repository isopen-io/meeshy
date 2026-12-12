import XCTest
import GRDB
@testable import MeeshySDK

/// #23147 (lot I2) — un message `sticker` porte sa RÉFÉRENCE (`sticker.ref`) et aucune pièce jointe. Elle se
/// lit par la loi partagée sur les deux transports (REST, `message:new`), survit au cache GRDB, et laisse
/// intact le message d'avant la référence.
final class MessageStickerReferenceTests: XCTestCase {

    private static let packRef = #"{"kind":"pack","pack":"mee","rev":1,"key":"salut","alt":"👋","lang":"fr","slots":{"prenom":"Awa"}}"#

    private static func json(type: String = "sticker", sticker: String) -> String {
        """
        {"id":"m_ref","conversationId":"c_ref","senderId":"u1","content":"Awa","messageType":"\(type)",
         "createdAt":"2026-12-11T10:00:00.000Z","updatedAt":"2026-12-11T10:00:00.000Z","sticker":\(sticker)}
        """
    }

    private static func expectedPack() throws -> StickerReference {
        .pack(try XCTUnwrap(PackStickerRef(pack: "mee", rev: 1, key: "salut", alt: "👋", lang: "fr", slots: ["prenom": "Awa"])))
    }

    private func decode(_ json: String, _ preset: MeeshyCoders.Preset) throws -> APIMessage {
        try MeeshyCoders.decoder(preset).decode(APIMessage.self, from: Data(json.utf8))
    }

    func test_restAndSocket_decodeTheReferenceOfAStickerMessage() throws {
        for preset in [MeeshyCoders.Preset.api, .socket] {
            let api = try decode(Self.json(sticker: #"{"ref":\#(Self.packRef)}"#), preset)
            XCTAssertEqual(api.sticker?.ref, try Self.expectedPack(), "\(preset)")
            XCTAssertEqual(MeeshyMessage.MessageType.served(api.messageType), .sticker)
        }
    }

    func test_foreignKeysOfTheReference_stayOutsideAndNeverTravelBack() throws {
        let tampered = #"{"ref":{"kind":"pack","pack":"mee","rev":1,"key":"salut","alt":"👋","url":"https://evil.example/x.png","sha256":"00"}}"#
        let sticker = try XCTUnwrap(try decode(Self.json(sticker: tampered), .api).sticker)
        let encoded = try XCTUnwrap(String(data: try JSONEncoder().encode(sticker), encoding: .utf8))
        XCTAssertFalse(encoded.contains("evil.example"))
        XCTAssertFalse(encoded.contains("sha256"))
        XCTAssertNotNil(sticker.ref)
    }

    func test_unreadableReference_isAbsentButTheLegacyDescriptorStays() throws {
        let sticker = try XCTUnwrap(try decode(Self.json(sticker: #"{"emoji":"🔥","ref":{"kind":"pack","pack":"mee","rev":0,"key":"x","alt":"🔥"}}"#), .api).sticker)
        XCTAssertNil(sticker.ref)
        XCTAssertEqual(sticker.displayedEmoji, "🔥")
    }

    /// Un sticker servi par sa SEULE référence (média de fournisseur, `alt` qui n'est pas un emoji) reste un
    /// sticker : `ifWireWorthy` le garde. L'ancien chemin des bulles ne le dessine pas (ni gabarit ni emoji)
    /// tant que le lot I3 ne branche pas la bulle sur `StickerRefView`.
    func test_referenceOnlyPackSticker_isKeptButNotLegacyRenderable() throws {
        let sticker = try XCTUnwrap(try decode(Self.json(sticker: #"{"ref":\#(Self.packRef)}"#), .api).sticker)
        XCTAssertEqual(sticker.ifWireWorthy, sticker)
        XCTAssertFalse(sticker.isRenderable)
    }

    /// La forme que la passerelle SERT pour un item de pack à `alt` emoji : l'emoji hérité (`legacyEmojiOf`) à côté
    /// de la référence. L'ancien chemin des bulles dessine l'emoji ; la référence voyage avec lui.
    func test_servedPackShape_carriesTheLegacyEmojiAndTheReference() throws {
        let sticker = try XCTUnwrap(try decode(Self.json(sticker: #"{"emoji":"👋","ref":\#(Self.packRef)}"#), .api).sticker)
        XCTAssertEqual(sticker.ref, try Self.expectedPack())
        XCTAssertEqual(sticker.displayedEmoji, "👋")
        XCTAssertTrue(sticker.isRenderable)
    }

    func test_emojiSticker_carriesItsGlyphAndItsReference() throws {
        let object = try XCTUnwrap(try JSONSerialization.jsonObject(with: JSONEncoder().encode(MessageSticker.emoji("🎉"))) as? [String: Any])
        XCTAssertEqual(object["emoji"] as? String, "🎉")
        XCTAssertEqual(object["ref"] as? [String: String], ["kind": "emoji", "key": "1f389"])
    }

    func test_legacyMessage_isUnchanged() throws {
        let legacy = #"{"templateId":"love.heartFrame","slots":{"caption":"Toi"},"animation":"heartbeat","emoji":"❤️"}"#
        let api = try decode(Self.json(type: "image", sticker: legacy), .api)
        XCTAssertEqual(api.sticker, MessageSticker(templateId: "love.heartFrame", slots: ["caption": "Toi"],
                                                    animation: .heartbeat, emoji: "❤️"))
        XCTAssertNil(api.sticker?.ref)
        XCTAssertEqual(MeeshyMessage.MessageType.served(api.messageType), .image)
    }

    func test_grdbRoundTrip_keepsTheReferenceAndTheType() async throws {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        let actor = MessagePersistenceActor(dbWriter: queue)
        try await actor.upsertFromAPIMessages([try decode(Self.json(sticker: #"{"ref":\#(Self.packRef)}"#), .api)])

        let row = try XCTUnwrap(try actor.messages(for: "c_ref", limit: 10).first { $0.serverId == "m_ref" })
        let message = row.toMessage(currentUserId: "u_me")
        XCTAssertEqual(message.sticker?.ref, try Self.expectedPack())
        XCTAssertEqual(message.messageType, .sticker)
    }
}
