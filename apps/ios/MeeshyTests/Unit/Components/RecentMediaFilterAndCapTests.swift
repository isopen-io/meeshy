import XCTest
import Photos
@testable import Meeshy

/// **La grille des médias suit la graine** (#22700) : son plafond
/// (`ComposerAddPanelSeed.selection`) et son filtre (`initialFilters`,
/// puces « Récents · Favoris · Vidéos · Images » des écrans P2 et C1).
final class RecentMediaFilterAndCapTests: XCTestCase {

    // MARK: - Le plafond

    func test_selection_capTwo_refusesTheThird() {
        var selection = RecentMediaSelection(cap: 2)
        selection.activate()
        XCTAssertTrue(selection.toggle("a"))
        XCTAssertTrue(selection.toggle("b"))
        XCTAssertFalse(selection.toggle("c"), "le plafond de l'hôte est atteint")
        XCTAssertEqual(selection.ids, ["a", "b"])
    }

    func test_selection_capCountsWhatTheZoneHolds() {
        var selection = RecentMediaSelection(cap: 2)
        selection.committed = ["z"]
        selection.activate()
        XCTAssertTrue(selection.toggle("a"))
        XCTAssertFalse(selection.toggle("b"), "la zone tient déjà une pièce")
    }

    func test_selection_fullCap_stillUnpicks() {
        var selection = RecentMediaSelection(cap: 1)
        selection.begin(with: "a")
        XCTAssertTrue(selection.toggle("a"), "un panneau plein se vide toujours")
        XCTAssertTrue(selection.isEmpty)
    }

    func test_selection_noCap_takesAll() {
        var selection = RecentMediaSelection()
        selection.activate()
        (0..<15).forEach { selection.toggle("\($0)") }
        XCTAssertEqual(selection.count, 15)
    }

    // MARK: - Le filtre

    func test_filter_unknownOrMissingSeedValue_isTheWholeGrid() {
        XCTAssertEqual(RecentMediaFilter.initial(nil), .all)
        XCTAssertEqual(RecentMediaFilter.initial("albums"), .all)
        XCTAssertEqual(RecentMediaFilter.initial("videos"), .videos)
    }

    func test_filter_admits_followsTheChip() {
        XCTAssertTrue(RecentMediaFilter.all.admits(mediaType: .image, isFavorite: false))
        XCTAssertFalse(RecentMediaFilter.all.admits(mediaType: .audio, isFavorite: true))
        XCTAssertTrue(RecentMediaFilter.videos.admits(mediaType: .video, isFavorite: false))
        XCTAssertFalse(RecentMediaFilter.videos.admits(mediaType: .image, isFavorite: true))
        XCTAssertTrue(RecentMediaFilter.images.admits(mediaType: .image, isFavorite: false))
        XCTAssertTrue(RecentMediaFilter.favorites.admits(mediaType: .video, isFavorite: true))
        XCTAssertFalse(RecentMediaFilter.favorites.admits(mediaType: .image, isFavorite: false))
    }

    func test_filter_predicate_readsTheSameRule() {
        XCTAssertTrue(RecentMediaFilter.favorites.predicate.predicateFormat.contains("favorite"))
        XCTAssertFalse(RecentMediaFilter.videos.predicate.predicateFormat.contains("OR"))
    }
}
