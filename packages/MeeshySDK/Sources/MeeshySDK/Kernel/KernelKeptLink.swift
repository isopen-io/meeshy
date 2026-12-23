import Foundation

/// Un signet (#26059) : le lien d'une publication ou d'une communauté et sa date de garde. Rien du contenu n'est copié ;
/// il se lit en direct, sous les droits du lecteur. Miroir de `KernelKeptPostLink` et `KernelKeptCommunityLink`.
public struct KernelKeptLink: Equatable, Sendable, KernelKeptPrivate {
    public enum Target: Equatable, Sendable, KernelKeptPrivate {
        /// `type` : le genre servi (`POST`, `REEL`, `STORY`, `STATUS`…), gardé brut.
        case post(id: String, type: String)
        case community(id: String)
    }

    public let target: Target
    /// ISO 8601 UTC, à la milliseconde.
    public let keptAt: String

    public init(_ target: Target, keptAt: String) {
        self.target = target
        self.keptAt = keptAt
    }
}

extension KernelKeptLink {
    static let kindPost = "post"
    static let kindCommunity = "community"

    var kind: String {
        switch target {
        case .post: return Self.kindPost
        case .community: return Self.kindCommunity
        }
    }

    /// `nil` : ce genre n'est pas un signet.
    init?(reading body: KernelKeptFields, kind: String) throws {
        guard [Self.kindPost, Self.kindCommunity].contains(kind) else { return nil }
        let ref = try body.child("ref")
        func identifier(_ key: String) throws -> String {
            let value = try ref.string(key)
            guard !value.isEmpty else { throw KernelKeptFields.Mismatch() }
            return value
        }
        target = kind == Self.kindPost ? .post(id: try identifier("postId"), type: try identifier("type")) : .community(id: try identifier("communityId"))
        keptAt = try body.instant("keptAt")
    }
}

extension KernelKeptLink: Encodable {
    private struct Ref: Encodable {
        var postId: String?
        var type: String?
        var communityId: String?
    }

    private enum CodingKeys: CodingKey { case keptAt, ref }

    public func encode(to encoder: any Encoder) throws {
        var body = encoder.container(keyedBy: CodingKeys.self)
        try body.encode(keptAt, forKey: .keptAt)
        switch target {
        case .post(let id, let type): try body.encode(Ref(postId: id, type: type), forKey: .ref)
        case .community(let id): try body.encode(Ref(communityId: id), forKey: .ref)
        }
    }
}

/// Ce que dit la carte d'un signet. Une panne ne se lit jamais comme une suppression ni comme une absence, et aucune
/// réponse ne retire un signet.
public enum KernelKeptCard: String, Equatable, Sendable {
    /// Le contenu servi se montre.
    case shown
    /// Échue, mais le lecteur y est nommé : ni contenu ni média sur la carte ; « Ouvrir » mène à l'écran habituel, qui
    /// compte la vue.
    case opensElsewhere
    case deleted
    case unavailable
    /// « Impossible de charger », avec « Réessayer ».
    case unreachable
    case signedOut

    /// La publication est servie. À relire à chaque affichage : l'échéance passe pendant que la carte est à l'écran.
    public static func served(expiresAt: Date?, isMine: Bool, referenceAccess: ReferenceAccess?, now: Date) -> KernelKeptCard {
        guard let expiresAt, expiresAt <= now, !isMine else { return .shown }
        return referenceAccess == .granted ? .opensElsewhere : .unavailable
    }

    /// La lecture a échoué. `status` : `nil` sans réponse du serveur.
    public static func refused(status: Int?, code: String?) -> KernelKeptCard {
        switch status {
        case 401: return .signedOut
        case 404: return code == "POST_DELETED" ? .deleted : .unavailable
        case 403: return .unavailable
        default: return .unreachable
        }
    }
}
