import XCTest
import MeeshyE2EE
import MeeshySDK
@testable import Meeshy

/// **E2 de #23142 — un sticker part SCELLÉ dans une conversation chiffrée (#23431).** La référence et l'empreinte
/// du manifeste cité voyagent dans le contenu chiffré, sous un texte de repli ; le fil ne porte ni `sticker`, ni
/// type `sticker`, ni texte ; aucun octet n'est téléversé. Un pack dont le manifeste n'est pas sur l'appareil ne
/// part pas, et un sticker de bibliothèque garde le chemin d'aujourd'hui (#10789).
@MainActor
final class SealedStickerSendTests: XCTestCase {
    private typealias Fixtures = SealedStickerFixtures
    private let conversationId = "00000000000000000000cd01"
    private let peer = "00000000000000000000cd77"

    private func sealer(endToEnd: MockEndToEndMessaging = MockEndToEndMessaging(), modes: [String?] = [E2EEWire.mode]) -> EndToEndSendSealer {
        EndToEndSendSealer(
            conversationId: conversationId, encryptionModes: modes, isDirect: true,
            peerUserId: peer, senderUserId: "00000000000000000000cd11", endToEnd: endToEnd
        )
    }

    private func context() -> SendAttemptContext {
        SendAttemptContext(clientMessageId: MessageID("cid_sticker"), startedAt: Date(timeIntervalSince1970: 1_790_000_000),
                           intent: .none, language: "fr", reusesExistingRow: false)
    }

    private func sealedPack() async throws -> SealedSticker {
        let manifests = StubStickerManifests(stored: try Fixtures.manifest())
        let sealed = await StickerSendRoute.seal(.pack(try Fixtures.pack()), manifests: manifests, prism: ["fr"])
        return try XCTUnwrap(sealed)
    }

    private func outgoing(_ sealed: SealedSticker) -> OutgoingMessage {
        StickerSendRoute.sealedOutgoing(sealed, conversationId: ConversationID(conversationId), relation: .none,
                                        protection: nil, originalLanguage: "fr")
    }

    // MARK: - Le scellement

    func test_seal_packWithItsManifestCached_carriesTheDigest_theManifestAlt_andTheZonesFallback() async throws {
        let sealed = try await sealedPack()

        XCTAssertEqual(sealed.claim.revision, Fixtures.digest)
        guard case .pack(let ref) = sealed.claim.ref else { return XCTFail("un pack reste un pack") }
        XCTAssertEqual(ref.alt, "☀️", "l'alt scellé est celui du manifeste")
        XCTAssertEqual(sealed.fallbackText, "☀️ 31° Dakar", "l'alt puis les textes des zones, dans l'ordre des zones")
    }

    func test_seal_packWithoutItsManifestOnTheDevice_sealsNothing_andDownloadsNothing() async throws {
        let manifests = StubStickerManifests(remote: try Fixtures.manifest())

        let sealed = await StickerSendRoute.seal(.pack(try Fixtures.pack()), manifests: manifests, prism: ["fr"])

        XCTAssertNil(sealed, "un pack sans empreinte ne part jamais : le destinataire n'aurait rien pour le juger")
        XCTAssertEqual(manifests.downloadCount, 0)
    }

    func test_seal_paidPack_sealsNothing() async throws {
        let manifests = StubStickerManifests(stored: try Fixtures.manifest(price: 199))
        let sealed = await StickerSendRoute.seal(.pack(try Fixtures.pack()), manifests: manifests, prism: ["fr"])
        XCTAssertNil(sealed)
    }

    func test_seal_userSticker_sealsNothing() async throws {
        let user = StickerReference.user(try XCTUnwrap(UserStickerRef(id: String(repeating: "b2", count: 16), alt: "🐱")))
        let sealed = await StickerSendRoute.seal(user, manifests: StubStickerManifests(), prism: ["fr"])
        XCTAssertNil(sealed)
    }

    // MARK: - Ce qui part

    func test_sealedPack_contentCarriesStickerRevisionAndFallbackText() async throws {
        let sealed = try await sealedPack()
        let message = outgoing(sealed)

        let content = sealer().content(of: message, context: context())

        XCTAssertNil(sealer().sealRefusal(for: message))
        XCTAssertEqual(content.sticker, sealed.claim.ref)
        XCTAssertEqual(content.stickerRevision, Fixtures.digest)
        XCTAssertEqual(content.text, "☀️ 31° Dakar")
        XCTAssertNoThrow(try content.encoded(), "un lecteur antérieur lit le texte de repli")
    }

    func test_sealedPack_wireCarriesNeitherStickerNorTypeNorText() async throws {
        let message = outgoing(try await sealedPack())
        let envelope = E2EEOutgoingEnvelope(userId: peer, deviceId: 1, registrationId: 42, type: 3, body: "c2NlbGzDqQ==")

        let request = message.libsignalWireRequest(context: context(), wireEffectFlags: nil, senderDeviceId: 1,
                                                   envelopes: [envelope], unapprovedOwnDevices: [])
        let wire = try XCTUnwrap(try JSONSerialization.jsonObject(with: JSONEncoder().encode(request)) as? [String: Any])

        XCTAssertNil(wire["sticker"], "la passerelle ne voit pas la référence")
        XCTAssertNil(wire["messageType"], "le type extérieur reste celui d'un texte")
        XCTAssertNil(wire["content"])
        XCTAssertNil(wire["stickerRevision"])
        XCTAssertTrue(message.attachments.ids?.isEmpty ?? true, "aucun octet téléversé")
    }

    func test_sealedOutgoing_carriesTheProvenReference_forTheOptimisticRow() async throws {
        let sealed = try await sealedPack()
        XCTAssertEqual(outgoing(sealed).sticker?.ref, sealed.claim.ref)
    }

    func test_sealedEmoji_carriesTheGlyph_withoutRevision() throws {
        let emoji = StickerReference.emoji(try XCTUnwrap(EmojiStickerRef(glyph: "😀")))
        let sealed = try XCTUnwrap(SealedStickerProof.sealing(emoji, manifest: nil, prism: []))

        let content = sealer().content(of: outgoing(sealed), context: context())

        XCTAssertNil(sealer().sealRefusal(for: outgoing(sealed)))
        XCTAssertEqual(content.sticker, emoji)
        XCTAssertNil(content.stickerRevision)
        XCTAssertEqual(content.text, "😀")
    }

    func test_packWithoutRevision_isRefusedBeforeAnySeal() throws {
        let message = OutgoingMessage(
            conversationId: ConversationID(conversationId), content: "🌞", relation: .none,
            attachments: OutgoingAttachments(ids: nil, previews: nil), sticker: .byReference(.pack(try Fixtures.pack()))
        )
        XCTAssertEqual(sealer().sealRefusal(for: message), .contentUnsealable)
    }

    func test_userStickerInEndToEnd_isStillRefused() throws {
        let user = StickerReference.user(try XCTUnwrap(UserStickerRef(id: String(repeating: "b2", count: 16), alt: "🐱")))
        let message = OutgoingMessage(
            conversationId: ConversationID(conversationId), content: "🐱", relation: .none,
            attachments: OutgoingAttachments(ids: nil, previews: nil), sticker: .byReference(user)
        )
        XCTAssertEqual(sealer().sealRefusal(for: message), .contentUnsealable)
    }

    // MARK: - Réessayer

    private func failedRow(content: String) -> Message {
        Message(id: "cid_sticker", clientMessageId: "cid_sticker", conversationId: conversationId, senderId: "00000000000000000000cd11",
                content: content, originalLanguage: "fr", isEncrypted: true, encryptionMode: E2EEWire.mode,
                deliveryStatus: .failed, isMe: true)
    }

    func test_replay_ofAFailedSealedSticker_resealsItFromTheVault_neverFromTheAnnotatedRow() async throws {
        let sealed = try await sealedPack()
        let endToEnd = MockEndToEndMessaging()
        let sut = sealer(endToEnd: endToEnd)
        let kept = await sut.keep(outgoing(sealed), context: context())
        XCTAssertTrue(kept)
        let annotated = failedRow(content: SealedStickerProofs.unavailableNotice(over: sealed.fallbackText))

        let replay = await sut.replay(of: annotated)

        XCTAssertEqual(replay.content, "☀️ 31° Dakar", "le texte du coffre, jamais la mention « indisponible »")
        XCTAssertEqual(replay.sticker?.ref, sealed.claim.ref)
        XCTAssertEqual(replay.stickerRevision, Fixtures.digest)
        XCTAssertEqual(replay.reusedClientMessageId?.rawValue, "cid_sticker")
        XCTAssertNil(sut.sealRefusal(for: replay), "il repart scellé")
    }

    func test_replay_outsideEndToEnd_readsTheRow_withoutTheVault() async {
        let endToEnd = MockEndToEndMessaging()

        let replay = await sealer(endToEnd: endToEnd, modes: [nil]).replay(of: failedRow(content: "Salut"))

        XCTAssertEqual(replay.content, "Salut")
        XCTAssertNil(replay.sticker)
        XCTAssertEqual(endToEnd.plaintextsCallCount, 0)
    }

    func test_aPlainTextMessage_stillSealsWithoutSticker() {
        let message = OutgoingMessage(conversationId: ConversationID(conversationId), content: "Salut", relation: .none,
                                      attachments: OutgoingAttachments(ids: nil, previews: nil))
        let content = sealer().content(of: message, context: context())
        XCTAssertNil(sealer().sealRefusal(for: message))
        XCTAssertNil(content.sticker)
        XCTAssertNil(content.stickerRevision)
        XCTAssertEqual(content.text, "Salut")
    }
}
