import Foundation

// MARK: - Read Status API Models

struct ReadStatusData: Decodable {
    let messageId: String
    let totalMembers: Int
    let receivedCount: Int
    let readCount: Int
    let notSeenCount: Int?
    let receivedBy: [ReceivedByUser]
    let readBy: [ReadByUser]
    let notSeenBy: [NotSeenByUser]?
    /// Les traces que le serveur a tues à CE lecteur, parce qu'il les retient lui-même (#25170). Leurs compteurs
    /// arrivent à zéro : ce champ dit que ce zéro n'est pas une mesure. Absent d'un serveur antérieur.
    let withheldForViewer: [String]?
}

struct ReceivedByUser: Decodable, Identifiable {
    let participantId: String
    let displayName: String
    let avatarURL: String?
    let receivedAt: Date
    var id: String { participantId }
}

struct ReadByUser: Decodable, Identifiable {
    let participantId: String
    let displayName: String
    let avatarURL: String?
    let readAt: Date
    var id: String { participantId }
}

struct NotSeenByUser: Decodable, Identifiable {
    let participantId: String
    let displayName: String
    let avatarURL: String?
    var id: String { participantId }
}
