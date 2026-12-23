import Foundation

/// Le Bring qu'un message envoyé porte (#26050) : sa bulle de départ, écrite par celui qui a sonné, ou une réponse,
/// écrite par celui qui a reçu. Un message porte l'un ou l'autre ; le serveur vérifie, puis pose lui-même `BringMark`.
public enum BringLink: Sendable, Equatable, Hashable {
    case sent(String)
    case reply(to: String)

    public init?(sent: String?, replyTo: String?) {
        if let replyTo { self = .reply(to: replyTo) } else if let sent { self = .sent(sent) } else { return nil }
    }

    public var bringId: String {
        switch self {
        case .sent(let id), .reply(let id): id
        }
    }

    public var sent: String? {
        guard case .sent(let id) = self else { return nil }
        return id
    }

    public var replyTo: String? {
        guard case .reply(let id) = self else { return nil }
        return id
    }

    var wireKey: String {
        switch self {
        case .sent: "bringSent"
        case .reply: "bringReplyTo"
        }
    }
}
