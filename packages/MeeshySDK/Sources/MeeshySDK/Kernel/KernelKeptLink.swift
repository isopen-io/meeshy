import Foundation
import MeeshyCore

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

/// Ce que dit la carte d'un signet. Une panne ne se lit jamais comme une suppression, et aucune réponse ne retire un
/// signet. « Indisponible » n'est pas une preuve d'absence : une passerelle d'avant #26161 répond de même quand elle n'a pas
/// reconnu la session du lecteur ; la carte offre donc toujours « Réessayer ».
public enum KernelKeptCard: String, Equatable, Sendable, CaseIterable {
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

    public var offersRetry: Bool { self == .unavailable || self == .unreachable }

    /// La publication est servie. À relire à chaque affichage : l'échéance passe pendant que la carte est à l'écran.
    /// `expiresAt` : le texte servi ; illisible, c'est une panne, jamais une publication sans échéance.
    public static func served(expiresAt: String?, isMine: Bool, referenceAccess: ReferenceAccess?, now: Date) -> KernelKeptCard {
        guard let expiresAt, !isMine else { return .shown }
        guard let expiry = WireDate.date(from: expiresAt) else { return .unreachable }
        return served(expiry: expiry, isMine: isMine, referenceAccess: referenceAccess, now: now)
    }

    /// `expiry` : une échéance déjà lue, `nil` seulement quand la passerelle n'en a pas servi.
    static func served(expiry expiresAt: Date?, isMine: Bool, referenceAccess: ReferenceAccess?, now: Date) -> KernelKeptCard {
        guard let expiresAt, expiresAt <= now, !isMine else { return .shown }
        return referenceAccess == .granted ? .opensElsewhere : .unavailable
    }

    /// La lecture a échoué. `status` : `nil` sans réponse du serveur. `reason` : la passerelle dit quand elle n'a pas
    /// reconnu la session (#26161) ; une plus ancienne se tait, et « Réessayer » reste offert.
    public static func refused(status: Int?, code: String?, reason: String?) -> KernelKeptCard {
        switch status {
        case 401: return .signedOut
        case 404 where reason == "SESSION_NOT_RECOGNIZED": return .signedOut
        case 404: return code == "POST_DELETED" ? .deleted : .unavailable
        case 403: return .unavailable
        default: return .unreachable
        }
    }
}
