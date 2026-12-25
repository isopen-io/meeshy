import XCTest
import SwiftUI
import MeeshySDK
@testable import Meeshy

/// #26334 — l'en-tête du fil dit la durée de vie des messages (planche #26338, F1 et F2) : un sablier et la valeur,
/// repli compris, en toutes lettres quand elle tient. Désactivée, il n'en dit rien ; le toucher ouvre les réglages de
/// la conversation.
@MainActor
final class ConversationHeaderLifetimeTests: XCTestCase {

    private func makeLifetime(seconds: Int? = 3_600, language: String = "fr") throws -> ConversationHeaderLifetime {
        try XCTUnwrap(ConversationHeaderLifetime(seconds: seconds, language: language))
    }

    private func width(of lifetime: ConversationHeaderLifetime, in room: CGFloat) -> CGFloat {
        let pill = ConversationHeaderLifetimePill(lifetime: lifetime, accentColor: "6366F1") {}
        return UIHostingController(rootView: pill).sizeThatFits(in: CGSize(width: room, height: 400)).width
    }

    // MARK: - Ce qui se lit, ce que VoiceOver dit

    func test_init_sevenDays_saysTheDaysOut_andKeepsTheShortForm() throws {
        let lifetime = try makeLifetime(seconds: 7 * 86_400)
        XCTAssertEqual(lifetime.long, "7\u{00A0}jours")
        XCTAssertEqual(lifetime.short, "7\u{00A0}j")
        XCTAssertTrue(lifetime.spoken.contains("7\u{00A0}jours"))
    }

    func test_init_oneHour_hasOnlyOneForm() throws {
        let lifetime = try makeLifetime(seconds: 3_600)
        XCTAssertEqual(lifetime.long, "1\u{202F}h")
        XCTAssertEqual(lifetime.short, "1\u{202F}h")
    }

    /// L'arabe abrège l'heure dans la phrase de l'avis et l'écrit dans la forme compacte : la longue reste la plus longue.
    func test_init_twelveHoursInArabic_theLongFormIsTheOneInFull() throws {
        let lifetime = try makeLifetime(seconds: 12 * 3_600, language: "ar")
        XCTAssertEqual(lifetime.long, "12 ساعة")
        XCTAssertEqual(lifetime.short, "12 س")
        XCTAssertTrue(lifetime.spoken.contains("12 ساعة"))
    }

    func test_init_lifetimeDisabled_saysNothing() {
        XCTAssertNil(ConversationHeaderLifetime(seconds: nil, language: "fr"))
        XCTAssertNil(ConversationHeaderLifetime(seconds: 0, language: "fr"))
    }

    func test_spokenPhrase_isWrittenInFrench() throws {
        let path = try XCTUnwrap(Bundle.main.path(forResource: "fr", ofType: "lproj"))
        let french = try XCTUnwrap(Bundle(path: path))
        XCTAssertEqual(french.localizedString(forKey: "conversation.header.lifetime", value: nil, table: nil),
                       "Durée de vie des messages : %@")
    }

    // MARK: - La forme longue quand elle tient

    func test_pill_saysTheLongFormWhereItFits_theShortOneOtherwise() throws {
        let lifetime = try makeLifetime(seconds: 7 * 86_400)
        let long = width(of: lifetime, in: 400)
        let short = width(of: lifetime, in: long - 1)
        XCTAssertLessThan(short, long - 8, "« 7 j » prend moins de place que « 7 jours »")
        XCTAssertEqual(width(of: lifetime, in: short), short, accuracy: 0.5, "la forme courte ne se réduit pas dans sa propre place")
    }

    // MARK: - La rangée repliée

    func test_hangs_onlyWhenTheActionsLeaveNoRoom() {
        XCTAssertFalse(ConversationHeaderFoldedFit.hangs(lifetime: 56, actions: 132, width: 241))
        XCTAssertFalse(ConversationHeaderFoldedFit.hangs(lifetime: 56, actions: 176, width: 232))
        XCTAssertTrue(ConversationHeaderFoldedFit.hangs(lifetime: 56, actions: 176, width: 210))
    }

    func test_room_isWhatTheActionsLeave_andTheWholeRowUnderThem() {
        XCTAssertEqual(ConversationHeaderFoldedFit.room(lifetime: 56, actions: 132, width: 241), 109)
        XCTAssertEqual(ConversationHeaderFoldedFit.room(lifetime: 56, actions: 176, width: 210), 210)
    }

    /// Sous une rangée pleine, le sablier PEND : la bande mesurée, qui réserve le haut du fil, ne bouge pas.
    func test_foldedRow_fullRow_keepsTheHeightOfItsActions() throws {
        let lifetime = try makeLifetime()
        for width in [CGFloat(200), 360] {
            let row = ConversationHeaderFoldedRow(lifetime: lifetime, accentColor: "6366F1", onOpenLifetime: {}) {
                Color.clear.frame(width: 176, height: 44)
            }
            let size = UIHostingController(rootView: row).sizeThatFits(in: CGSize(width: width, height: 400))
            XCTAssertEqual(size.width, width, accuracy: 0.5, "la rangée ne déborde pas, à \(width) pt")
            XCTAssertEqual(size.height, 44, accuracy: 0.5, "à \(width) pt")
        }
    }

    // MARK: - Le toucher ouvre les réglages de la conversation

    func test_openInfo_onTheOptions_opensTheSheetOnThatTab() {
        var state = ConversationComposerState()
        XCTAssertEqual(state.infoTab, .members)
        state.openInfo(on: .preferences)
        XCTAssertTrue(state.showConversationInfo)
        XCTAssertEqual(state.infoTab, .preferences)
    }

    func test_infoClosed_theNextOpeningStartsOnTheMembersAgain() {
        var state = ConversationComposerState()
        state.openInfo(on: .preferences)
        state.showConversationInfo = false
        state.infoClosed()
        XCTAssertEqual(state.infoTab, .members)
    }

    // MARK: - Le nom de qui l'on appelle

    func test_peerName_prefersTheTitleThenTheUsername() {
        XCTAssertEqual(HeaderCallEntry.peerName(in: Conversation(identifier: "c1", title: "Awa", participantUsername: "awa_k")), "Awa")
        XCTAssertEqual(HeaderCallEntry.peerName(in: Conversation(identifier: "c1", title: "", participantUsername: "awa_k")), "awa_k")
    }

    func test_peerName_neverShowsAnIdentifier() {
        let objectId = "6650f0c2a1b2c3d4e5f60718"
        let uuid = "7C9E6679-7425-40DE-944B-E07FC1F90AE7"
        XCTAssertEqual(HeaderCallEntry.peerName(in: Conversation(identifier: "c1", title: objectId, participantUsername: "awa_k")), "awa_k")
        XCTAssertEqual(HeaderCallEntry.peerName(in: Conversation(identifier: "c1", title: uuid, participantUsername: objectId)), "Inconnu")
        XCTAssertEqual(HeaderCallEntry.peerName(in: nil), "Inconnu")
    }
}
