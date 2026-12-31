import Foundation

/// Les derniers messages que la socket a livrés ET que la passerelle a marqués « remis » en les livrant (#26650).
/// Leur push arrive ensuite : son accusé ne dirait rien de plus. Un message absent d'ici garde le sien.
public final class SocketDeliveredMessages: Sendable {
    public static let shared = SocketDeliveredMessages()

    static let capacity = 200

    private let ids = Locked<[String]>([])

    public init() {}

    func note(_ messageId: String) {
        ids.mutate { ids in
            guard !ids.contains(messageId) else { return }
            ids = Array((ids + [messageId]).suffix(Self.capacity))
        }
    }

    /// Le compte change : ce qui a été remis à l'un ne l'a pas été à l'autre.
    func reset() { ids.mutate { $0 = [] } }

    func contains(_ messageId: String?) -> Bool {
        guard let messageId else { return false }
        return ids.read { $0.contains(messageId) }
    }
}
