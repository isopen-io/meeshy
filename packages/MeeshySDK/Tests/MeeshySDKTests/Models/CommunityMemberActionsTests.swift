import Foundation
import Testing
@testable import MeeshySDK

/// Le menu d'une ligne de membre n'offre que ce que la passerelle accepte
/// (#22354, miroir de `CommunityMemberActions` Android) : aucun rôle « créateur »,
/// jamais le rôle actuel, rien sur soi-même ni sur le créateur, rien sans droit
/// de gestion, et rien tant que le créateur n'est pas connu.
struct CommunityMemberActionsTests {

    private func member(_ userId: String, role: String = "member") -> APICommunityMember {
        APICommunityMember(id: "row-\(userId)", communityId: "c1", userId: userId, role: role, joinedAt: nil, user: nil)
    }

    @Test func managerOnAMember_offersTheOtherAssignableRolesAndRemoval() {
        let actions = CommunityMemberActions.forMember(
            member("bob", role: "member"), viewerCanManage: true, viewerId: "alice", createdBy: "carol"
        )

        #expect(actions.assignableRoles == [.admin, .moderator])
        #expect(actions.canRemove)
        #expect(!actions.isEmpty)
    }

    @Test func theCreatorRoleIsNeverOffered() {
        let actions = CommunityMemberActions.forMember(
            member("bob", role: "moderator"), viewerCanManage: true, viewerId: "alice", createdBy: "carol"
        )

        #expect(actions.assignableRoles == [.admin, .member])
        #expect(!actions.assignableRoles.contains(.creator))
    }

    @Test func viewerWithoutManagement_getsNothing() {
        let actions = CommunityMemberActions.forMember(
            member("bob"), viewerCanManage: false, viewerId: "alice", createdBy: "carol"
        )

        #expect(actions.isEmpty)
    }

    @Test func ownRow_getsNothing() {
        let actions = CommunityMemberActions.forMember(
            member("alice", role: "admin"), viewerCanManage: true, viewerId: "alice", createdBy: "carol"
        )

        #expect(actions.isEmpty)
    }

    @Test func creatorRow_getsNothing() {
        let actions = CommunityMemberActions.forMember(
            member("carol", role: "admin"), viewerCanManage: true, viewerId: "alice", createdBy: "carol"
        )

        #expect(actions.isEmpty)
    }

    @Test func unknownCreatorOrViewer_failsClosed() {
        #expect(CommunityMemberActions.forMember(
            member("bob"), viewerCanManage: true, viewerId: "alice", createdBy: nil
        ).isEmpty)
        #expect(CommunityMemberActions.forMember(
            member("bob"), viewerCanManage: true, viewerId: "", createdBy: "carol"
        ).isEmpty)
    }
}
