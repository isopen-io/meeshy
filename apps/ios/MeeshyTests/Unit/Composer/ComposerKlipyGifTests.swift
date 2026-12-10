import XCTest
import UIKit
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **La puce GIF du produit** (#22998, #22991, décision #22989) : elle n'existe
/// que si `/integrations` sert une clé KLIPY à iOS ; le GIF choisi part avec
/// son fichier ; une conversation chiffrée le dit.
@MainActor
final class ComposerKlipyGifTests: XCTestCase {

    private static let key = "abcdefghijklmnop_0123"

    // MARK: Absence de clé ⇒ pas de puce

    func test_client_withoutKlipyKey_isAbsent() {
        XCTAssertNil(KlipyAvailability.client(for: .none))
    }

    func test_client_withKlipyKey_isServed() {
        XCTAssertNotNil(KlipyAvailability.client(for: ClientIntegrations(klipy: .init(key: Self.key))))
    }

    func test_panelChips_withoutGif_haveNoGifChip() {
        let chips = ComposerStickerShelf.chips(suggested: nil, recents: [], favorites: [], gif: false)
        XCTAssertFalse(chips.contains(.gif))
    }

    func test_panelChips_withGif_endWithGifChip() {
        let chips = ComposerStickerShelf.chips(suggested: nil, recents: [], favorites: [], gif: true)
        XCTAssertEqual(chips.last, .gif)
    }

    func test_drawerState_servesGifChipOnlyWhenOffered() {
        let reading = ComposerTextReading(text: "")
        let usage = StickerUsageStore(defaults: UserDefaults(suiteName: "gif.\(UUID().uuidString)")!)
        let without = ComposerStickerDrawerState(reading: reading, pick: nil, chosen: nil, usage: usage) { _ in }
        let with = ComposerStickerDrawerState(reading: reading, pick: nil, chosen: nil, usage: usage, gif: true) { _ in }
        XCTAssertFalse(without.chips.contains(.gif))
        XCTAssertTrue(with.chips.contains(.gif))
    }

    // MARK: Le GIF part avec son fichier

    private static let gif: Data = {
        let base64 = "R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=="
        return Data(base64Encoded: base64)!
    }()

    func test_pendingSticker_fromGifBytes_keepsTheGifFile() throws {
        let pending = try XCTUnwrap(KlipyGifPayload.pending(from: Self.gif))
        XCTAssertNil(pending.sticker)
        XCTAssertEqual(pending.original?.mimeType, "image/gif")
        XCTAssertEqual(pending.original?.data, Self.gif)
    }

    /// Un GIF plus lourd que le plafond ne part pas : le téléchargement d'un média tiers reste borné.
    func test_pendingSticker_fromAGifOverTheCeiling_doesNotLeave() {
        let heavy = Self.gif + Data(count: KlipyGifPayload.maxBytes)
        XCTAssertNil(KlipyGifPayload.pending(from: heavy))
    }

    func test_pendingSticker_fromNonImageBytes_doesNotLeave() {
        XCTAssertNil(KlipyGifPayload.pending(from: Data("<html>".utf8)))
    }

    func test_pendingSticker_fromPngBytes_doesNotLeaveLabelledAsGif() throws {
        let png = try XCTUnwrap(UIGraphicsImageRenderer(size: CGSize(width: 2, height: 2)).image { _ in }.pngData())
        XCTAssertNil(KlipyGifPayload.pending(from: png))
    }

    // MARK: Aucun avertissement d'adresse IP dans l'app (#23190)

    func test_gifShelf_carriesTheClientWithoutAnyNotice() throws {
        let client = try XCTUnwrap(KlipyAvailability.client(for: ClientIntegrations(klipy: .init(key: Self.key))))
        let shelf = KlipyAvailability.shelf(client: client) { _ in }
        XCTAssertTrue(shelf.search is KlipyClient)
        XCTAssertEqual(Mirror(reflecting: shelf).children.compactMap(\.label), ["search", "onPick"])
    }

    @MainActor
    func test_termsOfService_sayWhatKlipyReceives_inEveryLanguage() {
        XCTAssertEqual(Set(TermsOfServiceView.sections.keys), ["fr", "en"])
        for (language, sections) in TermsOfServiceView.sections {
            let thirdParty = sections.filter { $0.content.contains("KLIPY") }
            XCTAssertEqual(thirdParty.count, 1, language)
            XCTAssertTrue(thirdParty.first?.content.contains("IP") == true, language)
            XCTAssertEqual(sections.last?.title, "Contact", language)
        }
    }
}
