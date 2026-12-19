import Foundation

// MARK: - Community Role

@available(*, deprecated, renamed: "MemberRole")
public typealias CommunityRole = MemberRole

// MARK: - Community Permissions

public enum CommunityPermission: String, CaseIterable {
    case inviteMembers
    case removeMembers
    case editCommunity
    case deleteCommunity
    case moderateContent
    case manageRoles
    case createConversations
    case editConversations
}

public enum CommunityPermissions {
    public static func forRole(_ role: MemberRole) -> Set<CommunityPermission> {
        switch role {
        case .creator, .admin:
            return Set(CommunityPermission.allCases)
        case .moderator:
            return [.inviteMembers, .removeMembers, .moderateContent, .createConversations, .editConversations]
        case .member:
            return [.createConversations]
        }
    }
}

// MARK: - API Community User

public struct APICommunityUser: Codable, Sendable, ProfileDecorWearer {
    public let id: String
    public let username: String
    public let displayName: String?
    public let avatar: String?
    public let isOnline: Bool?
    /// Le contour d'avatar équipé (#10945), servi avec la personne. Additif et tolérant : absent
    /// (ancien serveur, aucun contour) ⇒ `nil` ; illisible ⇒ aucun contour (`avatarRing == nil`).
    public var profileDecor: ServedProfileDecor? = nil

    public var name: String { displayName ?? username }
}

// MARK: - API Community Member

public struct APICommunityMember: Codable, Identifiable, Sendable {
    public let id: String
    public let communityId: String
    public let userId: String
    public let role: String
    public let joinedAt: Date?
    public let user: APICommunityUser?
    /// `pending` : une demande d'entrée qui attend qu'un admin ou un modérateur la valide (#19290). `nil` : serveur
    /// qui ne le sert pas, et la rangée se lit comme une entrée faite.
    public var status: String? = nil

    public var communityRole: MemberRole {
        MemberRole(rawValue: role) ?? .member
    }

    /// La même ligne sous un autre rôle : l'état optimiste d'un changement de rôle (#23565).
    public func with(role newRole: MemberRole) -> APICommunityMember {
        var copy = APICommunityMember(id: id, communityId: communityId, userId: userId, role: newRole.rawValue, joinedAt: joinedAt, user: user)
        copy.status = status
        return copy
    }
}

// MARK: - API Community Count

public struct APICommunityCount: Codable, Sendable {
    public let members: Int?
    public let Conversation: Int?

    enum CodingKeys: String, CodingKey {
        case members
        case Conversation
    }

    public var conversations: Int { Conversation ?? 0 }
}

// MARK: - API Community

/// API community payload used both for REST decoding and for the cache-first
/// store wired into `CacheCoordinator.shared.communities`. The persistence
/// requirements (`Codable + Sendable + CacheIdentifiable`) are why this type
/// is not limited to `Decodable` — the SWR pipeline needs to round-trip the
/// payload through GRDB.
public struct APICommunity: Codable, Identifiable, Sendable, CacheIdentifiable {
    public let id: String
    public let identifier: String
    public let name: String
    public let description: String?
    public let avatar: String?
    public let banner: String?
    public let isPrivate: Bool
    public let createdBy: String
    public let createdAt: Date
    public let updatedAt: Date?
    public let creator: APICommunityUser?
    public let members: [APICommunityMember]?
    public let _count: APICommunityCount?
    /// Flat count fields emitted by the `GET /communities` Fastify response
    /// schema. `fast-json-stringify` strips the raw Prisma `_count` object
    /// (it is not declared in `communitySchema`), so the list endpoint
    /// serialises `memberCount` / `conversationCount` directly. Optional so
    /// payloads carrying the legacy `_count` shape still decode.
    public let memberCount: Int?
    public let conversationCount: Int?
    /// Le rôle ACTIF du lecteur (`admin`, `moderator`, `member`), `nil` s'il
    /// n'est pas membre — servi par `GET /communities/:id` (#6378). `members`
    /// n'est jamais servi : c'est ce champ qui dit « Rejoindre » ou « Quitter ».
    public var currentUserRole: String? = nil
    /// Les AUTRES membres en ligne, en agrégat anonyme — servi par
    /// `GET /communities/:id` (#18014). `nil` : communauté trop petite pour
    /// qu'un compte reste anonyme, ou serveur qui ne le sert pas.
    public var onlineMemberCount: Int? = nil
    /// Les entrées faites PAR LE LIEN de la communauté, distinctes des ajouts directs et des invitations — servi par
    /// `GET /communities/:id` (#19290). `nil` : serveur qui ne le sert pas, et la fiche du lien s'en passe.
    public var linkEntryCount: Int? = nil
    /// Le lien d'entrée est en pause (#19661) — servi à tout lecteur par `GET /communities/:id` ; l'instant ne part
    /// qu'aux intendants. `nil` : serveur qui ne le sert pas.
    public var joinLinkPaused: Bool? = nil
    /// Chaque entrée attend qu'un administrateur ou un modérateur l'accepte (#19429) ;
    /// `nil` : serveur qui ne le sert pas, ou ancienne communauté à entrée directe.
    public var requiresJoinApproval: Bool? = nil
    /// La demande d'entrée du LECTEUR : `"pending"` quand elle attend une réponse,
    /// `nil` sinon — servi par `GET /communities/:id` (#19868).
    public var currentUserJoinRequest: String? = nil
    /// La date (ISO) à partir de laquelle le LECTEUR pourra redemander, après un
    /// refus de moins de sept jours — servi par `GET /communities/:id` (#19879),
    /// lu par iOS depuis #19948. `nil` : aucun refus récent, ou ancien serveur.
    public var currentUserJoinRetryAt: String? = nil

    /// « Demande refusée » tient jusqu'à cette date : seulement une date LISIBLE
    /// et À VENIR, jamais pour un membre ni pour une demande qui attend encore.
    public func joinDeclinedUntil(now: Date) -> Date? {
        guard currentUserRole == nil, currentUserJoinRequest != "pending",
              let retryAt = currentUserJoinRetryAt.flatMap(WireDate.date(from:)),
              retryAt > now else { return nil }
        return retryAt
    }
}

extension APICommunity {
    public func toCommunity() -> MeeshyCommunity {
        MeeshyCommunity(
            id: id,
            identifier: identifier,
            name: name,
            description: description,
            avatar: avatar,
            banner: banner,
            isPrivate: isPrivate,
            createdBy: createdBy,
            createdAt: createdAt,
            updatedAt: updatedAt ?? createdAt,
            memberCount: memberCount ?? _count?.members ?? members?.count ?? 0,
            conversationCount: conversationCount ?? _count?.conversations ?? 0,
            color: DynamicColorGenerator.colorForName(name),
            onlineMemberCount: onlineMemberCount.flatMap { $0 >= 0 ? $0 : nil }
        )
    }
}

// MARK: - API Community Search Result

public struct APICommunitySearchResult: Decodable, Identifiable {
    public let id: String
    public let name: String
    public let identifier: String
    public let description: String?
    public let avatar: String?
    public let isPrivate: Bool
    public let memberCount: Int?
    public let conversationCount: Int?
    public let createdAt: Date
    public let creator: APICommunityUser?
    public let members: [APICommunityMember]?

    public func toCommunity() -> MeeshyCommunity {
        MeeshyCommunity(
            id: id,
            identifier: identifier,
            name: name,
            description: description,
            avatar: avatar,
            isPrivate: isPrivate,
            createdAt: createdAt,
            updatedAt: createdAt,
            memberCount: memberCount ?? 0,
            conversationCount: conversationCount ?? 0,
            color: DynamicColorGenerator.colorForName(name)
        )
    }
}

// MARK: - Create Community Request

public struct CreateCommunityRequest: Encodable {
    public let name: String
    public let identifier: String?
    public let description: String?
    public let isPrivate: Bool

    public init(name: String, identifier: String? = nil, description: String? = nil, isPrivate: Bool = true) {
        self.name = name
        self.identifier = identifier
        self.description = description
        self.isPrivate = isPrivate
    }
}

// MARK: - Update Community Request

public struct UpdateCommunityRequest: Encodable {
    public let name: String?
    public let identifier: String?
    public let description: String?
    public let isPrivate: Bool?
    public let avatar: String?
    public let banner: String?

    public init(name: String? = nil, identifier: String? = nil, description: String? = nil,
                isPrivate: Bool? = nil, avatar: String? = nil, banner: String? = nil) {
        self.name = name
        self.identifier = identifier
        self.description = description
        self.isPrivate = isPrivate
        self.avatar = avatar
        self.banner = banner
    }
}

// MARK: - Invite Member Request

public struct InviteMemberRequest: Encodable {
    public let userId: String

    public init(userId: String) {
        self.userId = userId
    }
}

// MARK: - Join Community Request

/// Corps de `POST /communities/:id/join` (#19429) : `acceptsPending` dit au
/// serveur que ce client sait lire une demande en attente (202).
public struct JoinCommunityRequest: Encodable {
    public let acceptsPending: Bool
    /// `"link"` quand le lecteur arrive par l'adresse partagée de la communauté
    /// (#20332) : l'entrée est comptée comme venue du lien, et refusée (403
    /// `COMMUNITY_LINK_PAUSED`) quand un intendant l'a mis en pause. Absent
    /// sinon — la passerelle lit alors une entrée directe.
    public let via: String?

    public init(acceptsPending: Bool, viaLink: Bool = false) {
        self.acceptsPending = acceptsPending
        self.via = viaLink ? "link" : nil
    }
}

// MARK: - Identifier Availability

public struct IdentifierAvailability: Decodable {
    public let available: Bool
    public let identifier: String
}
