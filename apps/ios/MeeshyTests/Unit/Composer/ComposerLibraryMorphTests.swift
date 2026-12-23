import XCTest
import SwiftUI
import PhotosUI
@testable import Meeshy

/// **Le panneau devient la photothèque d'Apple au-delà des trois quarts de l'écran, et en revient** (#26142).
@MainActor
final class ComposerLibraryMorphTests: XCTestCase {
    private typealias Law = ComposerLibraryMorphLaw

    /// iPhone 17 Pro : fenêtre 874, en-tête de la conversation à 128, barre de 60.
    private let detents = ComposerPanelDetents.forComposer(
        lastKeyboardHeight: 336, contentFloor: 324, windowHeight: 874, safeAreaTop: 62, safeAreaBottom: 34,
        measuredChrome: 60, offersGallery: true, hostZone: 742)

    private var threshold: CGFloat { 874 * 0.75 }

    /// La hauteur du panneau dont la zone — barre comprise — vaut `zone`.
    private func height(zone: CGFloat) -> CGFloat { zone - 60 }

    private func progress(zone: CGFloat, resting: CGFloat, isDragging: Bool = true, shown: Bool = false) -> CGFloat {
        Law.progress(height: height(zone: zone), resting: resting, isDragging: isDragging, isShown: shown, in: detents)
    }

    // MARK: - La transformation se voit, sous le doigt

    func test_progress_nothingChanges_upToThreeQuartersOfTheScreen() {
        XCTAssertEqual(progress(zone: 500, resting: 437), 0)
        XCTAssertEqual(progress(zone: threshold, resting: 437), 0)
    }

    func test_progress_pastThreeQuarters_followsTheFinger() {
        XCTAssertEqual(progress(zone: threshold + 48, resting: 437), 0.5, accuracy: 0.001)
        XCTAssertEqual(progress(zone: threshold + 96, resting: 437), 1, accuracy: 0.001)
        XCTAssertEqual(Law.progress(height: detents.ceiling, resting: 437, isDragging: true, isShown: false, in: detents), 1)
    }

    /// Le chemin inverse : la grille est revenue à la hauteur où elle était partie.
    func test_progress_comingDown_theGridIsBack_atTheHeightItLeft() {
        XCTAssertEqual(Law.progress(height: detents.ceiling, resting: detents.ceiling, isDragging: true, isShown: true, in: detents), 1)
        XCTAssertEqual(progress(zone: threshold + 48, resting: detents.ceiling, shown: true), 0.5, accuracy: 0.001)
        XCTAssertEqual(progress(zone: threshold, resting: detents.ceiling, shown: true), 0)
    }

    /// Reprendre la poignée d'une photothèque posée bas ne la fait pas sauter.
    func test_progress_grabbingALibraryRestingJustPastTheThreshold_doesNotJump() {
        XCTAssertEqual(progress(zone: threshold + 30, resting: height(zone: threshold + 30), shown: true), 1, accuracy: 0.001)
    }

    func test_progress_atRest_neverMixesTheTwoGrids() {
        XCTAssertEqual(progress(zone: threshold + 48, resting: height(zone: threshold + 48), isDragging: false, shown: true), 1)
        XCTAssertEqual(progress(zone: threshold + 10, resting: height(zone: threshold + 10), isDragging: false), 0)
    }

    /// Une sélection a déjà monté le panneau au-dessus des trois quarts : la grille y reste entière.
    func test_progress_theGridRestingHigher_startsFromThere() {
        XCTAssertGreaterThan(detents.zone(.large), threshold)
        XCTAssertEqual(progress(zone: detents.zone(.large), resting: detents.height(.large)), 0)
        XCTAssertGreaterThan(progress(zone: detents.zone(.large) + 20, resting: detents.height(.large)), 0)
    }

    func test_warmsUp_beforeTheThreshold_notAtRest() {
        XCTAssertFalse(Law.warmsUp(height: 336, resting: 336, in: detents))
        XCTAssertTrue(Law.warmsUp(height: height(zone: threshold - 20), resting: 437, in: detents))
    }

    // MARK: - Le relâcher

    /// Lâchée juste au-dessus des trois quarts, la photothèque reste : sa hauteur tient pourtant lieu d'une détente
    /// plus basse que la grande.
    func test_shows_aLibraryRestingJustPastTheThreshold_staysShown() {
        let resting = height(zone: threshold + 20)
        XCTAssertLessThan(detents.band(at: resting), .large)
        XCTAssertTrue(Law.shows(height: resting, resting: resting, isShown: true, in: detents))
        XCTAssertFalse(Law.shows(height: detents.compact, resting: detents.compact, isShown: true, in: detents), "le clavier rend la grille")
    }

    func test_shows_pastTheThreshold_theLibrary_underIt_theGrid() {
        XCTAssertTrue(Law.shows(height: height(zone: threshold + 20), resting: 437, isShown: false, in: detents))
        XCTAssertFalse(Law.shows(height: height(zone: threshold + 10), resting: 437, isShown: false, in: detents))
        XCTAssertTrue(Law.shows(height: height(zone: threshold + 5), resting: detents.ceiling, isShown: true, in: detents))
        XCTAssertFalse(Law.shows(height: height(zone: threshold - 1), resting: detents.ceiling, isShown: true, in: detents))
    }

    func test_step_voiceOver_goesToTheLibrary_andBackToTheShapeBeforeIt() {
        XCTAssertEqual(Law.step(from: .compact, origin: .medium, up: true, in: detents), .medium)
        XCTAssertEqual(Law.step(from: .medium, origin: .medium, up: true, in: detents), .whole)
        XCTAssertEqual(Law.step(from: .whole, origin: .medium, up: false, in: detents), .medium)
    }

    // MARK: - Le choix

    func test_morph_keepsAStartedChoice_whenThePanelComesBackUp() {
        let morph = ComposerLibraryMorph()
        let library = ComposerInlineLibrary().serving(limit: 10, receive: { _ in })
        morph.mount(library, selection: ["a"])
        XCTAssertEqual(morph.items.map(\.itemIdentifier), ["a"])
        XCTAssertFalse(morph.hasChanges)
        morph.items.append(PhotosPickerItem(itemIdentifier: "b"))
        morph.mount(library, selection: ["a"])
        XCTAssertEqual(morph.items.map(\.itemIdentifier), ["a", "b"])
    }

    func test_morph_confirm_handsTheChoiceOnce_andStartsOver() {
        let morph = ComposerLibraryMorph()
        var received: [[String?]] = []
        let library = ComposerInlineLibrary().serving(limit: 10, receive: { received.append($0.map(\.itemIdentifier)) })
        morph.mount(library, selection: [])
        morph.items = [PhotosPickerItem(itemIdentifier: "b")]
        XCTAssertTrue(morph.hasChanges)
        morph.confirm(to: library)
        XCTAssertEqual(received, [["b"]])
        XCTAssertTrue(morph.items.isEmpty)
        XCTAssertFalse(morph.isMounted)
    }

    func test_morph_remembersTheShapeBeforeTheLibrary_heightIncluded() {
        var track = ComposerPanelHandleTrack()
        let band = track.release(from: .medium, translation: -53, in: detents)
        let morph = ComposerLibraryMorph()
        morph.show(leaving: .medium, track)
        morph.show(leaving: .whole, ComposerPanelHandleTrack())
        XCTAssertTrue(morph.isShown)
        XCTAssertEqual(band, .medium)
        XCTAssertEqual(morph.origin, .medium)
        XCTAssertEqual(morph.originTrack.height(from: .medium, in: detents), 437 + 53)
        morph.hide()
        XCTAssertFalse(morph.isShown)
    }
}
