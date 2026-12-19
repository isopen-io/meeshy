import XCTest
import MeeshySDK
@testable import MeeshyUI

/// #23697 — après une levée de bannissement, le modérateur lit pourquoi la
/// personne n'est pas revenue, au lieu de « Bannissement levé » seul. Les
/// attendus ne dépendent pas de la langue du poste : on compare à la phrase
/// SERVIE, jamais à une traduction.
@MainActor
final class UnbanWithheldNoticeTests: XCTestCase {

    private let served = "Served English sentence."

    private func withheld(_ code: String, conversationId: String? = nil, retryAfter: Int? = nil) -> ParticipantUnbanOutcome {
        ParticipantUnbanOutcome(
            membershipRestored: false,
            membershipWithheld: MembershipWithheld(code: code, message: served, existingConversationId: conversationId, retryAfter: retryAfter)
        )
    }

    func test_init_membershipRestored_saysNothingMore() {
        XCTAssertNil(UnbanWithheldNotice(outcome: ParticipantUnbanOutcome(membershipRestored: true)))
    }

    func test_init_olderGateway_saysNothingMore() {
        XCTAssertNil(UnbanWithheldNotice(outcome: ParticipantUnbanOutcome()))
    }

    func test_init_everyKnownCode_isTranslatedRatherThanServed() {
        let codes = [
            "CONVERSATION_CLOSED", "CONVERSATION_STATE_UNVERIFIABLE", "COMMUNITY_INVITE_FORBIDDEN",
            "COMMUNITY_PARTICIPANT_NOT_ADDABLE", "COMMUNITY_ADDITION_BUDGET_EXCEEDED", "COMMUNITY_ADMISSION_FAILED",
            "COMMUNITY_MEMBERSHIP_WITHDRAWN", "COMMUNITY_MEMBERSHIP_UNVERIFIABLE", "E2EE_DIRECT_STAYS_A_PAIR",
            "E2EE_DIRECT_ALREADY_END_TO_END", "DIRECT_READABLE_RETURN_SUPERSEDED", "EXTERNAL_CONVERSATION_SINGLE_MEMBER",
        ]
        for code in codes {
            let notice = UnbanWithheldNotice(outcome: withheld(code))
            XCTAssertEqual(notice?.code, code)
            XCTAssertNotEqual(notice?.message, served, code)
            XCTAssertFalse(notice?.message.hasPrefix("conversation.settings.") ?? true, code)
        }
    }

    func test_init_unknownCode_fallsBackOnTheServedSentence() {
        XCTAssertEqual(UnbanWithheldNotice(outcome: withheld("A_FUTURE_CODE"))?.message, served)
    }

    func test_init_namedConversation_isOffered_emptyOneIsNot() {
        XCTAssertEqual(UnbanWithheldNotice(outcome: withheld("DIRECT_READABLE_RETURN_SUPERSEDED", conversationId: "c2"))?.existingConversationId, "c2")
        XCTAssertNil(UnbanWithheldNotice(outcome: withheld("DIRECT_READABLE_RETURN_SUPERSEDED", conversationId: ""))?.existingConversationId)
    }

    func test_fullMessage_saysWhenToRetry_onlyWithAPositiveDelay() throws {
        let budget = try XCTUnwrap(UnbanWithheldNotice(outcome: withheld("COMMUNITY_ADDITION_BUDGET_EXCEEDED", retryAfter: 300)))
        let delay = try XCTUnwrap(budget.retryDelay)
        XCTAssertTrue(budget.fullMessage.hasPrefix(budget.message))
        XCTAssertTrue(budget.fullMessage.contains(delay))

        let none = try XCTUnwrap(UnbanWithheldNotice(outcome: withheld("COMMUNITY_ADDITION_BUDGET_EXCEEDED", retryAfter: 0)))
        XCTAssertNil(none.retryDelay)
        XCTAssertEqual(none.fullMessage, none.message)
    }

    func test_delayText_roundsMinutesUp() {
        XCTAssertEqual(UnbanWithheldNotice.delayText(seconds: 61), UnbanWithheldNotice.delayText(seconds: 120))
        XCTAssertNil(UnbanWithheldNotice.delayText(seconds: -5))
    }

    func test_delayText_roundsHoursUp_neverInvitesAnEarlyRetry() {
        XCTAssertEqual(UnbanWithheldNotice.delayText(seconds: 3601), UnbanWithheldNotice.delayText(seconds: 7200))
        XCTAssertNotEqual(UnbanWithheldNotice.delayText(seconds: 5400), UnbanWithheldNotice.delayText(seconds: 3600))
    }

    func test_announceUnban_withheld_showsTheCause_restored_doesNot() {
        let sut = ConversationSettingsViewModel(
            conversation: MeeshyConversation(id: "conv-1", identifier: "conv-1", type: .group),
            imageUploader: UserService.shared,
            conversationService: ConversationService.shared
        )

        sut.announceUnban(ParticipantUnbanOutcome(membershipRestored: true))
        XCTAssertNil(sut.unbanWithheldNotice)

        sut.announceUnban(withheld("CONVERSATION_CLOSED"))
        XCTAssertEqual(sut.unbanWithheldNotice?.code, "CONVERSATION_CLOSED")
    }
}
