import Foundation
import MeeshySDK

/// **Ce qu'un usage récent peut être** (#23181). Le registre est UNIQUE : un
/// genre par chose qu'on réutilise vite, et non un store par écran.
nonisolated enum RecentUsageKind: String, CaseIterable, Codable, Sendable {
    case image
    case video
    case sticker
    case emoji
    case sound
    case conversation
    case postViewed
    case reelViewed
    case liked
    case published

    /// Le genre « vu » d'un contenu regardé : un post, un réel. Une story et un
    /// statut s'éteignent d'eux-mêmes et ne se resservent pas.
    static func viewed(_ contentType: EngagementSession.ContentType) -> RecentUsageKind? {
        switch contentType {
        case .post: return .postViewed
        case .reel: return .reelViewed
        case .story, .status: return nil
        }
    }
}

/// Un usage : le genre, l'identifiant STABLE de la chose (pièce jointe,
/// sticker, émoji, conversation, post), la date du dernier usage, et de quoi
/// la redessiner sans réseau quand on l'a (vignette, titre).
nonisolated struct RecentUsageEntry: Codable, Equatable, Sendable {
    let kind: RecentUsageKind
    let id: String
    let usedAt: Date
    let thumbnailURL: String?
    let title: String?

    init(kind: RecentUsageKind, id: String, usedAt: Date = Date(), thumbnailURL: String? = nil, title: String? = nil) {
        self.kind = kind
        self.id = id
        self.usedAt = usedAt
        self.thumbnailURL = thumbnailURL
        self.title = title
    }
}

/// **La loi du registre**, pure : le dernier usage passe en tête, une chose
/// réemployée REMONTE sans doublon, et chaque genre est borné. Le plafond est
/// par genre pour qu'une rafale de réactions n'efface pas les conversations.
nonisolated enum RecentUsageLaw {
    static let capacityPerKind = 50

    typealias Ledger = [RecentUsageKind: [RecentUsageEntry]]

    static func recording(_ entry: RecentUsageEntry, into ledger: Ledger, capacity: Int = capacityPerKind) -> Ledger {
        guard !entry.id.isEmpty else { return ledger }
        let others = (ledger[entry.kind] ?? []).filter { $0.id != entry.id }
        var next = ledger
        next[entry.kind] = Array(([entry] + others).prefix(capacity))
        return next
    }

    static func forgetting(_ kind: RecentUsageKind, id: String, in ledger: Ledger) -> Ledger {
        guard let entries = ledger[kind] else { return ledger }
        var next = ledger
        next[kind] = entries.filter { $0.id != id }
        return next
    }

    static func latest(_ kind: RecentUsageKind, limit: Int, in ledger: Ledger) -> [RecentUsageEntry] {
        Array((ledger[kind] ?? []).prefix(max(0, limit)))
    }
}
