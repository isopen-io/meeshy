import Foundation

/// Ce qu'on peut faire d'une ligne de la liste des membres (#22354) : changer son
/// rôle parmi ceux que la passerelle accepte (admin, modérateur, membre — jamais
/// « créateur »), hors le sien, et la retirer. Jamais sur soi-même (on quitte par
/// « Quitter »), jamais sur le créateur, que la passerelle protège
/// (`COMMUNITY_CREATOR_PROTECTED`). Tant que le créateur ou le lecteur n'est pas
/// connu, rien n'est offert : un geste offert ne revient jamais en 403.
/// Miroir de `CommunityMemberActions` Android (`core/model/.../CommunityAccess.kt`).
public struct CommunityMemberActions: Equatable, Sendable {
    public let assignableRoles: [MemberRole]
    public let canRemove: Bool

    public var isEmpty: Bool { assignableRoles.isEmpty && !canRemove }

    public static let none = CommunityMemberActions(assignableRoles: [], canRemove: false)

    public static let assignable: [MemberRole] = [.admin, .moderator, .member]

    public init(assignableRoles: [MemberRole], canRemove: Bool) {
        self.assignableRoles = assignableRoles
        self.canRemove = canRemove
    }

    public static func forMember(
        _ member: APICommunityMember,
        viewerCanManage: Bool,
        viewerId: String,
        createdBy: String?
    ) -> CommunityMemberActions {
        guard viewerCanManage,
              !viewerId.isEmpty,
              let createdBy,
              member.userId != viewerId,
              member.userId != createdBy
        else { return .none }
        return CommunityMemberActions(
            assignableRoles: assignable.filter { $0 != member.communityRole },
            canRemove: true
        )
    }
}
