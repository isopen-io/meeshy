import XCTest
import MeeshySDK
@testable import Meeshy

/// Ce que l'icône du Bring dit de ce qui reste (#24076) : une pastille « 1 » au dernier, rien sinon ; épuisé, l'état
/// d'indisponibilité ne change pas ; VoiceOver garde le compte complet.
@MainActor
final class BringRemainingBadgeTests: XCTestCase {

    private func availability(_ remaining: Int?, perDay: Int? = 3, available: Bool = true) -> BringAvailability {
        BringAvailability(userId: "bob", available: available, perDay: perDay, remainingToday: remaining)
    }

    func test_resolve_zeroLeft_isExhausted() {
        XCTAssertEqual(BringRemainingBadge.resolve(remainingToday: 0), .exhausted)
        XCTAssertEqual(BringRemainingBadge.resolve(remainingToday: -1), .exhausted)
    }

    func test_resolve_exactlyOneLeft_isTheLast() {
        XCTAssertEqual(BringRemainingBadge.resolve(remainingToday: 1), .last)
    }

    func test_resolve_twoOrTheWholeQuota_saysNothing() {
        XCTAssertEqual(BringRemainingBadge.resolve(remainingToday: 2), .silent)
        XCTAssertEqual(BringRemainingBadge.resolve(remainingToday: 3), .silent)
    }

    func test_resolve_withoutLimit_saysNothing() {
        XCTAssertEqual(BringRemainingBadge.resolve(remainingToday: nil), .silent)
    }

    func test_resolve_notOffered_saysNothing() {
        XCTAssertEqual(BringRemainingBadge.resolve(nil), .silent)
        XCTAssertEqual(BringRemainingBadge.resolve(availability(1, available: false)), .silent)
        XCTAssertEqual(BringRemainingBadge.resolve(availability(1)), .last)
    }

    func test_text_onlyTheLastWearsABadge_inTheDigitsOfTheLanguage() {
        XCTAssertEqual(BringRemainingBadge.last.text(locale: Locale(identifier: "fr")), "1")
        XCTAssertEqual(BringRemainingBadge.last.text(locale: Locale(identifier: "ar_SA")),
                       1.formatted(.number.locale(Locale(identifier: "ar_SA"))))
        XCTAssertNil(BringRemainingBadge.silent.text())
        XCTAssertNil(BringRemainingBadge.exhausted.text())
    }

    // MARK: - VoiceOver garde le compte complet

    func test_spokenCount_isTheFullCount_orWhatIsLeft() {
        XCTAssertEqual(ProfileBringWording.spokenCount(availability(2)), ProfileBringWording.counter(availability(2)))
        XCTAssertEqual(ProfileBringWording.spokenCount(availability(nil, perDay: nil)),
                       ProfileBringWording.remaining(availability(nil, perDay: nil)))
    }

    func test_hint_saysTheCountWhenNothingElseDoes_andTheReasonWhenExhausted() {
        XCTAssertEqual(ProfileBringWording.hint(availability(2), remaining: .silent, name: "Bob"),
                       ProfileBringWording.spokenCount(availability(2)))
        XCTAssertNil(ProfileBringWording.hint(availability(1), remaining: .last, name: "Bob"), "sa pastille dit déjà le compte")
        XCTAssertEqual(ProfileBringWording.hint(availability(0), remaining: .exhausted, name: "Bob"),
                       ProfileBringWording.quota(name: "Bob"))
    }

    // MARK: - Le compte ne s'écrit plus (gardes de source)

    func test_bringAction_noLongerWritesTheCount_exceptExhausted() throws {
        let row = AppSourceGuard.stripComments(try source("Meeshy/Features/Bring/ProfileBringRow.swift"))

        XCTAssertFalse(row.contains("value: ProfileBringWording.counter(availability) ?? ProfileBringWording.remaining(availability)"))
        XCTAssertTrue(row.contains("value: remaining == .exhausted ? spokenCount : nil"))
        XCTAssertTrue(row.contains("badge: remaining.text(locale: locale)"))
        XCTAssertTrue(row.contains("badgeLabel: spokenCount"))
    }

    func test_headerBring_wearsTheBadgeOfTheSameLaw() throws {
        let header = try source("Meeshy/Features/Main/Views/ConversationLayers/ConversationHeaderBringButton.swift")

        XCTAssertTrue(header.contains("BringRemainingBadge.resolve(bring.availability)"))
        XCTAssertTrue(header.contains(".accessibilityValue(spokenCount)"))
    }

    private func source(_ path: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)
    }
}
