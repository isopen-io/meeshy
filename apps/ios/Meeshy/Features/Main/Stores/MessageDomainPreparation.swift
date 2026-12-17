import Foundation
import MeeshySDK

/// La conversion `MessageRecord` → `MeeshyMessage` (décodage JSON des pièces jointes, des réactions et de la
/// citation) se fait HORS du fil principal à l'ouverture d'une conversation (#24171). `MessageStore.prime(_:)`
/// la sert telle quelle tant que la version de la ligne n'a pas bougé.
nonisolated enum MessageDomainPreparation {
    struct Prepared: Sendable, Equatable {
        let localId: String
        let version: Int64
        let message: MeeshyMessage

        static func == (lhs: Prepared, rhs: Prepared) -> Bool {
            lhs.localId == rhs.localId && lhs.version == rhs.version
        }
    }

    static func converting(_ records: [MessageRecord], currentUserId: String) -> [Prepared] {
        records.map { Prepared(localId: $0.localId, version: $0.changeVersion, message: $0.toMessage(currentUserId: currentUserId)) }
    }

    @concurrent
    static func prepare(_ records: [MessageRecord], currentUserId: String) async -> [Prepared] {
        converting(records, currentUserId: currentUserId)
    }
}
