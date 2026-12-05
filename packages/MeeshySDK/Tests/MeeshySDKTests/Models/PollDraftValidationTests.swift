import Foundation
import Testing
@testable import MeeshySDK

/// #12640 — ce que `pollCreateRequestSchema` (`packages/shared/types/poll.ts`)
/// et la passerelle refuseraient, dit avant l'aller-retour.
struct PollDraftValidationTests {

    private let now = PollFixtures.date("2026-12-05T12:00:00.000Z")

    private func draft(question: String = "Où dîne-t-on ?", options: [String] = ["Italien", "Japonais"], closesAt: Date? = nil) -> PollCreateRequest {
        PollCreateRequest(question: question, options: options, closesAt: closesAt)
    }

    @Test func test_issues_validDraft_isEmpty() {
        #expect(draft().issues(now: now).isEmpty)
        #expect(draft().firstIssue(now: now) == nil)
    }

    @Test func test_issues_blankQuestion_isQuestionEmpty() {
        #expect(draft(question: "  \n ").issues(now: now) == [.questionEmpty])
    }

    @Test func test_issues_questionLength_isBoundedOnTheTrimmedText() {
        let atLimit = String(repeating: "a", count: PollLimits.questionMaxLength)

        #expect(draft(question: "  \(atLimit)  ").issues(now: now).isEmpty)
        #expect(draft(question: atLimit + "a").issues(now: now) == [.questionTooLong(limit: 300)])
    }

    @Test func test_issues_lengthCountsUtf16UnitsLikeTheGateway() {
        let fiftyEmoji = String(repeating: "😀", count: 50)

        #expect(draft(options: [fiftyEmoji, "B"]).issues(now: now).isEmpty)
        #expect(draft(options: [fiftyEmoji + "😀", "B"]).issues(now: now) == [.optionTooLong(index: 0, limit: 100)])
    }

    @Test func test_issues_optionCount_isBetweenTwoAndTen() {
        let ten = (1...10).map { "Option \($0)" }

        #expect(draft(options: ["Seule"]).issues(now: now) == [.tooFewOptions(minimum: 2)])
        #expect(draft(options: ten).issues(now: now).isEmpty)
        #expect(draft(options: ten + ["Option 11"]).issues(now: now) == [.tooManyOptions(maximum: 10)])
    }

    @Test func test_issues_blankOption_namesItsIndex() {
        #expect(draft(options: ["Italien", "  ", "Japonais"]).issues(now: now) == [.optionEmpty(index: 1)])
    }

    @Test func test_issues_duplicateOption_ignoresCaseAndSurroundingSpaces() {
        #expect(draft(options: ["Italien", "Japonais", " ITALIEN "]).issues(now: now) == [.duplicateOption(index: 2)])
    }

    @Test func test_issues_closesAt_mustBeStrictlyInTheFuture() {
        #expect(draft(closesAt: now).issues(now: now) == [.closesAtInPast])
        #expect(draft(closesAt: now.addingTimeInterval(-60)).issues(now: now) == [.closesAtInPast])
        #expect(draft(closesAt: now.addingTimeInterval(1)).issues(now: now).isEmpty)
    }

    @Test func test_issues_severalDefects_comeInReadingOrder() {
        let issues = draft(question: "", options: ["A", "a", ""], closesAt: now).issues(now: now)

        #expect(issues == [.questionEmpty, .duplicateOption(index: 1), .optionEmpty(index: 2), .closesAtInPast])
        #expect(draft(question: "", options: ["A"]).firstIssue(now: now) == .questionEmpty)
    }

    @Test func test_cleaned_trimsAndDropsBlankOptions_keepingTheRest() {
        let request = PollCreateRequest(
            question: "  Où ?  ", options: [" Italien ", "", "  ", "Japonais"], multipleChoice: true, anonymous: true,
            closesAt: now, clientMessageId: "cid_1", originalLanguage: "fr"
        )

        #expect(request.cleaned() == PollCreateRequest(
            question: "Où ?", options: ["Italien", "Japonais"], multipleChoice: true, anonymous: true,
            closesAt: now, clientMessageId: "cid_1", originalLanguage: "fr"
        ))
    }

    @Test func test_cleaned_draftWithOnlyBlankRows_becomesSendable() {
        let composed = draft(options: ["Italien", "Japonais", ""])

        #expect(composed.issues(now: now) == [.optionEmpty(index: 2)])
        #expect(composed.cleaned().issues(now: now).isEmpty)
    }
}
