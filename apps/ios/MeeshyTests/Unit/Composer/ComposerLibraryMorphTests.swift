import XCTest
import SwiftUI
import PhotosUI
@testable import Meeshy

/// **La photothèque d'Apple montée dans le panneau** (#26142) : ce qu'elle garde de coché, ce qu'elle rend, et la forme
/// retrouvée en redescendant. Quand elle paraît : `ComposerPanelMotionTests`.
@MainActor
final class ComposerLibraryMorphTests: XCTestCase {
    private let detents = ComposerPanelDetents.forComposer(
        lastKeyboardHeight: 336, contentFloor: 324, windowHeight: 874, safeAreaTop: 62, safeAreaBottom: 34,
        measuredChrome: 60, offersGallery: true, hostZone: 742)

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
        morph.remember(leaving: .medium, track)
        morph.remember(leaving: .whole, ComposerPanelHandleTrack())
        morph.show()
        XCTAssertTrue(morph.isShown)
        XCTAssertEqual(band, .medium)
        XCTAssertEqual(morph.origin, .medium)
        XCTAssertEqual(morph.originTrack.height(from: .medium, in: detents), 437 + 53)
        morph.hide()
        XCTAssertFalse(morph.isShown)
    }
}
