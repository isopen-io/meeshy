import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import XCTest
import MeeshySDK
@testable import Meeshy

/// **« Mes stickers » rejoint la bibliothèque du serveur (#23150)** : ce qui part, ce qui ne part jamais, et
/// « Copier ».
@MainActor
final class StickerLibrarySyncTests: XCTestCase {

    private func pngBytes() -> Data {
        let context = CGContext(data: nil, width: 8, height: 8, bitsPerComponent: 8, bytesPerRow: 32,
                                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.setFillColor(CGColor(red: 1, green: 0, blue: 0, alpha: 1))
        context.fill(CGRect(x: 2, y: 2, width: 4, height: 4))
        return StickerImageExport.png(context.makeImage()!)!
    }

    private func gifBytes(frames: Int) -> Data {
        let image = CGImageSourceCreateImageAtIndex(CGImageSourceCreateWithData(pngBytes() as CFData, nil)!, 0, nil)!
        return StickerImageExport.gif(Array(repeating: image, count: frames), frameDelay: 0.1)!
    }

    func test_copy_stillImage_producesAPNG() throws {
        let exported = try XCTUnwrap(StickerLibrarySync.pasteboardRepresentation(of: pngBytes()))
        XCTAssertEqual(exported.type, .png)
        XCTAssertEqual([UInt8](exported.data.prefix(4)), [0x89, 0x50, 0x4E, 0x47])
    }

    func test_copy_animation_producesAGIFWithEveryFrame() throws {
        let exported = try XCTUnwrap(StickerLibrarySync.pasteboardRepresentation(of: gifBytes(frames: 3)))
        XCTAssertEqual(exported.type, .gif)
        let source = try XCTUnwrap(CGImageSourceCreateWithData(exported.data as CFData, nil))
        XCTAssertEqual(CGImageSourceGetCount(source), 3)
    }

    func test_copy_undecodableBytes_copiesNothing() {
        XCTAssertNil(StickerLibrarySync.pasteboardRepresentation(of: Data([0, 1, 2])))
    }

    func test_mimeType_readsTheSignature() {
        XCTAssertEqual(StickerLibrarySync.mimeType(of: pngBytes()), "image/png")
        XCTAssertEqual(StickerLibrarySync.mimeType(of: gifBytes(frames: 2)), "image/gif")
        XCTAssertEqual(StickerLibrarySync.mimeType(of: Data([0xFF, 0xD8, 0xFF, 0xE0])), "image/jpeg")
    }

    /// Le HEIC d'un Genmoji reste sur l'appareil : ce qui part au rangement est le PNG RENDU du glyphe, et rien
    /// dans la voie du clavier ne lit son `imageContent`.
    func test_keyboardSticker_neverUploadsTheGenmojiHEIC() throws {
        let reader = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerKeyboardStickers.swift"))
        XCTAssertFalse(reader.contains("imageContent"), "le HEIC du glyphe n'est jamais lu")
        XCTAssertTrue(reader.contains("sticker.image.pngData()"), "le rendu détouré, en PNG")
        XCTAssertTrue(reader.contains("StickerLibraryImage(bytes: png, mimeType: \"image/png\")"))
        XCTAssertTrue(reader.contains("alt: sticker.alt"), "la description ne voyage que comme texte de remplacement")
        XCTAssertTrue(reader.contains("guard await destination.mayKeepInServerLibrary()"), "rien ne part sans une destination qui l'autorise, à l'envoi")
    }

    // MARK: - Fail-closed : chiffrement, compte, bibliothèque commune

    func test_serverMayKeepStickers_neverFromAnEncryptedOrUnknownConversation() {
        XCTAssertFalse(ConversationStickerDestination.serverMayKeepStickers(encryptionMode: .some("e2ee")))
        XCTAssertFalse(ConversationStickerDestination.serverMayKeepStickers(encryptionMode: .none), "conversation inconnue")
        XCTAssertFalse(ConversationStickerDestination.serverMayKeepStickers(encryptionMode: .some("futur-mode")))
        XCTAssertTrue(ConversationStickerDestination.serverMayKeepStickers(encryptionMode: .some(nil)))
        XCTAssertTrue(ConversationStickerDestination.serverMayKeepStickers(encryptionMode: .some("server")))
        XCTAssertTrue(ConversationStickerDestination.serverMayKeepStickers(encryptionMode: .some("hybrid")))
    }

    func test_gate_ofAnEncryptedConversation_keepsNothingOnTheServer() async {
        let encrypted = ConversationStickerDestination.serverLibraryGate(conversationId: "c1", encryptionMode: .some("e2ee"), seals: { _, _ in false })
        let plain = ConversationStickerDestination.serverLibraryGate(conversationId: "c1", encryptionMode: .some(nil), seals: { _, _ in false })
        let anonymous = ConversationStickerDestination.serverLibraryGate(conversationId: nil, encryptionMode: .some(nil), seals: { _, _ in false })
        let isEncryptedAllowed = await encrypted()
        let isPlainAllowed = await plain()
        let isAnonymousAllowed = await anonymous()
        let isDefaultAllowed = await StickerSheetDestination(diesCut: false, onChoice: { _ in }).mayKeepInServerLibrary()
        XCTAssertFalse(isEncryptedAllowed)
        XCTAssertTrue(isPlainAllowed)
        XCTAssertFalse(isAnonymousAllowed, "sans conversation identifiée, rien ne part")
        XCTAssertFalse(isDefaultAllowed, "défaut : rien ne part")
    }

    /// **Mode servi absent, mais l'appareil a VU la conversation chiffrée** (#12949) : la garde du bout en bout
    /// scelle, donc rien ne part — le mode servi ne suffit jamais à autoriser.
    func test_gate_servedWithoutModeButSeenEncrypted_keepsNothing() async {
        let asked = AskedConversations()
        let gate = ConversationStickerDestination.serverLibraryGate(conversationId: "c1", encryptionMode: .some(nil),
                                                                    seals: { id, _ in asked.ids.append(id); return true })
        let allowed = await gate()
        XCTAssertFalse(allowed)
        XCTAssertEqual(asked.ids, ["c1"], "la garde est interrogée pour cette conversation")
    }

    func test_migrationAllowed_onlyWithConsent_oneAccount_andNoOtherClaim() {
        XCTAssertFalse(StickerLibrarySync.migrationAllowed(consented: false, savedAccountCount: 1, claimedBy: nil, userID: "a"))
        XCTAssertFalse(StickerLibrarySync.migrationAllowed(consented: true, savedAccountCount: 2, claimedBy: nil, userID: "a"))
        XCTAssertFalse(StickerLibrarySync.migrationAllowed(consented: true, savedAccountCount: 1, claimedBy: "b", userID: "a"))
        XCTAssertTrue(StickerLibrarySync.migrationAllowed(consented: true, savedAccountCount: 1, claimedBy: nil, userID: "a"))
        XCTAssertTrue(StickerLibrarySync.migrationAllowed(consented: true, savedAccountCount: 1, claimedBy: "a", userID: "a"))
    }

    func test_legacyIDs_leaveTheEntriesBornWithTheirSourceKey() {
        XCTAssertEqual(StickerLibrarySync.legacyIDs(["kbd-1", "src-2", "UUID-3", StoryStickerLibrary.receivedIDPrefix + "4"]), ["kbd-1", "UUID-3"],
                       "ni les entrées nées avec leur clé, ni les stickers reçus (peut-être déchiffrés d'une conversation chiffrée)")
        XCTAssertNotEqual(StickerLibrarySync.migrationConsentKey(for: "a"), StickerLibrarySync.migrationConsentKey(for: "b"))
    }

    func test_origin_ofAReceivedEntry_isReceived() {
        XCTAssertEqual(StickerLibrarySync.origin(ofLocalID: StoryStickerLibrary.receivedIDPrefix + "m1"), .received)
        XCTAssertEqual(StickerLibrarySync.origin(ofLocalID: "kbd-1"), .paste)
    }

    /// Le collage et le sujet détouré entrent sous leur clé de source, jamais sous un identifiant par geste — et
    /// restent LOCAUX : la feuille qui les reçoit ne sait pas si elle est ouverte dans une conversation chiffrée.
    func test_paste_keepsUnderTheSourceKey_andStaysLocal() throws {
        let paste = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Composer/StickerLibraryPaste.swift"))
        XCTAssertFalse(paste.contains("UUID().uuidString"), "plus d'identifiant par geste")
        XCTAssertTrue(paste.contains("StickerSourceKey.bytes(original)"), "la clé des octets REÇUS, avant conversion")
        XCTAssertFalse(paste.contains("StickerLibrarySync.register("), "aucun rangement serveur sans contexte connu")
        XCTAssertTrue(paste.contains("StickerLibrarySync.migrateLocalLibraryInBackground"), "la bibliothèque héritée peut migrer")
    }
}

/// Les conversations sur lesquelles la garde du bout en bout a été interrogée.
@MainActor
private final class AskedConversations {
    var ids: [String] = []
}
