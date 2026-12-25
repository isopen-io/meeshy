import MeeshyUI
import SwiftUI
import XCTest
@testable import Meeshy

/// #26174 — au plus grand texte, l'en-tête, la barre de saisie et les filtres du Kernel restent entiers.
@MainActor
final class KernelLargestTextTests: XCTestCase {

    private func size(of view: some View, at type: DynamicTypeSize) -> CGSize {
        UIHostingController(rootView: view.dynamicTypeSize(type)).sizeThatFits(in: CGSize(width: 400, height: 400))
    }

    /// Le glyphe grandit avec le texte et s'arrête avant le bord de son disque, donc avant le bouton voisin.
    func test_aGlyph_neverOutgrowsItsDisc() {
        let bar = Image(systemName: "keyboard").font(.callout.weight(ComposerGlassDoors.glyphWeight)).modifier(DiscGlyphScale())
        let header = Image(systemName: "phone.fill").font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .semibold)).modifier(DiscGlyphScale())
        for (name, glyph, side) in [("barre", AnyView(bar), ComposerBarMetrics.controlSide),
                                    ("en-tête", AnyView(header), ConversationHeaderGlassGlyph.diameter)] {
            let largest = size(of: glyph, at: .accessibility5)
            XCTAssertGreaterThan(largest.height, size(of: glyph, at: .large).height, name)
            XCTAssertLessThanOrEqual(max(largest.width, largest.height), side, name)
        }
    }

    func test_everyDisc_holdsItsGlyph() throws {
        for (file, count) in [("Components/UniversalComposerBar+Toolbar.swift", 2), ("Components/ComposerSendButton.swift", 1),
                              ("Views/ConversationLayers/ConversationHeaderGlassGlyph.swift", 1),
                              ("Views/ConversationLayers/ConversationHeaderTalkieButton.swift", 1),
                              ("Views/ConversationLayers/ConversationHeaderBringButton.swift", 1),
                              ("Views/ConversationLayers/ConversationHeaderCallButton.swift", 1), ("Views/ConversationHeaderFlame.swift", 1)] {
            let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/\(file)"))
            XCTAssertEqual(source.components(separatedBy: ".modifier(DiscGlyphScale())").count - 1, count, file)
        }
    }

    /// La date du fil prend toute la largeur à ces tailles : elle se pose sous la flamme. Ailleurs, rien ne change.
    func test_theDate_sitsBelowTheFlame_atAccessibilitySizesOnly() {
        typealias Header = ConversationFloatingHeaderSection<EmptyView, EmptyView, EmptyView, EmptyView>
        XCTAssertEqual(Header.declaredBand(52, hanging: 84, isAccessibilitySize: true), 84)
        XCTAssertEqual(Header.declaredBand(52, hanging: 0, isAccessibilitySize: true), 52)
        XCTAssertEqual(Header.declaredBand(52, hanging: 84, isAccessibilitySize: false), 52)
    }

    /// « Récents » se lit en entier, au-dessus de « Réglages », dans l'écran.
    func test_kernelFilters_areWhole_andSettingsHaveTheirOwnLine() throws {
        let width: CGFloat = 402
        for scheme in [ColorScheme.light, .dark] {
            let screen = RenderedScreen(KernelHomeChipsBar(selected: .recents, onShow: { _ in }, onSettings: {})
                .environment(\.colorScheme, scheme).dynamicTypeSize(.accessibility5), size: CGSize(width: width, height: 400))
            let recents = try XCTUnwrap(screen.frame(labeledPrefix: KernelHomeCopy.recents))
            let settings = try XCTUnwrap(screen.frame(of: KernelHomeChipsBar.settingsIdentifier))
            XCTAssertGreaterThanOrEqual(recents.minX, 0)
            XCTAssertLessThanOrEqual(recents.maxX, width)
            XCTAssertLessThanOrEqual(recents.maxY, settings.minY + 0.5)
            XCTAssertLessThanOrEqual(settings.maxX, width)
            for frame in [recents, settings] { XCTAssertGreaterThanOrEqual(frame.height, 43.5) }
            screen.dismount()
        }
    }
}
