import Foundation

/// **LE TYPE DU CONTENU** (#25964) — LOI PURE à trois miroirs, contrat
/// `docs/product/imager-vue-finale.md` § 8, vecteurs
/// `packages/shared/fixtures/imager/kind.vectors.json`.
///
/// Une publication dit ce qu'elle est, si l'on veut ; un message n'a pas de type.
public enum ImagerKind: String, CaseIterable, Codable, Sendable {
    case post, reel, story, mood, comment

    /// - Parameters:
    ///   - support: le type servi de la publication (« POST », « REEL »…) — `nil` : un message.
    ///   - supportPainted: la publication se lit sur la carte.
    ///   - comment: la carte porte un commentaire.
    public static func of(support: String?, supportPainted: Bool, comment: Bool) -> ImagerKind? {
        let kind = support.map(named)
        if supportPainted, let kind { return kind }
        return comment ? .comment : kind
    }

    private static func named(_ support: String) -> ImagerKind {
        switch support.uppercased() {
        case "REEL": return .reel
        case "STORY": return .story
        case "STATUS": return .mood
        default: return .post
        }
    }
}

public enum ImagerKindBadge: String, CaseIterable, Codable, Sendable {
    case none, label, icon, full

    public static let `default`: ImagerKindBadge = .none

    /// Ce que la pastille peint — `nil` : aucune pastille.
    public func painted(_ kind: ImagerKind?) -> ImagerPaintedKind? {
        guard let kind, self != .none else { return nil }
        return ImagerPaintedKind(kind: kind, icon: self != .label, label: self != .icon)
    }
}

public struct ImagerPaintedKind: Equatable, Sendable {
    public let kind: ImagerKind
    public let icon: Bool
    public let label: Bool

    public init(kind: ImagerKind, icon: Bool, label: Bool) {
        self.kind = kind
        self.icon = icon
        self.label = label
    }
}
