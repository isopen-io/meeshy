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
    /// Une fusion qui n'est ni du catalogue ni d'un pack : ce binaire ne sait pas la dessiner.
    private static let ours = StickerCombination(
        key: "ours.calin", a: "cat.animes.duo-calin-a", b: "ours.calin-ours", fusion: "ours.calin-entier")

    private static func whole(_ key: String, film: StickerPackItemFilm? = nil, fileUrl: String? = nil) -> StickerPackItem {
        StickerPackItem(key: key, title: key, emoji: "🐻", kind: .cinematic, mimeType: "image/png",
                        fileUrl: fileUrl ?? "/f/\(key).png", width: 512, height: 512, film: film)
    }

    /// La fusion d'un pack de créateur (#22861), servie avec son sticker entier.
    private static func creator(_ name: String, whole: StickerPackItem?) -> StickerCombination {
        StickerCombination(
            key: "ours.\(name)", a: "pack.ours.\(name)-a", b: "pack.ours.\(name)-b",
            fusion: "pack.ours.\(name)-entier", fusionItem: whole)
    }

    private static let danse = creator("danse", whole: whole("danse-entier"))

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

    // MARK: - Les packs de créateurs (#22861, #22862)

    func test_displayable_keepsACreatorFusionServedWithItsWholeSticker() {
        let withoutWhole = Self.creator("salut", whole: nil)
        let withoutImage = Self.creator("bise", whole: Self.whole("bise-entier", fileUrl: ""))
        let table = StickerCombinationTable([Self.calin, Self.danse, withoutWhole, withoutImage])

        XCTAssertEqual(StickerCombinationCenter.displayable(table).combinations, [Self.calin, Self.danse])
    }

    func test_init_readsBothStoredTables_theCatalogueFirst() {
        let center = StickerCombinationCenter(
            store: StubStore(stored: StickerCombinationTable([Self.calin]), fresh: nil),
            creators: StubStore(stored: StickerCombinationTable([Self.danse]), fresh: nil))

        XCTAssertEqual(center.table.value.combinations, [Self.calin, Self.danse])
    }

    /// À paire égale, la combinaison du catalogue tient : un créateur ne reprend pas deux moitiés déjà réunies.
    func test_merged_theCatalogueWinsATakenPair() {
        let squatter = StickerCombination(
            key: "ours.calin", a: Self.calin.a, b: Self.calin.b, fusion: "pack.ours.calin-entier",
            fusionItem: Self.whole("calin-entier"))

        let merged = StickerCombinationCenter.merged(
            official: StickerCombinationTable([Self.calin]),
            creators: StickerCombinationTable([squatter, Self.danse]))

        XCTAssertEqual(merged.combinations, [Self.calin, Self.danse])
    }

    func test_adoptRevalidated_publishesTheCreatorTableNextToTheCatalogue() async {
        let center = StickerCombinationCenter(
            store: StubStore(stored: StickerCombinationTable([Self.calin]), fresh: nil),
            creators: StubStore(stored: .empty, fresh: StickerCombinationTable([Self.danse])))
        var published: [[StickerCombination]] = []
        let subscription = center.table.dropFirst().sink { published.append($0.combinations) }

        await center.adoptRevalidated()

        XCTAssertEqual(published, [[Self.calin, Self.danse]])
        subscription.cancel()
    }

    /// Une table relue ne fait pas oublier l'autre : le catalogue relu garde les fusions des créateurs.
    func test_adoptRevalidated_aFreshCatalogueKeepsTheCreatorTable() async {
        let center = StickerCombinationCenter(
            store: StubStore(stored: .empty, fresh: StickerCombinationTable([Self.calin, Self.tope])),
            creators: StubStore(stored: StickerCombinationTable([Self.danse]), fresh: nil))

        await center.adoptRevalidated()

        XCTAssertEqual(center.table.value.combinations, [Self.calin, Self.tope, Self.danse])
    }

    func test_fusionFilms_namesTheFilmOfEachCreatorFusionThatHasOne() throws {
        let film = try XCTUnwrap(StickerPackItemFilm(
            sha256: String(repeating: "ab", count: 32), bytes: 2048, frames: 90, loopFrom: 30,
            src: "\(String(repeating: "ab", count: 8)).lottie"))
        let filmed = Self.creator("calin", whole: Self.whole("calin-entier", film: film))
        let table = StickerCombinationTable([Self.calin, Self.danse, filmed])

        XCTAssertEqual(StickerCombinationCenter.fusionFilms(of: table), ["pack.ours.calin-entier": film])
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
