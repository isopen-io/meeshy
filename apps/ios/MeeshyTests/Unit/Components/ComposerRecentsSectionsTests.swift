import XCTest
import SwiftUI
@testable import Meeshy

/// Écran P1 de `panneau-d-ajout-vue-finale.md` (#22446) : Récents liste ce qui
/// se partage, en sections rangées selon l'usage, la tuile « Tout » de chaque
/// section ouvrant l'onglet qui porte le type entier.
final class ComposerRecentsSectionsTests: XCTestCase {

    private func defaults() -> UserDefaults {
        let name = "ComposerRecentsSectionsTests.\(UUID().uuidString)"
        let suite = UserDefaults(suiteName: name)!
        suite.removePersistentDomain(forName: name)
        return suite
    }

    func test_ordered_withoutUsage_keepsThePlancheOrder() {
        XCTAssertEqual(ComposerRecentsSector.ordered([.stickers, .contacts, .images], usage: [:]),
                       [.images, .contacts, .stickers])
    }

    func test_ordered_mostUsedSectorComesFirst() {
        XCTAssertEqual(ComposerRecentsSector.ordered([.images, .contacts, .stickers], usage: [.stickers: 5, .contacts: 2]),
                       [.stickers, .contacts, .images])
    }

    func test_ordered_tieKeepsThePlancheOrder() {
        XCTAssertEqual(ComposerRecentsSector.ordered([.stickers, .images], usage: [.stickers: 3, .images: 3]),
                       [.images, .stickers])
    }

    func test_typeTab_eachSectorOpensTheTabThatHoldsItsWholeType() {
        XCTAssertEqual(ComposerRecentsSector.images.typeTab, .gallery)
        XCTAssertEqual(ComposerRecentsSector.stickers.typeTab, .stickers)
        XCTAssertEqual(ComposerRecentsSector.contacts.typeTab, .contact)
    }

    func test_usage_record_countsEachSectorAndPersists() {
        let store = defaults()
        ComposerRecentsUsage(defaults: store).record(.stickers)
        ComposerRecentsUsage(defaults: store).record(.stickers)
        ComposerRecentsUsage(defaults: store).record(.images)
        XCTAssertEqual(ComposerRecentsUsage(defaults: store).counts, [.stickers: 2, .images: 1])
    }

    func test_recentContacts_record_keepsTheLatestFirstWithoutDuplicateAndCapped() {
        let store = defaults()
        let usage = ComposerRecentsUsage(defaults: store)
        (0..<ComposerRecentsUsage.contactCap + 3).forEach { usage.record(contact: ComposerContactRow(id: "c\($0)", name: "N\($0)", detail: nil)) }
        usage.record(contact: ComposerContactRow(id: "c5", name: "N5", detail: nil))
        let ids = ComposerRecentsUsage(defaults: store).contacts.map(\.id)
        XCTAssertEqual(ids.first, "c5")
        XCTAssertEqual(ids.count, ComposerRecentsUsage.contactCap)
        XCTAssertEqual(Set(ids).count, ids.count)
        XCTAssertEqual(ComposerRecentsUsage(defaults: store).counts[.contacts], ComposerRecentsUsage.contactCap + 4)
    }

    /// Récents en sections : ses puces sont « Tout » puis les secteurs servis,
    /// et la grille des médias, avec ses quatre puces, passe sur la Galerie.
    @MainActor
    func test_filters_withSectors_recentsGetSectorChipsAndGalleryTheMediaChips() {
        var chosen: ComposerRecentsSector??
        var wiring = ComposerAddPanelWiring.scene(pose: { _ in }, open: { _ in }, recent: { _ in })
        wiring.onMediaFilter = { _ in }
        wiring.recents = ComposerRecentsWiring(sectors: [.images, .stickers], focus: .stickers) { chosen = $0 }
        let filters = ComposerAddPanelView<EmptyView, EmptyView>.filters(tabs: [.recents, .gallery], wiring: wiring, stickers: nil)
        XCTAssertEqual(filters[.recents]?.chips.map(\.id), ["all", "images", "stickers"])
        XCTAssertEqual(filters[.recents]?.selection, ["stickers"])
        XCTAssertEqual(filters[.gallery]?.chips.map(\.id), ["all", "favorites", "videos", "images"])
        filters[.recents]?.onChange(["all"], "all")
        XCTAssertEqual(chosen, .some(nil))
        filters[.recents]?.onChange(["images"], "images")
        XCTAssertEqual(chosen, .some(.images))
    }

    /// Sans sections (la feuille d'une scène), Récents reste la grille des médias.
    @MainActor
    func test_filters_withoutSectors_recentsKeepTheMediaChips() {
        var wiring = ComposerAddPanelWiring.scene(pose: { _ in }, open: { _ in }, recent: { _ in })
        wiring.onMediaFilter = { _ in }
        let filters = ComposerAddPanelView<EmptyView, EmptyView>.filters(tabs: [.recents, .gallery], wiring: wiring, stickers: nil)
        XCTAssertEqual(filters[.recents]?.chips.map(\.id), ["all", "favorites", "videos", "images"])
        XCTAssertNil(filters[.gallery])
    }

    /// La Galerie montre la grille en ligne seulement quand Récents est en sections.
    @MainActor
    func test_galleryIsGrid_onlyWhenRecentsAreSectionedAndTheGridIsWired() {
        var wiring = ComposerAddPanelWiring.scene(pose: { _ in }, open: { _ in }, recent: { _ in })
        XCTAssertFalse(wiring.galleryIsGrid)
        wiring.recents = ComposerRecentsWiring(sectors: [.images], focus: nil) { _ in }
        XCTAssertTrue(wiring.galleryIsGrid)
        wiring.recents = ComposerRecentsWiring(sectors: [.stickers], focus: nil) { _ in }
        XCTAssertFalse(wiring.galleryIsGrid)
    }
}
