import SwiftUI
import XCTest
import MeeshyUI
@testable import Meeshy

/// **La barre de saisie est plus fine** (retour porteur du 2026-12-10, #23181) : le champ, le (+),
/// Envoyer, le sticker suggéré et le micro partagent UNE cote, celle de la puce de langue ; le
/// placeholder est plus petit que le texte, et la puce ne montre plus son drapeau dans le champ.
final class ComposerBarMetricsTests: XCTestCase {

    func test_controls_shareOneSide_thinnerThanTheOld44() {
        XCTAssertLessThan(ComposerBarMetrics.controlSide, 44)
        XCTAssertEqual(ComposerBarMetrics.fieldMinHeight, ComposerBarMetrics.controlSide)
        XCTAssertEqual(ComposerSendButton.side, ComposerBarMetrics.controlSide)
        XCTAssertEqual(ComposerSuggestedStickerButton.side, ComposerBarMetrics.controlSide)
    }

    func test_fieldLine_fitsTheMinimumHeight() {
        let line = ComposerBarMetrics.textSize * 1.2 + 2 * ComposerBarMetrics.fieldVerticalPadding
        XCTAssertLessThanOrEqual(line, ComposerBarMetrics.fieldMinHeight + 1)
    }

    func test_placeholder_isSmallerThanTheText() {
        XCTAssertLessThan(ComposerBarMetrics.placeholderSize, ComposerBarMetrics.textSize)
    }

    func test_languagePill_inTheField_showsTheCodeWithoutTheFlag() {
        XCTAssertEqual(ComposerLanguagePillLabel.parts(flag: "🇫🇷", code: "fr", showsFlag: false), ["FR"])
    }

    func test_languagePill_elsewhere_keepsTheFlag() {
        XCTAssertEqual(ComposerLanguagePillLabel.parts(flag: "🇫🇷", code: "fr", showsFlag: true), ["🇫🇷", "FR"])
    }

    @MainActor func test_fieldTrailingDoors_withMention_stayAtTheControlSide() {
        let doors = ComposerFieldTrailingDoors(offersMentions: true, accent: .blue, onMention: {}) {
            Color.clear.frame(width: 40, height: ComposerBarMetrics.controlSide)
        }
        XCTAssertEqual(Self.height(of: doors), ComposerBarMetrics.controlSide, accuracy: 0.5)
    }

    @MainActor func test_fieldLineBox_oneLineOfText_isExactlyTheControlSide() {
        let field = TextField("", text: .constant("Bonjour"), axis: .vertical)
            .font(MeeshyFont.relative(ComposerBarMetrics.textSize))
            .modifier(ComposerFieldLineBox())
        XCTAssertEqual(Self.height(of: field), ComposerBarMetrics.controlSide, accuracy: 0.5)
    }

    @MainActor func test_fieldLineBox_placeholder_isExactlyTheControlSide() {
        let placeholder = Text("Message").font(MeeshyFont.relative(ComposerBarMetrics.placeholderSize))
            .modifier(ComposerFieldLineBox())
        XCTAssertEqual(Self.height(of: placeholder), ComposerBarMetrics.controlSide, accuracy: 0.5)
    }

    @MainActor func test_fieldLineBox_threeLines_grows() {
        let field = TextField("", text: .constant("un\ndeux\ntrois"), axis: .vertical)
            .font(MeeshyFont.relative(ComposerBarMetrics.textSize))
            .modifier(ComposerFieldLineBox())
        XCTAssertGreaterThan(Self.height(of: field), ComposerBarMetrics.controlSide + 20)
    }

    /// Retour porteur (#24546, #24574) : les icônes de la ligne se serrent — les portes du champ, photo
    /// comprise, font 26 pt de large (44 de haut), et (+), le champ et le bouton de droite ne sont plus qu'à 4 pt.
    func test_lineIcons_sitClose() throws {
        XCTAssertLessThanOrEqual(ComposerBarMetrics.fieldDoorWidth, 26)
        XCTAssertLessThanOrEqual(ComposerBarMetrics.rowSpacing, 4)
        let doors = [("Meeshy/Features/Main/Components/ComposerOneLineControls.swift", "ComposerWandMenu.wandSymbol, tint: tint, width: ComposerBarMetrics.fieldDoorWidth"),
                     ("Meeshy/Features/Main/Components/UniversalComposerBar+OneLine.swift", "\"face.smiling\", tint: iconTint, width: ComposerBarMetrics.fieldDoorWidth"),
                     ("Meeshy/Features/Main/Components/ComposerRecordingHold.swift", ".frame(width: ComposerBarMetrics.fieldDoorWidth, height: ComposerBarMetrics.controlSide)"),
                     ("Meeshy/Features/Main/Components/UniversalComposerBar+Toolbar.swift", "ComposerGlassDoorGlyph(symbol: symbol, tint: tint, width: ComposerBarMetrics.fieldDoorWidth)"),
                     ("Meeshy/Features/Main/Components/ComposerMentionBand.swift", ".frame(width: ComposerBarMetrics.fieldDoorWidth, height: MeeshyControlSize.tapTarget)"),
                     ("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift", "HStack(alignment: .bottom, spacing: ComposerBarMetrics.rowSpacing)")]
        for (path, needle) in doors {
            XCTAssertTrue(AppSourceGuard.stripComments(try AppSourceGuard.unit(path)).contains(needle), path)
        }
    }

    @MainActor
    private static func height(of view: some View) -> CGFloat {
        UIHostingController(rootView: view).sizeThatFits(in: CGSize(width: 300, height: 1000)).height
    }
}
