import XCTest
import Photos
@testable import Meeshy

/// Hang MetricKit F1000D16 (#22104) : 11 échantillons sur 18 sous
/// `RecentMediaStrip.body` → `model.load()` → `PHAsset.fetchAssets` sur le fil
/// principal. Appuyer sur (+) gelait l'app le temps de lire la tête de la
/// photothèque, et le panneau recréait son modèle à chaque ouverture.
@MainActor
final class RecentMediaStripFetchOffMainTests: XCTestCase {

    private final class SlowHeadFetcher: RecentMediaHeadFetching, @unchecked Sendable {
        private let lock = NSLock()
        private var calls = 0
        private var onMain = false
        let delay: TimeInterval
        let head: [PHAsset]

        init(delay: TimeInterval, head: [PHAsset]) {
            self.delay = delay
            self.head = head
        }

        var observesLibraryChanges: Bool { false }

        var callCount: Int { lock.withLock { calls } }
        var ranOnMainThread: Bool { lock.withLock { onMain } }

        func fetchHead(limit: Int) -> [PHAsset] {
            let isMain = Thread.isMainThread
            lock.withLock {
                calls += 1
                onMain = onMain || isMain
            }
            Thread.sleep(forTimeInterval: delay)
            return head
        }
    }

    private func makeModel(fetcher: SlowHeadFetcher) -> RecentMediaStripModel {
        RecentMediaStripModel(fetcher: fetcher, authorizationStatus: { .authorized })
    }

    private func waitUntil(_ condition: @escaping @MainActor () -> Bool, timeout: TimeInterval = 3) async {
        let deadline = Date().addingTimeInterval(timeout)
        while !condition() && Date() < deadline {
            try? await Task.sleep(nanoseconds: 10_000_000)
        }
    }

    func test_load_withSlowFetcher_returnsImmediatelyAndFetchesOffTheMainThread() async {
        let fetcher = SlowHeadFetcher(delay: 0.2, head: [PHAsset(), PHAsset()])
        let model = makeModel(fetcher: fetcher)

        let start = CFAbsoluteTimeGetCurrent()
        model.load()
        let elapsed = CFAbsoluteTimeGetCurrent() - start

        XCTAssertLessThan(elapsed, 0.02, "load() doit rendre la main tout de suite : le fetch PhotoKit gelait (+)")
        await waitUntil { model.assets.count == 2 }
        XCTAssertEqual(model.assets.count, 2)
        XCTAssertEqual(fetcher.callCount, 1)
        XCTAssertFalse(fetcher.ranOnMainThread, "La tête de la photothèque se lit hors du fil principal")
    }

    func test_secondMount_servesCachedHeadImmediately_withASingleRevalidation() async {
        let fetcher = SlowHeadFetcher(delay: 0.05, head: [PHAsset(), PHAsset(), PHAsset()])
        let model = makeModel(fetcher: fetcher)

        model.load()
        await waitUntil { model.assets.count == 3 }
        XCTAssertEqual(fetcher.callCount, 1)

        model.load()
        XCTAssertEqual(model.assets.count, 3, "Le deuxième montage sert le dernier état sans attendre")

        await waitUntil { fetcher.callCount >= 2 }
        try? await Task.sleep(nanoseconds: 200_000_000)
        XCTAssertEqual(fetcher.callCount, 2, "Un montage = une seule revalidation")
        XCTAssertEqual(model.assets.count, 3)
    }

    func test_libraryChangesDuringAFetch_coalesceIntoOneTrailingRefetch() async {
        let fetcher = SlowHeadFetcher(delay: 0.1, head: [PHAsset()])
        let model = makeModel(fetcher: fetcher)

        model.load()
        model.libraryDidChange()
        model.libraryDidChange()
        model.libraryDidChange()

        await waitUntil { fetcher.callCount >= 2 }
        try? await Task.sleep(nanoseconds: 300_000_000)
        XCTAssertEqual(fetcher.callCount, 2, "Les changements pendant un fetch se fondent en UNE relecture")
        XCTAssertFalse(fetcher.ranOnMainThread)
    }

    func test_load_withoutAuthorization_neverFetches() async {
        let fetcher = SlowHeadFetcher(delay: 0, head: [PHAsset()])
        let model = RecentMediaStripModel(fetcher: fetcher, authorizationStatus: { .notDetermined })

        model.load()
        try? await Task.sleep(nanoseconds: 50_000_000)

        XCTAssertEqual(fetcher.callCount, 0)
        XCTAssertTrue(model.assets.isEmpty)
    }
}
