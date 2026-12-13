import Foundation
import XCTest
@testable import MeeshySDK

/// Le double du magasin rend ce qu'on lui dit, et compte ce qu'on lui demande : les hôtes qui orchestrent la
/// cascade (cache, téléchargement, repli) se témoignent avec lui.
final class MockStickerAssetStoreTests: XCTestCase {

    func test_mock_servesItsStubs_andCountsEveryQuestion() async throws {
        let mock = MockStickerAssetStore()
        let kept = StickerStoreStub.asset("kept")
        let other = StickerStoreStub.asset("other")
        mock.stubData(.success(kept.data), for: kept.variant.sha256)
        mock.stubStored(kept.data, for: kept.variant.sha256)
        let store: any StickerAssetStoreProviding = mock

        let served = try await store.data(for: kept.variant)
        await assertStickerStoreError(.unreachable) { try await store.data(for: other.variant) }
        mock.stubDataDefault(.failure(.refused(status: 404)))
        await assertStickerStoreError(.refused(status: 404)) { try await store.data(for: other.variant) }

        XCTAssertEqual(served, kept.data)
        XCTAssertEqual(store.storedData(for: kept.variant), kept.data)
        XCTAssertNil(store.storedData(for: other.variant))
        XCTAssertEqual(mock.dataCallCount, 3)
        XCTAssertEqual(mock.storedDataCallCount, 2)
        XCTAssertEqual(mock.dataCalls, [kept.variant, other.variant, other.variant])
    }
}
