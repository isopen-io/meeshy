import XCTest
import MeeshyE2EE
import MeeshySDK
@testable import Meeshy

/// **E2 de #23142 — le destinataire PROUVE le sticker scellé (#23431).** Le serveur ne voit pas la référence : un
/// contenu déchiffré qui porte `sticker` ne se rend comme sticker qu'une fois jugé contre le manifeste de sa
/// version, dont l'empreinte doit égaler `stickerRevision`. Sinon — empreinte altérée, item inconnu, manifeste
/// injoignable — le message se lit par son texte de repli, sous « Sticker indisponible ». Jamais la référence non
/// prouvée, jamais un indicateur d'attente.
@MainActor
final class SealedStickerReceptionTests: XCTestCase {
    private typealias Fixtures = SealedStickerFixtures
    private let conversationId = "00000000000000000000cd01"
    private let peer = "00000000000000000000cd77"

    private func sealedRow(sticker: MessageSticker? = nil) -> MeeshyMessage {
        var message = MeeshyMessage(
            id: "m1", clientMessageId: "cid_1", conversationId: conversationId, senderId: "p1",
            content: E2EEWire.contentPlaceholder, isEncrypted: true, encryptionMode: "e2ee", senderUserId: peer
        )
        message.sticker = sticker
        return message
    }

    private func content(_ text: String, sticker: StickerReference? = nil, revision: String? = nil) -> E2EEContent {
        E2EEContent(text: text, language: "fr", replyTo: nil, conversationId: conversationId, clientMessageId: "cid_1",
                    sentAt: Date(), sticker: sticker, stickerRevision: revision)
    }

    private func packContent(revision: String = SealedStickerFixtures.digest, key: String = "instant-soleil") throws -> E2EEContent {
        let slots = key == "instant-soleil" ? ["ville": "Dakar", "temp": "31°"] : [:]
        return content("🌞 31° Dakar", sticker: .pack(try Fixtures.pack(key, alt: "🌞", slots: slots)), revision: revision)
    }

    /// La cellule telle que le fil la rend : le coffre lu, les stickers jugés, la ligne du magasin reposée.
    private func renderedCell(_ content: E2EEContent, manifests: StubStickerManifests,
                              row: MeeshyMessage? = nil) async -> (cell: MeeshyMessage, clear: EndToEndThreadClear) {
        let endToEnd = MockEndToEndMessaging()
        endToEnd.store(.readable(content, senderUserId: peer), for: "m1")
        let clear = EndToEndThreadClear(stickers: SealedStickerProofs(manifests: manifests, prism: { ["fr"] }))
        var messages = [row ?? sealedRow()]
        await clear.resolve(&messages, from: endToEnd, conversationId: conversationId, account: "me")
        var cell = row ?? sealedRow()
        clear.apply(to: &cell, conversationId: conversationId)
        return (cell, clear)
    }

    private func waitForVerdict(of clear: EndToEndThreadClear, file: StaticString = #filePath, line: UInt = #line) async {
        for _ in 0..<200 where clear.stickers.verdicts["m1"] == nil {
            try? await Task.sleep(nanoseconds: 5_000_000)
        }
        XCTAssertNotNil(clear.stickers.verdicts["m1"], "le verdict finit par tomber", file: file, line: line)
    }

    // MARK: - Prouvé

    func test_aProvenPackSticker_isDrawnByItsReference_withTheManifestAlt() async throws {
        let rendered = await renderedCell(try packContent(), manifests: StubStickerManifests(stored: try Fixtures.manifest()))

        guard case .pack(let ref)? = rendered.cell.sticker?.ref else { return XCTFail("le sticker prouvé se dessine par sa référence") }
        XCTAssertEqual(ref.alt, "☀️", "l'alt affiché est celui du manifeste, jamais celui que le contenu prétend")
        XCTAssertEqual(ref.slots, ["ville": "Dakar", "temp": "31°"])
        XCTAssertEqual(rendered.cell.content, "🌞 31° Dakar", "le texte de repli reste le texte du message (citation, recherche)")
        XCTAssertEqual(rendered.clear.stickers.verdicts["m1"]?.provenReference, .pack(ref))
    }

    func test_aProvenEmoji_isDrawnByItsGlyph_withoutManifest() async throws {
        let emoji = StickerReference.emoji(try XCTUnwrap(EmojiStickerRef(glyph: "😀")))

        let rendered = await renderedCell(content("😀", sticker: emoji), manifests: StubStickerManifests())

        XCTAssertEqual(rendered.cell.sticker?.ref, emoji)
    }

    // MARK: - Refusé

    func test_anAlteredDigest_fallsBackToTheSealedText_underStickerUnavailable() async throws {
        let rendered = await renderedCell(try packContent(revision: Fixtures.otherDigest),
                                          manifests: StubStickerManifests(stored: try Fixtures.manifest()))

        XCTAssertNil(rendered.cell.sticker, "un manifeste qui ne porte pas l'empreinte scellée ne prouve rien")
        XCTAssertEqual(rendered.cell.content, SealedStickerProofs.unavailableNotice(over: "🌞 31° Dakar"))
        XCTAssertTrue(rendered.cell.content.hasSuffix("\n🌞 31° Dakar"))
        XCTAssertEqual(rendered.clear.stickers.verdicts["m1"], .refused)
    }

    func test_anUnknownItem_fallsBackToTheSealedText() async throws {
        let rendered = await renderedCell(try packContent(key: "inconnu"), manifests: StubStickerManifests(stored: try Fixtures.manifest()))

        XCTAssertNil(rendered.cell.sticker)
        XCTAssertEqual(rendered.cell.content, SealedStickerProofs.unavailableNotice(over: "🌞 31° Dakar"))
    }

    func test_aPaidPack_fallsBackToTheSealedText() async throws {
        let rendered = await renderedCell(try packContent(), manifests: StubStickerManifests(stored: try Fixtures.manifest(price: 199)))

        XCTAssertNil(rendered.cell.sticker)
    }

    // MARK: - En attente, puis jugé

    func test_aManifestNotOnTheDevice_readsTheSealedText_thenTheStickerOnceProven() async throws {
        let manifests = StubStickerManifests(remote: try Fixtures.manifest())

        let first = await renderedCell(try packContent(), manifests: manifests)

        XCTAssertNil(first.cell.sticker, "jamais la référence non prouvée")
        XCTAssertEqual(first.cell.content, "🌞 31° Dakar", "en attendant : le texte, sans « indisponible » ni indicateur d'attente")
        await waitForVerdict(of: first.clear)
        var cell = sealedRow()
        first.clear.apply(to: &cell, conversationId: conversationId)
        XCTAssertNotNil(cell.sticker?.ref, "le manifeste téléchargé prouve le sticker, la cellule se reconfigure")
        XCTAssertEqual(manifests.downloadCount, 1)
    }

    func test_anUnknownRevision_answeredByTheServer_fallsBackToTheSealedText_underStickerUnavailable() async throws {
        let first = await renderedCell(try packContent(), manifests: StubStickerManifests(failure: .refused(status: 404)))
        await waitForVerdict(of: first.clear)

        var cell = sealedRow()
        first.clear.apply(to: &cell, conversationId: conversationId)

        XCTAssertNil(cell.sticker)
        XCTAssertEqual(cell.content, SealedStickerProofs.unavailableNotice(over: "🌞 31° Dakar"))
    }

    /// Une panne de TRANSPORT ne juge rien : la bulle garde le texte de repli, sans « indisponible », et le
    /// manifeste se redemande ; quand le réseau revient, le sticker se prouve et la cellule se repeint.
    func test_anUnreachableManifest_staysPending_thenIsRetried_andProven() async throws {
        let manifests = StubStickerManifests()
        let endToEnd = MockEndToEndMessaging()
        endToEnd.store(.readable(try packContent(), senderUserId: peer), for: "m1")
        let clear = EndToEndThreadClear(stickers: SealedStickerProofs(manifests: manifests, prism: { ["fr"] },
                                                                      retryPause: .milliseconds(20)))
        var messages = [sealedRow()]
        await clear.resolve(&messages, from: endToEnd, conversationId: conversationId, account: "me")
        for _ in 0..<100 where manifests.downloadCount == 0 { try? await Task.sleep(nanoseconds: 5_000_000) }

        var pending = sealedRow()
        clear.apply(to: &pending, conversationId: conversationId)
        XCTAssertNil(clear.stickers.verdicts["m1"], "un transport muet ne fige aucun refus")
        XCTAssertEqual(pending.content, "🌞 31° Dakar", "le texte de repli, jamais « indisponible » pour une panne")

        manifests.serve(try Fixtures.manifest())
        await waitForVerdict(of: clear)
        var cell = sealedRow()
        clear.apply(to: &cell, conversationId: conversationId)
        XCTAssertNotNil(cell.sticker?.ref)
        XCTAssertGreaterThanOrEqual(manifests.downloadCount, 2)
    }

    /// La bulle OPTIMISTE de mon envoi : la ligne du magasin ne porte que le littéral (loi du disque), le clair est
    /// au coffre sous l'identifiant client, et le manifeste que j'ai prouvé pour sceller est en cache : la bulle
    /// dessine la référence dès la première pose, sans attendre le réseau.
    func test_myOptimisticSealedSticker_isDrawnAtOnce_fromTheVaultAndTheCachedManifest() async throws {
        let endToEnd = MockEndToEndMessaging()
        let me = "00000000000000000000cd11"
        endToEnd.store(.readable(try packContent(), senderUserId: me), for: "cid_1")
        let manifests = StubStickerManifests(stored: try Fixtures.manifest())
        let clear = EndToEndThreadClear(stickers: SealedStickerProofs(manifests: manifests, prism: { ["fr"] }))
        let row = MeeshyMessage(
            id: "cid_1", clientMessageId: "cid_1", conversationId: conversationId, senderId: me,
            content: E2EEWire.contentPlaceholder, isEncrypted: true, encryptionMode: "e2ee", senderUserId: me,
            deliveryStatus: .sending, isMe: true
        )
        var messages = [row]

        await clear.resolve(&messages, from: endToEnd, conversationId: conversationId, account: me)
        var cell = row
        clear.apply(to: &cell, conversationId: conversationId)

        XCTAssertNotNil(cell.sticker?.ref, "la bulle optimiste dessine la référence prouvée")
        XCTAssertEqual(manifests.downloadCount, 0)
        XCTAssertEqual(BubbleContent(message: cell, translations: [], preferredTranslation: nil, currentUserId: me).sticker?.ref, cell.sticker?.ref,
                       "le modèle de la bulle passe par la référence (BubbleSticker.RenderSource.reference)")
    }

    // MARK: - Ce qui ne change pas

    func test_aStickerTheServerPutOnAnEncryptedRow_isNeverDrawn() async throws {
        let served = MessageSticker.byReference(.pack(try Fixtures.pack("salut", alt: "👋", slots: [:])))

        let rendered = await renderedCell(content("Bonjour"), manifests: StubStickerManifests(stored: try Fixtures.manifest()),
                                          row: sealedRow(sticker: served))

        XCTAssertNil(rendered.cell.sticker, "le sticker d'un message chiffré ne vient que de son contenu scellé")
        XCTAssertEqual(rendered.cell.content, "Bonjour")
    }

    func test_anOlderEncryptedTextMessage_readsExactlyAsBefore() async throws {
        let rendered = await renderedCell(content("Hola"), manifests: StubStickerManifests())

        XCTAssertEqual(rendered.cell.content, "Hola")
        XCTAssertNil(rendered.cell.sticker)
        XCTAssertTrue(rendered.clear.stickers.verdicts.isEmpty, "aucun sticker, aucun jugement")
    }

    func test_theThreadMessages_carryTheProvenSticker_too() async throws {
        let endToEnd = MockEndToEndMessaging()
        endToEnd.store(.readable(try packContent(), senderUserId: peer), for: "m1")
        let clear = EndToEndThreadClear(stickers: SealedStickerProofs(manifests: StubStickerManifests(stored: try Fixtures.manifest()),
                                                                      prism: { ["fr"] }))
        var messages = [sealedRow()]

        await clear.resolve(&messages, from: endToEnd, conversationId: conversationId, account: "me")

        XCTAssertNotNil(messages[0].sticker?.ref)
        XCTAssertEqual(messages[0].content, "🌞 31° Dakar", "le fil garde le texte de repli, jamais la mention « indisponible »")
    }
}
