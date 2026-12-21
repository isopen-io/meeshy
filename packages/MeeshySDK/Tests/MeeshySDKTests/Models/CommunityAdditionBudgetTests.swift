import Foundation
import Testing
@testable import MeeshySDK

/// Le refus du budget d'ajouts sans accord (#19812) se lit par son code machine,
/// jamais par la phrase du serveur ni par le seul statut 429 (#20664).
struct CommunityAdditionBudgetTests {

    @Test func rejectedWithTheBudgetCode_isThrottled() {
        let error = MeeshyError.rejected(APIRejection(
            statusCode: 429, code: "COMMUNITY_ADDITION_BUDGET_EXCEEDED", message: "Trop d'ajouts"
        ))

        #expect(CommunityAdditionBudget.isThrottled(error))
    }

    @Test func bare429_isAnOrdinaryFailure() {
        #expect(!CommunityAdditionBudget.isThrottled(MeeshyError.server(statusCode: 429, message: "Trop de requetes")))
    }

    @Test func otherCodeOrOtherStatus_isNotThrottled() {
        #expect(!CommunityAdditionBudget.isThrottled(MeeshyError.rejected(APIRejection(
            statusCode: 429, code: "DAILY_COMMENT_LIMIT", message: "x"
        ))))
        #expect(!CommunityAdditionBudget.isThrottled(MeeshyError.rejected(APIRejection(
            statusCode: 400, code: "COMMUNITY_ADDITION_BUDGET_EXCEEDED", message: "x"
        ))))
        #expect(!CommunityAdditionBudget.isThrottled(MeeshyError.server(statusCode: 500, message: "x")))
    }

    // MARK: - Le refus d'un geste plus gros que le plafond (#20704, #22208)

    @Test func tooManyWithItsLimit_saysTheServedCeiling() {
        let error = MeeshyError.rejected(APIRejection(
            statusCode: 409, code: "COMMUNITY_ADDITION_TOO_MANY_ENTRANTS", message: "x", limit: 30
        ))

        #expect(CommunityAdditionBudget.refusal(of: error) == .tooMany(limit: 30))
    }

    @Test func throttled_isTheRetryLaterRefusal() {
        let error = MeeshyError.rejected(APIRejection(
            statusCode: 429, code: "COMMUNITY_ADDITION_BUDGET_EXCEEDED", message: "x"
        ))

        #expect(CommunityAdditionBudget.refusal(of: error) == .throttled)
    }

    @Test func tooManyWithoutAReadableLimit_inventsNoNumber() {
        #expect(CommunityAdditionBudget.refusal(of: MeeshyError.rejected(APIRejection(
            statusCode: 409, code: "COMMUNITY_ADDITION_TOO_MANY_ENTRANTS", message: "x"
        ))) == nil)
        #expect(CommunityAdditionBudget.refusal(of: MeeshyError.rejected(APIRejection(
            statusCode: 409, code: "COMMUNITY_ADDITION_TOO_MANY_ENTRANTS", message: "x", limit: 0
        ))) == nil)
    }

    @Test func anyOtherFailure_isNoAdditionRefusal() {
        #expect(CommunityAdditionBudget.refusal(of: MeeshyError.rejected(APIRejection(
            statusCode: 409, code: "IDENTIFIER_TAKEN", message: "x", limit: 30
        ))) == nil)
        #expect(CommunityAdditionBudget.refusal(of: MeeshyError.server(statusCode: 409, message: "x")) == nil)
        #expect(CommunityAdditionBudget.refusal(of: MeeshyError.server(statusCode: 429, message: "x")) == nil)
    }
}
