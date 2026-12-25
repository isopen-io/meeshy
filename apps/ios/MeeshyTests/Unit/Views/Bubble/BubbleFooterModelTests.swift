import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

@MainActor
final class BubbleFooterModelTests: XCTestCase {

    private func makeModel(
        deliveryStatus: MeeshyMessage.DeliveryStatus = .sent,
        isMe: Bool = true,
        isOnline: Bool = true,
        sendStartedAt: Date? = nil
    ) -> BubbleFooterModel {
        BubbleFooterModel.make(
            timeString: "09:41",
            deliveryStatus: deliveryStatus,
            isMe: isMe,
            isOnline: isOnline,
            sender: nil,
            sendStartedAt: sendStartedAt
        )
    }

    // MARK: - Timestamp toujours visible

    // MARK: - SenderIdentity.handle — « @ » seul n'est pas une identité

    /// Le fil sert un pseudo VIDE pour un participant anonyme (`username: ""`)
    /// et la bulle affichait un « @ » nu sous son nom.
    func test_senderHandle_emptyOrNilUsername_yieldsNoHandle() {
        XCTAssertNil(SenderIdentity.handle(fromUsername: nil))
        XCTAssertNil(SenderIdentity.handle(fromUsername: ""))
    }

    func test_senderHandle_prefixesUsername() {
        XCTAssertEqual(SenderIdentity.handle(fromUsername: "atabeth"), "@atabeth")
    }

    // MARK: - SenderIdentity.isHere — « est dans la conversation » (#8892)

    private func makeSender(isHere: ConversationHere) -> SenderIdentity {
        SenderIdentity(
            name: "Awa", username: "@awa", role: nil, avatarURL: nil,
            accentColor: "#6366F1", moodEmoji: nil, presence: .online,
            storyRing: .none, isHere: isHere
        )
    }

    func test_senderIdentity_isHereChange_invalidatesTheFooter() {
        XCTAssertNotEqual(makeSender(isHere: false), makeSender(isHere: true))
        XCTAssertNotEqual(makeSender(isHere: .here), makeSender(isHere: .active))
    }

    func test_senderIdentity_isHereOmitted_defaultsToAbsent() {
        let sender = SenderIdentity(
            name: "Awa", username: nil, role: nil, avatarURL: nil,
            accentColor: "#6366F1", moodEmoji: nil, presence: nil, storyRing: .none
        )
        XCTAssertEqual(sender.isHere, .absent)
    }

    func test_make_directNonLastSent_showsTimestamp() {
        // Nouveau contrat : l'heure s'affiche sur TOUTES les bulles, y compris
        // une bulle envoyée intermédiaire en conversation directe.
        XCTAssertEqual(makeModel(deliveryStatus: .sent).timestamp, "09:41")
    }

    func test_make_directNonLastReceived_showsTimestamp() {
        XCTAssertEqual(makeModel(deliveryStatus: .read, isMe: false).timestamp, "09:41")
    }

    func test_make_directLastSent_showsTimestamp() {
        XCTAssertEqual(makeModel(deliveryStatus: .sent).timestamp, "09:41")
    }

    func test_make_directSending_showsTimestamp() {
        XCTAssertEqual(makeModel(deliveryStatus: .sending).timestamp, "09:41")
    }

    func test_make_directFailed_showsTimestamp() {
        XCTAssertEqual(makeModel(deliveryStatus: .failed).timestamp, "09:41")
    }

    func test_make_groupNonLast_showsTimestamp() {
        XCTAssertEqual(makeModel(deliveryStatus: .sent).timestamp, "09:41")
    }

    // MARK: - Delivery côté sortant uniquement

    func test_make_received_hidesDelivery() {
        XCTAssertNil(makeModel(deliveryStatus: .read, isMe: false).delivery)
    }

    func test_make_sent_carriesDelivery() {
        XCTAssertEqual(makeModel(deliveryStatus: .delivered).delivery, .delivered)
    }

    // MARK: - États dérivés

    func test_make_offline_setsIsOffline() {
        XCTAssertTrue(makeModel(isOnline: false).isOffline)
    }

    func test_isPending_trueForSendingNotFailed() {
        XCTAssertTrue(makeModel(deliveryStatus: .sending).isPending)
        XCTAssertTrue(makeModel(deliveryStatus: .clock).isPending)
        XCTAssertFalse(makeModel(deliveryStatus: .sent).isPending)
        XCTAssertFalse(makeModel(deliveryStatus: .failed).isPending)
    }

    func test_isFailed_onlyForFailed() {
        XCTAssertTrue(makeModel(deliveryStatus: .failed).isFailed)
        XCTAssertFalse(makeModel(deliveryStatus: .sending).isFailed)
    }

    // MARK: - sendStartedAt (backlog B.4 — clock reveal debounce)

    func test_make_sending_carriesSendStartedAt() {
        let start = Date()
        XCTAssertEqual(makeModel(deliveryStatus: .sending, sendStartedAt: start).sendStartedAt, start)
    }

    func test_make_notSending_omitsSendStartedAt() {
        XCTAssertNil(makeModel(deliveryStatus: .sent, sendStartedAt: Date()).sendStartedAt)
    }

    func test_make_receivedSending_omitsSendStartedAt() {
        // isMe gates `delivery` itself to nil already; sendStartedAt must
        // follow the same gate rather than leaking a start time nobody reads.
        XCTAssertNil(makeModel(deliveryStatus: .sending, isMe: false, sendStartedAt: Date()).sendStartedAt)
    }

    // MARK: - BUG3 — single retry affordance (footer vs orange band)

    // A failed outgoing message renders the orange `BubbleFailedRetryBar`, which
    // owns the resend action. The footer must NOT also expose its own retry
    // button (the historical `arrow.clockwise`) — otherwise the user sees two
    // competing affordances and the footer tap conflicts with the status sheet.

    func test_footerShowsRetry_falseWhenFailedOutgoing_bandOwnsRetry() {
        XCTAssertFalse(BubbleStandardLayout.footerShowsRetry(isFailedOutgoing: true))
    }

    func test_footerShowsRetry_trueWhenNotFailedOutgoing() {
        XCTAssertTrue(BubbleStandardLayout.footerShowsRetry(isFailedOutgoing: false))
    }

    // MARK: - #26424 : une suite de bulles porte une seule marque de traduction

    func test_footerTranslation_theGroupCarrier_showsItsOwnAction() {
        let ready = TranslationAction.translate(language: "fr", state: .ready)
        let pending = TranslationAction.translate(language: "fr", state: .pending)

        XCTAssertEqual(BubbleStandardLayout.footerTranslation(ready, includesControls: true, carriesGroupFlags: true), ready)
        XCTAssertEqual(BubbleStandardLayout.footerTranslation(pending, includesControls: true, carriesGroupFlags: true), pending)
        XCTAssertEqual(BubbleStandardLayout.footerTranslation(.showOriginal, includesControls: true, carriesGroupFlags: true), TranslationAction.showOriginal)
    }

    func test_footerTranslation_anotherMemberOfTheGroup_showsNoMark() {
        let ready = TranslationAction.translate(language: "fr", state: .ready)

        XCTAssertEqual(BubbleStandardLayout.footerTranslation(ready, includesControls: true, carriesGroupFlags: false), TranslationAction.none)
        XCTAssertEqual(BubbleStandardLayout.footerTranslation(.showOriginal, includesControls: true, carriesGroupFlags: false), TranslationAction.none,
                       "un membre traduit par le geste de sa suite se rend à l'original par le porteur")
    }

    func test_footerTranslation_nothingToTranslate_showsNoMarkEvenOnTheCarrier() {
        let ready = TranslationAction.translate(language: "fr", state: .ready)

        XCTAssertEqual(BubbleStandardLayout.footerTranslation(TranslationAction.none, includesControls: true, carriesGroupFlags: true), TranslationAction.none)
        XCTAssertEqual(BubbleStandardLayout.footerTranslation(ready, includesControls: false, carriesGroupFlags: true), TranslationAction.none,
                       "un emoji n'a pas de langue")
    }

    // MARK: - #10794 : la coche « lu » se distingue sur ma bulle

    private func readModel(isMe: Bool) -> BubbleFooterModel {
        BubbleFooterModel.make(
            timeString: "12:36", deliveryStatus: .read, isMe: isMe, isOnline: true,
            sender: nil
        )
    }

    func test_readsOnBadge_sentMessageOnFill_isTrue() {
        XCTAssertTrue(readModel(isMe: true).readsOnBadge(in: .row))
        XCTAssertTrue(readModel(isMe: true).readsOnBadge(in: .overlay))
    }

    func test_readsOnBadge_offBubbleOrReceived_isFalse() {
        XCTAssertFalse(readModel(isMe: true).readsOnBadge(in: .compact))
        XCTAssertFalse(readModel(isMe: false).readsOnBadge(in: .row))
    }

    func test_readBadge_tintOnFill_meetsTextContrast() {
        func luminance(_ color: Color) -> Double {
            var (r, g, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
            UIColor(color).getRed(&r, green: &g, blue: &b, alpha: &a)
            let channels = [r, g, b].map { channel -> Double in
                let c = Double(channel)
                return c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
            }
            return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
        }
        let fill = luminance(BubbleDeliveryCheck.readBadgeFill)
        let tint = luminance(BubbleDeliveryCheck.readBadgeTint)
        XCTAssertGreaterThanOrEqual((max(fill, tint) + 0.05) / (min(fill, tint) + 0.05), 4.5)
    }
}
