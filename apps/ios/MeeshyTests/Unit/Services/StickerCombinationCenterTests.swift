// apps/ios/MeeshyTests/Unit/Services/StickerCombinationCenterTests.swift

import XCTest
import Combine
@testable import Meeshy
@testable import MeeshySDK

/// **#22858 — la table des combinaisons se lit sans attendre, et ne joue que ce que ce binaire sait montrer.**
@MainActor
final class StickerCombinationCenterTests: XCTestCase {

    private static let calin = StickerCombination(
        key: "calin", a: "cat.animes.duo-calin-a", b: "cat.animes.duo-calin-b", fusion: "cat.animes.duo-calin")
    private static let tope = StickerCombination(
        key: "tope", a: "cat.animes.duo-tope-a", b: "cat.animes.duo-tope-b", fusion: "cat.animes.duo-tope")
    /// La fusion d'un créateur : ce binaire n'a pas encore de film à lui jouer.
    private static let ours = StickerCombination(
        key: "ours.calin", a: "cat.animes.duo-calin-a", b: "ours.calin-ours", fusion: "ours.calin-entier")

    private actor StubStore: StickerCombinationStoreProviding {
        private let stored: StickerCombinationTable
        private var fresh: StickerCombinationTable?
        private(set) var revalidations = 0

        init(stored: StickerCombinationTable, fresh: StickerCombinationTable?) {
            self.stored = stored
            self.fresh = fresh
        }

        nonisolated func storedTable() -> StickerCombinationTable { stored }

        func revalidated() async -> StickerCombinationTable? {
            revalidations += 1
            return fresh
        }
    }

    // MARK: - La copie d'abord

    func test_init_readsTheStoredTableAtOnce() {
        let center = StickerCombinationCenter(
            store: StubStore(stored: StickerCombinationTable([Self.calin]), fresh: nil))

        XCTAssertEqual(center.table.value.combinations, [Self.calin])
    }

    // MARK: - Ce que ce binaire sait montrer

    func test_displayable_keepsOnlyTheFusionsOfTheCatalogue() {
        let table = StickerCombinationTable([Self.calin, Self.ours, Self.tope])

        XCTAssertEqual(StickerCombinationCenter.displayable(table).combinations, [Self.calin, Self.tope])
    }

    func test_init_setsAsideWhatItCannotShow() {
        let center = StickerCombinationCenter(
            store: StubStore(stored: StickerCombinationTable([Self.ours, Self.calin]), fresh: nil))

        XCTAssertEqual(center.table.value.combinations, [Self.calin])
    }

    // MARK: - La table relue

    func test_adoptRevalidated_publishesAFreshTable() async {
        let center = StickerCombinationCenter(
            store: StubStore(stored: .empty, fresh: StickerCombinationTable([Self.calin, Self.tope])))
        var published: [[StickerCombination]] = []
        let subscription = center.table.dropFirst().sink { published.append($0.combinations) }

        await center.adoptRevalidated()

        XCTAssertEqual(published, [[Self.calin, Self.tope]])
        XCTAssertEqual(center.table.value.combinations, [Self.calin, Self.tope])
        subscription.cancel()
    }

    func test_adoptRevalidated_staysQuietWhenNothingChanges() async {
        let stored = StickerCombinationTable([Self.calin])
        let center = StickerCombinationCenter(store: StubStore(stored: stored, fresh: stored))
        var publications = 0
        let subscription = center.table.dropFirst().sink { _ in publications += 1 }

        await center.adoptRevalidated()

        XCTAssertEqual(publications, 0)
        subscription.cancel()
    }

    func test_adoptRevalidated_keepsTheTableWhenNothingAnswers() async {
        let center = StickerCombinationCenter(
            store: StubStore(stored: StickerCombinationTable([Self.calin]), fresh: nil))

        await center.adoptRevalidated()

        XCTAssertEqual(center.table.value.combinations, [Self.calin])
    }

    /// Une table relue qui n'ajoute qu'une fusion que ce binaire ne sait pas montrer ne change rien à l'écran.
    func test_adoptRevalidated_ignoresAChangeItCannotShow() async {
        let center = StickerCombinationCenter(store: StubStore(
            stored: StickerCombinationTable([Self.calin]),
            fresh: StickerCombinationTable([Self.calin, Self.ours])
        ))
        var publications = 0
        let subscription = center.table.dropFirst().sink { _ in publications += 1 }

        await center.adoptRevalidated()

        XCTAssertEqual(publications, 0)
        subscription.cancel()
    }
}
