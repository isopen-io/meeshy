import Foundation
import MeeshySDK
@testable import Meeshy

/// `GET /relations/states` en mémoire : la réponse posée, et les états demandés à chaque appel.
final class MockRelationStatesService: RelationStatesProviding, @unchecked Sendable {
    private let lock = NSLock()
    private var recorded: [[RelationStateKind]] = []

    var result: Result<RelationStatesSnapshot, Error> = .failure(MeeshyError.server(statusCode: 404, message: "non posée"))

    var calls: [[RelationStateKind]] { lock.withLock { recorded } }

    /// Le `data` de la route, décodé comme l'app le décode.
    static func snapshot(_ json: String) throws -> RelationStatesSnapshot {
        try JSONDecoder().decode(RelationStatesSnapshot.self, from: Data(json.utf8))
    }

    func states(_ kinds: [RelationStateKind]) async throws -> RelationStatesSnapshot {
        lock.withLock { recorded.append(kinds) }
        return try result.get()
    }
}
