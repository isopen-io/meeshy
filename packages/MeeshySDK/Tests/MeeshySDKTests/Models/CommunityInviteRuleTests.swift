import Foundation
import Testing
@testable import MeeshySDK

/// Qui peut inviter (#22349) : la règle de `POST /communities/:id/invite`. Dans
/// une communauté ouverte, tout membre ; dans une communauté privée, ses
/// administrateurs et ses modérateurs seulement ; jamais un non-membre. Miroir
/// de `CommunityAccess.canInvite` (Android) et de `canInviteOf` (web).
struct CommunityInviteRuleTests {

    @Test func aNonMemberNeverInvites() {
        #expect(!CommunityInviteRule.mayInvite(role: nil, isPrivate: false))
        #expect(!CommunityInviteRule.mayInvite(role: nil, isPrivate: true))
    }

    @Test func anyMemberInvitesToAnOpenCommunity() {
        #expect(CommunityInviteRule.mayInvite(role: .member, isPrivate: false))
        #expect(CommunityInviteRule.mayInvite(role: .moderator, isPrivate: false))
        #expect(CommunityInviteRule.mayInvite(role: .admin, isPrivate: false))
    }

    @Test func aPlainMemberDoesNotInviteToAPrivateCommunity() {
        #expect(!CommunityInviteRule.mayInvite(role: .member, isPrivate: true))
    }

    @Test func stewardsInviteToAPrivateCommunity() {
        #expect(CommunityInviteRule.mayInvite(role: .moderator, isPrivate: true))
        #expect(CommunityInviteRule.mayInvite(role: .admin, isPrivate: true))
        #expect(CommunityInviteRule.mayInvite(role: .creator, isPrivate: true))
    }
}
