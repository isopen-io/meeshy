import Foundation

/// Une personne bannie d'une conversation, telle que la sert
/// `GET /conversations/:id/participants/banned` (#23697) — modérateur et
/// au-dessus, le plus récent d'abord.
///
/// `GET …/participants` ne sert que les lignes vivantes : un bannissement ferme
/// la ligne, donc la personne bannie n'apparaît que dans cette liste-ci. C'est
/// elle qui rend la levée joignable après coup, et pour un visiteur sans compte.
///
/// La projection est fermée côté passerelle (identité, rang, date, droit de
/// lever) : rien de plus ne se lit ici.
public struct BannedParticipant: Decodable, Sendable, Equatable, Identifiable {
    public let participantId: String
    public let userId: String?
    public let username: String?
    public let displayName: String
    public let avatar: String?
    /// Rang DANS la conversation au moment du bannissement.
    public let role: MemberRole
    public let bannedAt: Date?
    /// La passerelle dit si l'appelant peut lever CE bannissement (rang
    /// strictement supérieur). Absent ⇒ non : aucun bouton qu'elle refuserait.
    public let canLift: Bool

    public var id: String { participantId }

    /// La clé que `PATCH …/participants/:key/unban` accepte : la ligne de
    /// participant, seule identité d'un visiteur venu par un lien.
    public var liftKey: String { participantId }

    public init(
        participantId: String,
        userId: String? = nil,
        username: String? = nil,
        displayName: String,
        avatar: String? = nil,
        role: MemberRole = .member,
        bannedAt: Date? = nil,
        canLift: Bool
    ) {
        self.participantId = participantId
        self.userId = userId
        self.username = username
        self.displayName = displayName
        self.avatar = avatar
        self.role = role
        self.bannedAt = bannedAt
        self.canLift = canLift
    }

    private enum CodingKeys: String, CodingKey {
        case participantId, userId, username, displayName, avatar, role, bannedAt, canLift
    }

    private enum DecodingFailure: Error { case missingParticipantId }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        func text(_ key: CodingKeys) -> String? {
            guard let value = try? container.decodeIfPresent(String.self, forKey: key) else { return nil }
            return value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : value
        }
        guard let participantId = text(.participantId) else { throw DecodingFailure.missingParticipantId }
        self.participantId = participantId
        self.userId = text(.userId)
        self.username = text(.username)
        self.displayName = text(.displayName) ?? text(.username) ?? ""
        self.avatar = text(.avatar)
        self.role = text(.role).flatMap { MemberRole(rawValue: $0.lowercased()) } ?? .member
        self.bannedAt = text(.bannedAt).flatMap { WireDate.date(from: $0) }
        self.canLift = (try? container.decodeIfPresent(Bool.self, forKey: .canLift)) == true
    }
}
