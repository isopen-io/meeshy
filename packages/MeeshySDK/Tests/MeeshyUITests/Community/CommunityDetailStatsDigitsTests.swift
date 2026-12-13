import XCTest
import Foundation
@testable import MeeshyUI

/// Les compteurs du détail d'une communauté (membres, conversations, « N en ligne ») s'écrivent dans
/// les chiffres et l'abrégé de la langue du lecteur (#21899). `"\(count)"` et `String(format:)` sans
/// locale rendaient des chiffres latins partout, y compris en arabe.
///
/// `ar_SA` — jamais `ar` nue, qui emprunte la région de l'appareil — est la locale où les chiffres
/// arabes-indiens s'imposent. Les tests vérifient des PROPRIÉTÉS (chiffres de la langue, abrégé
/// localisé), pas les chaînes exactes de CLDR, qui appartiennent à Foundation.
@MainActor
final class CommunityDetailStatsDigitsTests: XCTestCase {

    private let arabic = Locale(identifier: "ar_SA")
    private let english = Locale(identifier: "en_US")
    private let french = Locale(identifier: "fr_FR")

    private func hasLatinDigit(_ text: String) -> Bool {
        text.unicodeScalars.contains { ("0"..."9").contains($0) }
    }

    private func hasArabicIndicDigit(_ text: String) -> Bool {
        text.unicodeScalars.contains { (0x0660...0x0669).contains($0.value) }
    }

    func test_statValue_inArabic_usesArabicIndicDigits() {
        let value = CommunityDetailCounts.statValue(42, locale: arabic)
        XCTAssertTrue(hasArabicIndicDigit(value), value)
        XCTAssertFalse(hasLatinDigit(value), value)
    }

    func test_statValue_inEnglish_keepsLatinDigits() {
        XCTAssertEqual(CommunityDetailCounts.statValue(42, locale: english), "42")
    }

    func test_statValue_abbreviatesLargeCounts_likeTheSharedCompactFormatter() {
        XCTAssertEqual(
            CommunityDetailCounts.statValue(1500, locale: french),
            CompactCountLabel.text(1500, locale: french)
        )
        XCTAssertNotEqual(CommunityDetailCounts.statValue(1500, locale: french), "1500")
    }

    func test_onlineText_inArabic_usesArabicIndicDigits() {
        let text = CommunityDetailCounts.onlineText(7, locale: arabic)
        XCTAssertTrue(hasArabicIndicDigit(text), text)
        XCTAssertFalse(hasLatinDigit(text), text)
    }

    func test_onlineText_inEnglish_saysTheCount() {
        XCTAssertTrue(CommunityDetailCounts.onlineText(7, locale: english).contains("7"))
    }

    /// La source du détail ne compose plus un compteur par interpolation brute.
    func test_detailSource_neverInterpolatesARawCounter() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Community/CommunityDetailScreen.swift")
        let source = try String(contentsOf: url, encoding: .utf8)
        XCTAssertFalse(source.contains("\"\\(community.memberCount)\""))
        XCTAssertFalse(source.contains("\"\\(community.conversationCount)\""))
    }
}
