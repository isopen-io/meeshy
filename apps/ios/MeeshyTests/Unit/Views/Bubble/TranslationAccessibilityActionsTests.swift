import SwiftUI
import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// Le geste de la marque en actions nommées sur la bulle (#26430, loi 8) : ses mots, son effet, et rien d'inerte.
@MainActor
final class TranslationAccessibilityActionsTests: XCTestCase {

    private let locale = Locale(identifier: "fr")

    private func offers(_ action: TranslationAction, explores: Bool = true) -> [TranslationAccessibilityActions.Offer] {
        TranslationAccessibilityActions(action: action, onToggle: { _ in }, onExplore: explores ? {} : nil).offers(locale: locale)
    }

    func test_oneGestureAway_offersTheWordsOfTheMark_thenTheLanguages() {
        XCTAssertEqual(offers(.translate(language: "fr", state: .ready)), [
            .show(name: MeeshyTranslationMarkWords.see(in: "fr", locale: locale), language: "fr"),
            .explore(name: TranslationAccessibilityActions.exploreName)
        ])
    }

    func test_translated_offersTheOriginal() {
        XCTAssertEqual(offers(.showOriginal).first,
                       .show(name: MeeshyTranslationMarkWords.toggle(mode: .translated, locale: locale), language: nil))
    }

    func test_afterAFailure_offersToRetry() {
        XCTAssertEqual(offers(.translate(language: "fr", state: .failed)).first,
                       .show(name: MeeshyTranslationMarkWords.retry(locale: locale), language: "fr"))
    }

    func test_whatATapCannotDo_isNotOffered() {
        for state in [TranslationAction.State.pending, .waiting, .unavailable] {
            XCTAssertEqual(offers(.translate(language: "fr", state: state)), [.explore(name: TranslationAccessibilityActions.exploreName)], "\(state)")
        }
        XCTAssertEqual(offers(.translate(language: "fr", state: .pending), explores: false), [])
    }

    func test_nothingToTranslate_offersNothing() {
        XCTAssertEqual(offers(.none), [])
    }

    func test_eachOffer_hasTheEffectOfTheMark() {
        var shown: [String?] = []
        var explored = 0
        let actions = TranslationAccessibilityActions(action: .translate(language: "fr", state: .ready),
                                                      onToggle: { shown.append($0) }, onExplore: { explored += 1 })
        actions.offers(locale: locale).forEach(actions.perform)
        XCTAssertEqual(shown, ["fr"])
        XCTAssertEqual(explored, 1)
    }

    /// L'app n'atteint pas encore le mot « Explorer les langues » du kit : sa copie dit la même chose dans les sept langues.
    func test_exploreName_isTheWordOfTheKit_inEveryLanguage() throws {
        let repository = AppSourceGuard.appRoot.deletingLastPathComponent().deletingLastPathComponent()
        let app = try words(of: "a11y.translation.explore", in: AppSourceGuard.appRoot.appendingPathComponent("Meeshy/Localizable.xcstrings"))
        let kit = try words(of: "kit.translation_mark.explore",
                            in: repository.appendingPathComponent("packages/MeeshySDK/Sources/MeeshyUI/Resources/Localizable.xcstrings"))
        XCTAssertEqual(app.count, 7)
        XCTAssertEqual(app, kit)
    }

    private func words(of key: String, in catalog: URL) throws -> [String: String] {
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: catalog)) as? [String: Any])
        let entry = try XCTUnwrap((json["strings"] as? [String: Any])?[key] as? [String: Any], key)
        let localizations = try XCTUnwrap(entry["localizations"] as? [String: [String: [String: String]]], key)
        return localizations.compactMapValues { $0["stringUnit"]?["value"] }
    }

    // MARK: - Une seule voie dans la bulle

    /// La bulle est un seul élément : la marque qui y vit se tait, ses actions nommées la disent.
    func test_theMarkInsideABubble_isSaidOnlyByItsNamedActions() throws {
        for path in ["Main/Views/Bubble/BubbleFooter.swift", "Main/Views/Bubble/AudioStackView.swift",
                     "Focal/Row/FocalRow+Reactions.swift", "Focal/Row/FocalFocusChrome.swift"] {
            let code = AppSourceGuard.stripComments(try String(
                contentsOf: AppSourceGuard.appRoot.appendingPathComponent("Meeshy/Features/\(path)"), encoding: .utf8))
            let mark = try XCTUnwrap(code.range(of: "TranslationActionMark("), path)
            XCTAssertTrue(code[mark.upperBound...].prefix(420).contains(".accessibilityHidden(true)"), path)
        }
        for path in ["Main/Views/Bubble/BubbleStandardLayout.swift", "Focal/Row/FocalRow.swift"] {
            let code = try String(contentsOf: AppSourceGuard.appRoot.appendingPathComponent("Meeshy/Features/\(path)"), encoding: .utf8)
            XCTAssertTrue(code.contains("translationAccessibilityActions"), path)
        }
    }

    // MARK: - Très grand texte

    func test_theVerb_shrinksRatherThanBeingCut_onlyAtAccessibilitySizes() {
        XCTAssertEqual(TranslationActionMark.minimumScale(at: .xxxLarge), 1)
        XCTAssertLessThan(TranslationActionMark.minimumScale(at: .accessibility1), 1)
        XCTAssertLessThan(TranslationActionMark.minimumScale(at: .accessibility5), 1)
    }

    /// La marque et l'heure ne se partagent plus une ligne : la bulle ne s'élargit pas au-delà de ce qu'on lui propose.
    func test_theFooterNeverWidensTheBubble_beyondWhatItIsOffered() {
        XCTAssertEqual(BubbleBodyFooterLayout.resolvedWidth(body: 120, footerFloor: 180, proposed: 275), 180)
        XCTAssertEqual(BubbleBodyFooterLayout.resolvedWidth(body: 120, footerFloor: 640, proposed: 275), 275)
        XCTAssertEqual(BubbleBodyFooterLayout.resolvedWidth(body: 290, footerFloor: 640, proposed: 275), 290, "le corps garde sa largeur")
        XCTAssertEqual(BubbleBodyFooterLayout.resolvedWidth(body: 120, footerFloor: 640, proposed: nil), 640)
    }
}
