import Foundation

// My Kernel : `kernel:state` — le coffre a été verrouillé, détruit ou son code
// changé depuis un AUTRE appareil (ou par la passerelle après des échecs).
// L'événement ne porte aucun secret ; l'app efface ses clés en mémoire et son
// cache de vignettes, puis relit `GET /me/kernel`.

public struct KernelStateEvent: Decodable, Sendable, Equatable {
    public let reason: String
    public let epoch: Int
    public let at: Date
    /// Le jeton joint par l'appareil qui a agi (#22450) ; absent ⇒ l'écho n'est à personne.
    public let origin: String?

    public init(reason: String, epoch: Int, at: Date, origin: String? = nil) {
        self.reason = reason
        self.epoch = epoch
        self.at = at
        self.origin = origin
    }
}

public extension Notification.Name {
    /// `kernel:state` — l'objet de la notification est un `KernelStateEvent`.
    static let kernelStateChanged = Notification.Name("me.meeshy.kernelStateChanged")
}

extension MessageSocketRoutes {

    static func kernel(_ m: MessageSocketManager) -> [SocketInboundRoute] {
        [
            m.route(.kernelState, KernelStateEvent.self) { _, event in
                NotificationCenter.default.post(name: .kernelStateChanged, object: event)
            },
        ]
    }
}
