import Foundation
import Testing
@testable import MeeshySDK

/// #23697 — la liste servie par `GET /conversations/:id/participants/banned`
/// (`services/gateway/src/routes/conversations/participants-banned.ts`),
/// décodée ligne par ligne : une ligne illisible tombe seule, la liste reste.
struct BannedParticipantDecodingTests {

    private func decode(_ json: String) throws -> [BannedParticipant] {
        let envelope = try JSONDecoder().decode(APIResponse<LossyDecodableArray<BannedParticipant>>.self, from: Data(json.utf8))
        return envelope.data.elements
    }

    @Test func servedRow_carriesIdentityRankDateAndLiftRight() throws {
        let rows = try decode(#"""
        {"success":true,"data":[{"participantId":"p1","userId":"u1","username":"ada","displayName":"Ada","avatar":"https://a/x.png",
         "role":"MODERATOR","bannedAt":"2026-12-13T10:00:00.000Z","canLift":true}]}
        """#)
        let row = try #require(rows.first)
        #expect(row.id == "p1")
        #expect(row.userId == "u1")
        #expect(row.displayName == "Ada")
        #expect(row.avatar == "https://a/x.png")
        #expect(row.role == .moderator)
        #expect(row.bannedAt == WireDate.date(from: "2026-12-13T10:00:00.000Z"))
        #expect(row.canLift)
    }

    @Test func visitorWithoutAccount_isKeyedByItsParticipantId() throws {
        let rows = try decode(#"{"success":true,"data":[{"participantId":"p9","userId":null,"username":null,"displayName":"Invité","avatar":null,"role":"MEMBER","bannedAt":"2026-12-13T10:00:00Z","canLift":true}]}"#)
        #expect(rows.first?.liftKey == "p9")
        #expect(rows.first?.userId == nil)
    }

    @Test func missingLiftRight_offersNoLift() throws {
        let rows = try decode(#"{"success":true,"data":[{"participantId":"p1","displayName":"Ada","bannedAt":"2026-12-13T10:00:00Z"}]}"#)
        #expect(rows.first?.canLift == false)
        #expect(rows.first?.role == .member)
    }

    @Test func emptyDisplayName_fallsBackOnUsername() throws {
        let rows = try decode(#"{"success":true,"data":[{"participantId":"p1","username":"ada","displayName":"  ","bannedAt":"2026-12-13T10:00:00Z","canLift":true}]}"#)
        #expect(rows.first?.displayName == "ada")
    }

    @Test func unreadableRow_dropsAlone() throws {
        let rows = try decode(#"""
        {"success":true,"data":[{"participantId":"","displayName":"x","bannedAt":"2026-12-13T10:00:00Z"},
         {"displayName":"no id"}, 42,
         {"participantId":"p2","displayName":"Bob","bannedAt":"2026-12-13T10:00:00Z","canLift":false}]}
        """#)
        #expect(rows.map(\.id) == ["p2"])
    }
}
