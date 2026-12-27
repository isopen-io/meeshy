import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// La place de l'offre « Toujours traduire cette conversation » dans la bande unique au-dessus du champ (#26427) :
/// après les mentions et le détail d'une protection, avant les emojis.
@MainActor
final class ComposerTranslationOfferBandTests: XCTestCase {

    private func occupant(
        recording: Bool = false, panel: Bool = false, mentions: Bool = false, mentionTyped: Bool = false, notice: Bool = false,
        offer: ConversationTranslationOffer = .offer, atRest: Bool = true
    ) -> ComposerFieldBandOccupant {
        .resolve(recording: recording, panelOpen: panel, mentionsOpen: mentions, mentionTyped: mentionTyped, noticeShowing: notice,
                 translationOffer: offer, textEmojis: ["🎂"], emojisAtRest: atRest, engaged: atRest)
    }

    func test_offer_passesBeforeTheEmojis() {
        XCTAssertEqual(occupant(), .translationOffer(.offer))
        XCTAssertEqual(occupant(offer: .none), .textEmojis(["🎂"]))
    }

    func test_mentionsAndAnArmedProtection_passBeforeTheOffer() {
        XCTAssertEqual(occupant(mentions: true), .mentions)
        XCTAssertEqual(occupant(mentionTyped: true), .empty)
        XCTAssertEqual(occupant(notice: true), .protectionNotice)
    }

    func test_recordingAndThePanel_keepTheBandEmpty() {
        XCTAssertEqual(occupant(recording: true), .empty)
        XCTAssertEqual(occupant(panel: true), .empty)
    }

    func test_confirmation_keepsTheSamePlace() {
        let confirmed = ConversationTranslationOffer.confirmation(until: Date(timeIntervalSince1970: 5))
        XCTAssertEqual(occupant(offer: confirmed), .translationOffer(confirmed))
        XCTAssertEqual(occupant(offer: confirmed, atRest: false), .translationOffer(confirmed))
    }

    func test_words_sayTheOffer_thenItsConfirmation() {
        let offer = ComposerTranslationOfferWords(.offer)
        let confirmation = ComposerTranslationOfferWords(.confirmation(until: Date()))
        XCTAssertEqual(offer.sentence, MeeshyTranslationSheetWords().setting(.conversation(isOn: false, writes: "translated")))
        XCTAssertNotEqual(offer.sentence, confirmation.sentence)
        XCTAssertNotEqual(offer.verb, confirmation.verb)
        XCTAssertTrue(offer.spokenVerb.contains(offer.sentence))
        XCTAssertTrue(offer.spokenVerb.hasPrefix(offer.verb))
    }
}
