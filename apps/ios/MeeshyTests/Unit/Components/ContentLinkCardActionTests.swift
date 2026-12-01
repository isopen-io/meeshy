import XCTest
import UIKit
@testable import Meeshy

/// **#21175 — la carte d'une publication en conversation** : le toucher du média passe après les gestes de la
/// bulle, et la rangée d'action porte « Copier le lien » et « Ouvrir ».
@MainActor
final class ContentLinkCardActionTests: XCTestCase {

    private static let now = Date(timeIntervalSince1970: 1_800_000_000)

    func test_tapGate_francTap_opens() {
        var gate = ContentLinkCardTapGate()

        XCTAssertTrue(gate.tapOpens(at: Self.now))
    }

    func test_tapGate_pressHeldToTheLongPressDelay_opensNothingAtRelease() {
        var gate = ContentLinkCardTapGate()
        gate.held(at: Self.now)

        XCTAssertFalse(gate.tapOpens(at: Self.now.addingTimeInterval(1.2)))
    }

    func test_tapGate_theHoldIsConsumed_theNextFrancTapOpens() {
        var gate = ContentLinkCardTapGate()
        gate.held(at: Self.now)
        _ = gate.tapOpens(at: Self.now.addingTimeInterval(0.6))

        XCTAssertTrue(gate.tapOpens(at: Self.now.addingTimeInterval(5)))
    }

    func test_tapGate_aStaleHoldNeverSwallowsALaterTap() {
        var gate = ContentLinkCardTapGate()
        gate.held(at: Self.now)

        XCTAssertTrue(gate.tapOpens(at: Self.now.addingTimeInterval(ContentLinkCardTapGate.staleAfter + 1)))
    }

    func test_tapGate_holdsNoLongerThanTheShortestLongPressOfTheThread() {
        XCTAssertEqual(ContentLinkCardTapGate.holdDuration, MessagePressClaim.pieceMinimumDuration)
        XCTAssertLessThan(ContentLinkCardTapGate.holdDuration, MessagePressClaim.rowMinimumDuration)
    }

    func test_copyLink_writesThePublicAddressToThePasteboard() throws {
        let pasteboard = try XCTUnwrap(UIPasteboard(name: UIPasteboard.Name("meeshy.tests.\(UUID().uuidString)"), create: true))
        defer { UIPasteboard.remove(withName: pasteboard.name) }
        let url = try XCTUnwrap(URL(string: "https://meeshy.me/p/6ab37099918d1dc34001a95d"))

        ContentLinkCardLinkCopier.copy(url, to: pasteboard)

        XCTAssertEqual(pasteboard.string, url.absoluteString)
    }

    func test_card_mediaTapsGoThroughTheGate_andTheCaptionNoLongerNavigates() throws {
        let visual = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCardVisual.swift")
        let body = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCardBody.swift")

        XCTAssertFalse(visual.contains("onTapGesture(perform: onOpen)"))
        XCTAssertFalse(body.contains("onTapGesture(perform: onOpen)"))
        XCTAssertEqual(visual.components(separatedBy: "ContentLinkCardOpenTap(onOpen: onOpen)").count - 1, 3)
        XCTAssertTrue(body.contains("ContentLinkCardOpenTap(onOpen: onOpen)"))
        XCTAssertFalse(body.contains("Button(action: onOpen)"), "le corps texte de la carte ne navigue pas")
        XCTAssertTrue(body.contains("ContentLinkCardActionRow("))
    }

    func test_copyLink_writesThePublicAddress_neverTheTrackedLinkThatOpens() throws {
        let card = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCard.swift")
        let copy = try XCTUnwrap(card.components(separatedBy: "private func copyLink()").last)

        XCTAssertTrue(copy.contains("model.publicURL(webOrigin:"))
        XCTAssertFalse(copy.contains("destinationURL"))
    }
}
