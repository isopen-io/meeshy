import XCTest
import Photos
import Combine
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
        private var heads: [[PHAsset]]

        /// Chaque lecture rend la tête suivante ; la dernière se répète.
        init(delay: TimeInterval, heads: [[PHAsset]]) {
            self.delay = delay
            self.heads = heads
        }

        convenience init(delay: TimeInterval, head: [PHAsset]) {
            self.init(delay: delay, heads: [head])
        }

        var observesLibraryChanges: Bool { false }

        var callCount: Int { lock.withLock { calls } }
        var ranOnMainThread: Bool { lock.withLock { onMain } }

        func fetchHead(limit: Int) -> [PHAsset] {
            let isMain = Thread.isMainThread
            let head: [PHAsset] = lock.withLock {
                calls += 1
                onMain = onMain || isMain
                return heads.count > 1 ? heads.removeFirst() : heads[0]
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

        XCTAssertLessThan(elapsed, 0.1, "load() doit rendre la main tout de suite : le fetch PhotoKit gelait (+)")
        await waitUntil { model.assets.count == 2 }
        XCTAssertEqual(model.assets.count, 2)
        XCTAssertEqual(fetcher.callCount, 1)
        XCTAssertFalse(fetcher.ranOnMainThread, "La tête de la photothèque se lit hors du fil principal")
    }

    /// Une photothèque de `total` médias : chaque lecture rend la tête demandée.
    private final class LibraryFetcher: RecentMediaHeadFetching, @unchecked Sendable {
        private let lock = NSLock()
        private var requested: [Int] = []
        let total: Int

        init(total: Int) { self.total = total }

        var observesLibraryChanges: Bool { false }
        var limits: [Int] { lock.withLock { requested } }

        func fetchHead(limit: Int) -> [PHAsset] {
            lock.withLock { requested.append(limit) }
            return (0..<min(limit, total)).map { _ in PHAsset() }
        }
    }

    /// **La grille se remplit à mesure qu'on la descend** (#22694) : à la
    /// grande hauteur, la dernière tuile paraît vite ; la tête s'étend alors
    /// d'une page, tant que la photothèque en a encore, et garde ce qu'elle a
    /// lu quand le panneau se rouvre.
    func test_extendIfNeeded_growsTheHeadPageByPage_untilTheLibraryIsExhausted() async {
        let fetcher = LibraryFetcher(total: 100)
        let model = RecentMediaStripModel(fetcher: fetcher, authorizationStatus: { .authorized })

        model.load()
        await waitUntil { model.assets.count == 40 }
        model.extendIfNeeded()
        await waitUntil { model.assets.count == 80 }
        model.extendIfNeeded()
        await waitUntil { model.assets.count == 100 }
        model.extendIfNeeded()
        try? await Task.sleep(nanoseconds: 100_000_000)
        XCTAssertEqual(fetcher.limits, [40, 80, 120], "la photothèque est épuisée : plus de lecture")

        model.suspend()
        model.load()
        XCTAssertEqual(model.assets.count, 100, "rouvert, le panneau sert ce qu'il avait lu")
        await waitUntil { fetcher.limits.count == 4 }
        XCTAssertEqual(fetcher.limits.last, 120, "et le revalide à la même profondeur")
    }

    func test_paging_nextLimit_stopsAtTheCeiling_andWhenTheHeadIsShort() {
        XCTAssertEqual(RecentMediaPaging.nextLimit(current: 40, loaded: 40), 80)
        XCTAssertNil(RecentMediaPaging.nextLimit(current: 40, loaded: 7), "7 médias : rien de plus à lire")
        XCTAssertNil(RecentMediaPaging.nextLimit(current: RecentMediaPaging.ceiling, loaded: RecentMediaPaging.ceiling))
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

    // MARK: - Re-rendu et cycle de vie (revue #22104)

    private func publications(of model: RecentMediaStripModel) -> (AnyCancellable, () -> Int) {
        var count = 0
        let token = model.objectWillChange.sink { _ in count += 1 }
        return (token, { count })
    }

    func test_revalidation_withUnchangedHead_publishesNothing() async {
        let fetcher = SlowHeadFetcher(delay: 0.02, head: [PHAsset(), PHAsset(), PHAsset()])
        let model = makeModel(fetcher: fetcher)
        model.load()
        await waitUntil { model.assets.count == 3 }

        let (token, count) = publications(of: model)
        model.load()
        await waitUntil { fetcher.callCount >= 2 }
        try? await Task.sleep(nanoseconds: 150_000_000)

        XCTAssertEqual(fetcher.callCount, 2)
        XCTAssertEqual(count(), 0, "Rouvrir (+) sur une tête inchangée ne doit rien publier : ni statut égal, ni même tête")
        token.cancel()
    }

    func test_revalidation_withChangedHead_publishesTheNewHead() async {
        let fetcher = SlowHeadFetcher(delay: 0.02, heads: [[PHAsset(), PHAsset()], [PHAsset()]])
        let model = makeModel(fetcher: fetcher)
        model.load()
        await waitUntil { model.assets.count == 2 }

        model.load()
        await waitUntil { model.assets.count == 1 }

        XCTAssertEqual(model.assets.count, 1)
    }

    func test_suspend_stopsReactingToLibraryChanges() async {
        let fetcher = SlowHeadFetcher(delay: 0.02, head: [PHAsset()])
        let model = makeModel(fetcher: fetcher)
        model.load()
        await waitUntil { model.assets.count == 1 }

        model.suspend()
        model.libraryDidChange()
        model.libraryDidChange()
        try? await Task.sleep(nanoseconds: 150_000_000)

        XCTAssertEqual(fetcher.callCount, 1, "Panneau fermé : un changement de photothèque ne relit rien")
        XCTAssertEqual(model.assets.count, 1, "La tête reste servie pour la réouverture")
    }

    func test_suspend_duringAFetch_dropsTheTrailingRefetch() async {
        let fetcher = SlowHeadFetcher(delay: 0.1, head: [PHAsset()])
        let model = makeModel(fetcher: fetcher)
        model.load()
        model.libraryDidChange()
        model.suspend()

        try? await Task.sleep(nanoseconds: 350_000_000)

        XCTAssertEqual(fetcher.callCount, 1, "La relecture armée avant la fermeture ne se joue pas")
    }

    func test_reopenAfterSuspend_revalidatesAgain() async {
        let fetcher = SlowHeadFetcher(delay: 0.02, head: [PHAsset()])
        let model = makeModel(fetcher: fetcher)
        model.load()
        await waitUntil { model.assets.count == 1 }
        model.suspend()

        model.load()
        model.libraryDidChange()
        await waitUntil { fetcher.callCount >= 3 }

        XCTAssertEqual(fetcher.callCount, 3, "Réouverture : load() revalide et l'observation reprend")
    }

    /// La barre tient la boîte, jamais le modèle : la boîte ne publie rien
    /// quand la tête change, donc la barre ne se réévalue pas.
    func test_holder_neverPublishes_whenTheModelDoes() async {
        let fetcher = SlowHeadFetcher(delay: 0.02, head: [PHAsset(), PHAsset()])
        let holder = RecentMediaStripModelHolder { RecentMediaStripModel(fetcher: fetcher, authorizationStatus: { .authorized }) }
        var holderPublications = 0
        let token = holder.objectWillChange.sink { _ in holderPublications += 1 }

        holder.model.load()
        await waitUntil { holder.model.assets.count == 2 }

        XCTAssertEqual(holder.model.assets.count, 2, "Le modèle a bien publié sa tête")
        XCTAssertEqual(holderPublications, 0)
        XCTAssertTrue(holder.model === holder.model, "La boîte rend toujours le même modèle")
        token.cancel()
    }

    // MARK: - Gardes de source : qui tient le modèle

    private func source(_ relativePath: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        return try String(contentsOf: root.appendingPathComponent(relativePath), encoding: .utf8)
    }

    func test_strip_neverCreatesItsOwnModel() throws {
        let src = try source("Meeshy/Features/Main/Components/RecentMediaStrip.swift")
        let start = try XCTUnwrap(src.range(of: "struct RecentMediaStrip: View"), "Déclaration du strip introuvable")
        let strip = String(src[start.lowerBound...])
        XCTAssertFalse(strip.contains("RecentMediaStripModel("), "Le strip recevrait un modèle neuf à chaque ouverture de (+)")
        XCTAssertFalse(strip.contains("@StateObject"), "Le modèle est tenu au-dessus du panneau, jamais par le strip")
    }

    func test_composerBar_neverObservesTheModel() throws {
        for file in ["UniversalComposerBar.swift", "UniversalComposerBar+Attachments.swift"] {
            let src = try source("Meeshy/Features/Main/Components/\(file)")
            let observing = src.range(
                of: #"@(StateObject|ObservedObject|EnvironmentObject)[^\n]*RecentMediaStripModel\b(?!Holder)"#,
                options: .regularExpression
            )
            XCTAssertNil(observing, "\(file) : la barre entière se réévaluerait à chaque publication de la tête")
        }
    }
}
