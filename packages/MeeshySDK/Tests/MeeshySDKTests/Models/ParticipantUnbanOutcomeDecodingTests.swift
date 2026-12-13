import Foundation
import Testing
@testable import MeeshySDK

/// #23697 — ce que la levée de bannissement sert sur l'appartenance
/// (`services/gateway/src/routes/conversations/participant-ban-core.ts`,
/// `leveeServieResponseProperties`), décodé sans jamais faire échouer une
/// levée qui a réussi.
struct ParticipantUnbanOutcomeDecodingTests {

    private func decode(_ json: String) throws -> ParticipantUnbanOutcome {
        let envelope = try JSONDecoder().decode(APIResponse<ParticipantUnbanOutcome>.self, from: Data(json.utf8))
        return envelope.data
    }

    @Test func restoredMembership_hasNoWithheldCause() throws {
        let outcome = try decode(#"{"success":true,"data":{"participantId":"p1","userId":"u1","membershipRestored":true}}"#)
        #expect(outcome.membershipRestored == true)
        #expect(outcome.withheldCause == nil)
    }

    @Test func withheldMembership_carriesCodeMessageConversationAndDelay() throws {
        let outcome = try decode(#"""
        {"success":true,"data":{"participantId":"p1","userId":"u1","membershipRestored":false,
         "membershipWithheld":{"code":"COMMUNITY_ADDITION_BUDGET_EXCEEDED","message":"Try again later.","retryAfter":300}}}
        """#)
        #expect(outcome.withheldCause == MembershipWithheld(code: "COMMUNITY_ADDITION_BUDGET_EXCEEDED", message: "Try again later.", retryAfter: 300))
    }

    @Test func pairRefusal_namesTheConversationToOpen() throws {
        let outcome = try decode(#"""
        {"success":true,"data":{"participantId":"p1","userId":"u1","membershipRestored":false,
         "membershipWithheld":{"code":"DIRECT_READABLE_RETURN_SUPERSEDED","message":"Open it.","existingConversationId":"c2"}}}
        """#)
        #expect(outcome.withheldCause?.existingConversationId == "c2")
    }

    @Test func olderGateway_withoutTheFields_decodesAsNothingSaid() throws {
        let outcome = try decode(#"{"success":true,"data":{"participantId":"p1","userId":"u1"}}"#)
        #expect(outcome.membershipRestored == nil)
        #expect(outcome.withheldCause == nil)
    }

    @Test func unreadableCause_doesNotFailTheLiftedBan() throws {
        let outcome = try decode(#"{"success":true,"data":{"membershipRestored":false,"membershipWithheld":{"code":42}}}"#)
        #expect(outcome.membershipRestored == false)
        #expect(outcome.withheldCause == nil)
    }
}
