import XCTest
@testable import Meeshy

/// #24190 — pendant une coupure, l'indicateur « point · nom · durée » DIT « Reconnexion… » au lieu d'une
/// icône à deviner ; la durée continue de compter dessous et revient seule. Le mot est celui que VoiceOver
/// dit déjà, traduit dans les sept langues.
@MainActor
final class CallReconnectingChipTests: XCTestCase {

    func test_whileReconnecting_theChipSaysIt_insteadOfTheDuration() {
        XCTAssertEqual(CallHeaderCapsuleChip.trailingText(duration: "01:23", isReconnecting: true), CallHeaderCapsuleChip.reconnectingWord)
        XCTAssertEqual(CallHeaderCapsuleChip.trailingText(duration: "01:23", isReconnecting: false), "01:23")
        XCTAssertFalse(CallHeaderCapsuleChip.reconnectingWord.isEmpty)
    }

    func test_theChipNoLongerShowsALoneRefreshGlyph() throws {
        let chip = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Header+Capsule.swift"))
        XCTAssertFalse(chip.contains("arrow.triangle.2.circlepath"), "une icône seule ne dit pas ce qui se passe")
        XCTAssertTrue(chip.contains("Self.trailingText(duration: callManager.formattedDuration, isReconnecting: isReconnecting)"))
    }

    func test_theWord_isTranslatedInTheSevenLanguages() throws {
        let text = try AppSourceGuard.unit("Meeshy/Localizable.xcstrings")
        let catalog = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any]
        let strings = try XCTUnwrap(catalog?["strings"] as? [String: Any])
        let entry = try XCTUnwrap(strings["call.reconnecting"] as? [String: Any], "call.reconnecting manque au catalogue")
        let localizations = try XCTUnwrap(entry["localizations"] as? [String: Any])
        XCTAssertEqual(Set(localizations.keys), ["ar", "de", "en", "es", "fr", "it", "pt-BR"])
    }
}
