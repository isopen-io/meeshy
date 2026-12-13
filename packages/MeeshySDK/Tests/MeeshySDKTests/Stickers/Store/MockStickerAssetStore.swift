import Foundation
import MeeshyCore
@testable import MeeshySDK

/// Le double de `StickerAssetStoreProviding` : une réponse par empreinte (`Result`), une réponse par défaut, et
/// le compte de chaque question. Sûr entre tâches : ses réglages et ses comptes vivent sous verrou.
final class MockStickerAssetStore: StickerAssetStoreProviding {

    private struct State {
        var dataResults: [String: Result<Data, StickerStoreError>] = [:]
        var dataDefault: Result<Data, StickerStoreError> = .failure(.unreachable)
        var stored: [String: Data] = [:]
        var dataCalls: [StickerPackVariant] = []
        var storedDataCalls: [StickerPackVariant] = []
    }

    private let state = Locked(uncheckedState: State())

    /// Ce que `data(for:)` rend pour les variantes de cette empreinte.
    func stubData(_ result: Result<Data, StickerStoreError>, for sha256: String) {
        state.mutateUnchecked { $0.dataResults[sha256] = result }
    }

    /// Ce que `data(for:)` rend pour toute autre empreinte (`unreachable` tant que rien n'est dit).
    func stubDataDefault(_ result: Result<Data, StickerStoreError>) {
        state.mutateUnchecked { $0.dataDefault = result }
    }

    /// Ce que `storedData(for:)` rend pour cette empreinte (`nil` sinon).
    func stubStored(_ data: Data?, for sha256: String) {
        state.mutateUnchecked { $0.stored[sha256] = data }
    }

    var dataCallCount: Int { state.mutateUnchecked { $0.dataCalls.count } }
    var storedDataCallCount: Int { state.mutateUnchecked { $0.storedDataCalls.count } }
    var dataCalls: [StickerPackVariant] { state.mutateUnchecked { $0.dataCalls } }

    func data(for variant: StickerPackVariant) async throws -> Data {
        let result = state.mutateUnchecked { state -> Result<Data, StickerStoreError> in
            state.dataCalls.append(variant)
            return state.dataResults[variant.sha256] ?? state.dataDefault
        }
        return try result.get()
    }

    func storedData(for variant: StickerPackVariant) -> Data? {
        state.mutateUnchecked { state -> Data? in
            state.storedDataCalls.append(variant)
            return state.stored[variant.sha256]
        }
    }
}
