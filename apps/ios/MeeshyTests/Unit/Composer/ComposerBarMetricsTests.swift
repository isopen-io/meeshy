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

    /// Retour porteur (#24546, #24574) : les icônes de la ligne se serrent — les portes d'encre du champ font
    /// 26 pt de large (44 de haut), et (+), le champ et le bouton de droite ne sont plus qu'à 4 pt.
    func test_lineIcons_sitClose() throws {
        XCTAssertLessThanOrEqual(ComposerBarMetrics.fieldDoorWidth, 26)
        XCTAssertLessThanOrEqual(ComposerBarMetrics.rowSpacing, 4)
        let doors = [("Meeshy/Features/Main/Components/ComposerOneLineControls.swift", "ComposerFieldDoorGlyph(symbol: ComposerWandMenu.wandSymbol, accent: accent"),
                     ("Meeshy/Features/Main/Components/ComposerRecordingHold.swift", "ComposerFieldGlassDisc(symbol: \"mic.fill\", tint: tint)"),
                     ("Meeshy/Features/Main/Components/UniversalComposerBar+Toolbar.swift", "ComposerFieldGlassDisc(symbol: symbol, tint: tint)"),
                     ("Meeshy/Features/Main/Components/ComposerMentionBand.swift", ".frame(width: ComposerBarMetrics.fieldDoorWidth, height: MeeshyControlSize.tapTarget)"),
                     ("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift", "HStack(alignment: .bottom, spacing: ComposerBarMetrics.rowSpacing)")]
        for (path, needle) in doors {
            XCTAssertTrue(AppSourceGuard.stripComments(try AppSourceGuard.unit(path)).contains(needle), path)
        }
    }

    /// Retour porteur du 2026-12-18 (#24651) : le micro et la caméra sont deux disques de verre du KIT, à la
    /// hauteur de la pastille de langue ; leur cible garde 44 pt de haut.
    @MainActor func test_micAndCamera_areKitGlassDiscs_ofTheLanguagePillHeight() throws {
        let pill = Self.height(of: ComposerLanguagePillLabel(flag: "🇫🇷", code: "fr", showsFlag: false))
        XCTAssertEqual(ComposerFieldGlassDisc.pillSide, pill, accuracy: 1, "le disque a la hauteur de la pastille de langue")
        XCTAssertEqual(Self.width(of: ComposerMicHoldDoor(tint: .blue, onStart: {})),
                       Self.width(of: ComposerCameraDoorButton(tint: .blue, onInteraction: nil, onCamera: {}, onLongPress: nil)), accuracy: 0.5,
                       "micro et caméra ont la même cote")
        let toolbar = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Toolbar.swift"))
        guard let start = toolbar.range(of: "struct ComposerFieldGlassDisc: View {") else { return XCTFail("ComposerFieldGlassDisc introuvable") }
        let disc = toolbar[start.upperBound...].prefix(900)
        XCTAssertTrue(disc.contains(".meeshyGlass(in: Circle(), tone: .theme"), "le disque est le verre adaptatif du kit, jamais un verre posé à la main")
        XCTAssertTrue(disc.contains("@ScaledMetric(relativeTo: .caption2)"), "il suit Dynamic Type comme la pastille")
        XCTAssertTrue(disc.contains("height: MeeshyControlSize.tapTarget"), "la cible garde 44 pt de haut")
        XCTAssertTrue(toolbar.contains(".buttonStyle(MeeshyGlassPressStyle())"), "l'appui de la caméra est celui du kit")
    }

    /// Le micro se pose au début du champ, juste avant la baguette ; la caméra reste au bout (#24651).
    func test_mic_sitsAtTheFieldStart_justBeforeTheWand() throws {
        let field = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift"))
        guard let mic = field.range(of: "if placement.mic { ComposerMicHoldDoor(tint: iconTint, onStart: startRecording)"),
              let wand = field.range(of: "if placement.wand == .field { wandButton", range: mic.upperBound..<field.endIndex) else {
            return XCTFail("le micro doit précéder la baguette au début du champ")
        }
        XCTAssertLessThan(mic.lowerBound, wand.lowerBound)
        XCTAssertTrue(field.contains("{ fieldEnd }"), "le bout du champ porte la photo ou la langue")
        XCTAssertTrue(field.contains("fieldTextArea(leadingDoor: placement.wand == .field || placement.mic)"))
    }

    /// Le micro au début et la photo au bout laissent le même écart jusqu'au bord du champ, au moins celui
    /// du dessus et du dessous : ils ne collent plus à la bordure (retour porteur du 2026-12-18, #24699).
    @MainActor func test_fieldEdgeDoors_breatheEquallyFromTheFieldEdge() throws {
        let discInset = (ComposerBarMetrics.fieldDoorWidth - ComposerBarMetrics.fieldDiscSide) / 2
        let verticalGap = (ComposerBarMetrics.fieldMinHeight - ComposerBarMetrics.fieldDiscSide) / 2
        XCTAssertGreaterThan(ComposerBarMetrics.fieldEdgeDoorGap, verticalGap)
        XCTAssertEqual(ComposerBarMetrics.fieldStartDoorPadding + discInset, ComposerBarMetrics.fieldEdgeDoorGap, accuracy: 0.01)
        XCTAssertEqual(ComposerBarMetrics.fieldEndDoorPadding + MeeshySpacing.xs + discInset, ComposerBarMetrics.fieldEdgeDoorGap, accuracy: 0.01)
        XCTAssertEqual(ComposerFieldGlassDisc.pillSide, ComposerBarMetrics.fieldDiscSide)
        let field = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift"))
        XCTAssertTrue(field.contains(".padding(.leading, ComposerBarMetrics.fieldStartDoorPadding)"), "les portes du début s'écartent du bord")
        let end = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+OneLine.swift"))
        XCTAssertEqual(end.components(separatedBy: ".padding(.trailing, ComposerBarMetrics.fieldEndDoorPadding)").count - 1, 2,
                       "la photo, caméra ou photothèque, s'écarte du bord")
    }

    @MainActor
    private static func width(of view: some View) -> CGFloat {
        UIHostingController(rootView: view).sizeThatFits(in: CGSize(width: 300, height: 1000)).width
    }

    @MainActor
    private static func height(of view: some View) -> CGFloat {
        UIHostingController(rootView: view).sizeThatFits(in: CGSize(width: 300, height: 1000)).height
    }
}
