import XCTest
@testable import Meeshy

/// L'appui long de « Voir en français » (#26431) : l'hôte remet à la marque le seuil du fil, celui auquel il réclame
/// la pression. La feuille s'ouvre donc à cet instant, avant le menu du message, et non 0,2 s après la réclamation.
@MainActor
final class TranslationActionMarkHoldTests: XCTestCase {

    private static let hostPath = "Meeshy/Features/Main/Views/Bubble/TranslationActionMark.swift"

    private func hostCode() throws -> String {
        AppSourceGuard.stripComments(
            try String(contentsOf: AppSourceGuard.appRoot.appendingPathComponent(Self.hostPath), encoding: .utf8)
        )
    }

    func test_exploreHoldDuration_isTheThresholdOfTheThread() {
        XCTAssertEqual(TranslationActionMark.exploreHoldDuration, MessagePressClaim.pieceMinimumDuration,
                       "un seul seuil pour la tuile, l'avatar, les réactions et la marque")
    }

    func test_exploreHoldDuration_opensTheSheetBeforeTheMessageMenu_andItsClaimSilencesTheRow() {
        let hold = TranslationActionMark.exploreHoldDuration
        XCTAssertLessThan(hold, MessagePressClaim.rowMinimumDuration)
        let pressedAt = Date(timeIntervalSince1970: 26_431)
        MessagePressClaim.claim(.translation, at: pressedAt.addingTimeInterval(hold))

        XCTAssertEqual(MessagePressClaim.claimedBy, .translation)
        XCTAssertTrue(MessagePressClaim.isClaimed(at: pressedAt.addingTimeInterval(MessagePressClaim.rowMinimumDuration)),
                      "le menu du message ne s'ouvre pas par-dessus la feuille de traduction")
    }

    func test_everyMarkTheHostMounts_receivesTheThresholdReadInTheThread() throws {
        let code = try hostCode()
        let marks = AppSourceGuard.occurrences(ofIdentifier: "MeeshyTranslationMark", in: code)
        let handed = code.components(separatedBy: "exploreHoldDuration: Self.exploreHoldDuration").count - 1

        XCTAssertGreaterThan(marks, 0, "l'hôte ne monte plus la marque du kit : cette garde ne lit plus rien")
        XCTAssertEqual(handed, marks, "une marque montée sans le seuil de l'hôte garde les 0,5 s du système")
        XCTAssertTrue(code.contains("MessagePressClaim.pieceMinimumDuration"),
                      "le seuil se lit dans le fil : recopié en chiffres, il s'en sépare au premier réglage")
    }
}
