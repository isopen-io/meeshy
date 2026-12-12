import XCTest
import MeeshySDK
@testable import Meeshy

/// « Tu es où ? » sur la fiche d'un ami (#23315) : le geste n'existe que dès Ami, part par le même centre que le menu de
/// l'aperçu, et son issue se dit à côté du bouton, dans les mots de `LocationAskWording`.
@MainActor
final class ProfileLocationAskTests: XCTestCase {

    private final class StubAsker: LocationAsking {
        var outcome: LocationAskOutcome
        private(set) var asked: [String] = []

        init(outcome: LocationAskOutcome) { self.outcome = outcome }

        func ask(userId: String) async -> LocationAskOutcome {
            asked.append(userId)
            return outcome
        }

        func withdrawMine(from userId: String) async -> LocationKnownWithdrawOutcome { .withdrawn }

        func hasSentMine(to userId: String) -> Bool { false }
    }

    private static let repoRoot: URL = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent()

    private func rowSource() throws -> String {
        let url = Self.repoRoot.appendingPathComponent("Meeshy/Features/SharedLocation/ProfileShareLocationRow.swift")
        let source = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        return String(source[..<(source.range(of: "enum ShareLocationWording")?.lowerBound ?? source.endIndex)])
    }

    // MARK: - La loi d'affichage par cercle

    func test_offersAsk_fromFriend_likeThePreviewMenu() {
        XCTAssertEqual(RelationFeature.locationTemporary.minimumLevel, .friend)
        for level in [RelationLevel.friend, .close, .blood] {
            XCTAssertTrue(ProfileShareLocationRow.offersAsk(circle: level), "\(level) : « Tu es où ? » est offert")
        }
    }

    func test_offersAsk_belowFriend_orWithoutCircle_isAbsent() {
        for level in [RelationLevel.public, .community, .acquaintance] {
            XCTAssertFalse(ProfileShareLocationRow.offersAsk(circle: level), "\(level) : le geste est absent")
        }
        XCTAssertFalse(ProfileShareLocationRow.offersAsk(circle: nil))
    }

    func test_offersAsk_isTheSameLawAsThePreviewMenu() {
        for level in [RelationLevel?.none] + RelationLevel.allCases.map(Optional.some) {
            XCTAssertEqual(
                ProfileShareLocationRow.offersAsk(circle: level),
                FriendPreviewActions.offered(.whereAreYou, gestures: [.whereAreYou], sharesPosition: false, circle: level)
            )
        }
    }

    // MARK: - L'action déclenchée et son issue

    func test_askedNote_asksThePersonThroughTheCenter_andSaysTheRequestLeft() async {
        let asker = StubAsker(outcome: .asked(askId: "a1", at: Date(timeIntervalSince1970: 0)))

        let note = await LocationAskGestures.askedNote("mina", asker: asker)

        XCTAssertEqual(asker.asked, ["mina"])
        XCTAssertEqual(note, LocationAskNote(text: LocationAskWording.requested, isSent: true))
    }

    func test_askedNote_tooSoon_saysTheThirtyMinutes() async {
        let asker = StubAsker(outcome: .tooSoon)

        let note = await LocationAskGestures.askedNote("mina", asker: asker)

        XCTAssertEqual(note, LocationAskNote(text: LocationAskWording.tooSoon, isSent: false))
    }

    func test_askedNote_offline_saysToRetryWhenTheNetworkComesBack() async {
        let asker = StubAsker(outcome: .offline)

        let note = await LocationAskGestures.askedNote("mina", asker: asker)

        XCTAssertEqual(note, LocationAskNote(text: LocationAskWording.offline, isSent: false))
    }

    func test_note_everyRefusal_isTheWordingOfTheMenu() {
        let refusals: [LocationAskOutcome] = [.tooSoon, .forbidden, .rateLimited, .unavailable, .offline, .failed]
        for outcome in refusals {
            XCTAssertEqual(LocationAskNote(outcome), LocationAskNote(text: LocationAskWording.notice(for: outcome) ?? "", isSent: false))
        }
    }

    // MARK: - La rangée

    func test_row_carriesBothGestures_andSaysTheOutcomeBesideTheButton() throws {
        let row = try rowSource()
        XCTAssertTrue(row.contains("MeeshyToggleRow(line.title"), "« Partager ma position » reste la rangée K06")
        XCTAssertTrue(row.contains("MeeshyButton(LocationAskWording.action"), "« Tu es où ? » est un bouton K40")
        XCTAssertTrue(row.contains("LocationAskGestures.askedNote("), "la demande part par le centre du menu de l'aperçu")
        XCTAssertTrue(row.contains("MeeshyNote("), "l'issue se dit à côté du bouton, par une note K46")
        XCTAssertTrue(row.contains("Self.offersAsk(circle: circle)"), "le geste est absent hors du cercle")
        XCTAssertFalse(row.contains(".disabled(!"), "hors du cercle, rien de grisé")
        XCTAssertFalse(row.contains("LocationKnownWording.withdraw"), "« Retirer ma position » reste au menu de l'aperçu")
        XCTAssertFalse(row.contains(".font("), "aucune police posée sur place")
    }
}
