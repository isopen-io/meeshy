import XCTest
import Combine
@testable import MeeshyUI
@testable import MeeshySDK

/// **Un sticker du catalogue Meeshy se retient comme les autres (#22939)**, et
/// une nature que ce binaire ne connaît pas ne vide pas la liste.
@MainActor
final class StickerUsageCatalogueTests: XCTestCase {

    private static let recentsKey = "meeshy.sticker.recents"

    private func makeDefaults() -> UserDefaults {
        UserDefaults(suiteName: "test.\(UUID().uuidString)")!
    }

    private func makeSUT(_ defaults: UserDefaults) -> StickerUsageStore {
        StickerUsageStore(defaults: defaults, accountChanges: Just(nil).eraseToAnyPublisher())
    }

    func test_noteUse_catalogueSticker_headsTheRecents_andSurvivesANewInstance() {
        let defaults = makeDefaults()
        let first = makeSUT(defaults)
        first.noteUse(.emoji("🎬"))
        first.noteUse(.catalogue(templateId: "cat.animes.calin-a"))

        let second = makeSUT(defaults)
        XCTAssertEqual(second.recents, [.catalogue(templateId: "cat.animes.calin-a"), .emoji("🎬")])
        XCTAssertEqual(second.recents.first?.id, "catalogue:cat.animes.calin-a")
    }

    func test_toggleFavorite_catalogueSticker_pinsThenUnpins() {
        let sut = makeSUT(makeDefaults())
        let entry = StickerUsageEntry.catalogue(templateId: "cat.animes.tope-b")

        sut.toggleFavorite(entry)
        XCTAssertTrue(sut.isFavorite(entry))

        sut.toggleFavorite(entry)
        XCTAssertFalse(sut.isFavorite(entry))
    }

    func test_storedList_withAKindThisBuildDoesNotKnow_keepsTheOtherEntries() throws {
        let defaults = makeDefaults()
        let stored = """
        [{"kind":"hologram","value":"x"},{"kind":"mee","value":"rose"},{"value":"sans nature"},{"kind":"catalogue","value":"cat.animes.lune-a"}]
        """
        defaults.set(try XCTUnwrap(stored.data(using: .utf8)), forKey: Self.recentsKey)

        let sut = makeSUT(defaults)

        XCTAssertEqual(sut.recents, [
            StickerUsageEntry(kind: .mee, value: "rose"),
            .catalogue(templateId: "cat.animes.lune-a"),
        ])
    }

    func test_drawnBySheet_leavesOutWhatTheSheetTabsCannotDraw() {
        let rose = StickerUsageEntry(kind: .mee, value: "rose")
        let calin = StickerUsageEntry.catalogue(templateId: "cat.animes.calin-a")
        let entries: [StickerUsageEntry] = [calin, rose, .emoji("🎬")]

        XCTAssertEqual(StickerUsageEntry.drawnBySheet(entries, hasMee: true), [rose, .emoji("🎬")])
        XCTAssertEqual(StickerUsageEntry.drawnBySheet(entries, hasMee: false), [.emoji("🎬")])
        XCTAssertEqual(StickerUsageEntry.drawnBySheet([calin], hasMee: true), [],
                       "une liste faite de stickers du catalogue rend l'état vide de l'onglet, pas un onglet blanc")
    }

    /// La vue à plat (#23116) dessine le catalogue Meeshy quand l'hôte le sert : un sticker du catalogue
    /// envoyé revient dans Récents et Favoris, à sa place dans la liste.
    func test_drawnBySheet_keepsTheCatalogue_whenTheHostServesIt() {
        let rose = StickerUsageEntry(kind: .mee, value: "rose")
        let calin = StickerUsageEntry.catalogue(templateId: "cat.animes.calin-a")

        XCTAssertEqual(StickerUsageEntry.drawnBySheet([calin, rose], hasMee: true, hasCatalogue: true), [calin, rose])
        XCTAssertEqual(StickerUsageEntry.drawnBySheet([calin, rose], hasMee: false, hasCatalogue: true), [calin])
    }

    func test_storedList_thatIsNotAList_readsAsEmpty() throws {
        let defaults = makeDefaults()
        defaults.set(try XCTUnwrap("{\"kind\":\"mee\"}".data(using: .utf8)), forKey: Self.recentsKey)

        XCTAssertEqual(makeSUT(defaults).recents, [])
    }
}
