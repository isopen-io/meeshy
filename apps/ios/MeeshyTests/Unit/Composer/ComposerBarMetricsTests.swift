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

    /// #25933 — au focus, le champ gagne 20 % de hauteur ; les contrôles se recentrent sur lui.
    @MainActor func test_fieldLineBox_focused_isTwentyPercentTaller() {
        let field = TextField("", text: .constant(""), axis: .vertical)
            .font(MeeshyFont.relative(ComposerBarMetrics.textSize))
            .modifier(ComposerFieldLineBox(focused: true))
        XCTAssertEqual(ComposerBarMetrics.fieldHeight(focused: true), ComposerBarMetrics.fieldMinHeight * 1.2, accuracy: 0.01)
        XCTAssertEqual(Self.height(of: field), ComposerBarMetrics.fieldHeight(focused: true), accuracy: 0.5)
    }

    func test_controlLift_centersTheControls_onlyWhenFocused() {
        XCTAssertEqual(ComposerBarMetrics.controlLift(focused: false), 0)
        XCTAssertEqual(ComposerBarMetrics.controlSide + 2 * ComposerBarMetrics.controlLift(focused: true),
                       ComposerBarMetrics.fieldHeight(focused: true), accuracy: 0.01)
    }

    /// #25932 — une seule forme : aucun hôte ne règle les lignes du champ.
    func test_fieldLines_areTheSameForEveryHost() throws {
        let host = try AppSourceGuard.unit("Meeshy/Features/Contacts/QuickComposerBar.swift")
        XCTAssertFalse(host.contains("textLineRange"))
        let field = try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift")
        XCTAssertTrue(field.contains(".lineLimit(ComposerBarMetrics.textLines)"))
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

    /// #25386 (qui sort du champ les disques de #24651) : le micro et la caméra sont deux boutons ronds de verre
    /// du KIT, de la cote de (+), à côté du champ ; leur cible fait 44 pt.
    @MainActor func test_micAndCamera_areKitGlassDiscs_ofThePlusSide() throws {
        XCTAssertEqual(ComposerFieldGlassDisc.side, ComposerBarMetrics.controlSide, "le disque a la cote de (+)")
        XCTAssertEqual(Self.width(of: ComposerMicHoldDoor(tint: .blue, onStart: {})),
                       Self.width(of: ComposerCameraDoorButton(tint: .blue, onInteraction: nil, onCamera: {}, onLongPress: nil)), accuracy: 0.5,
                       "micro et caméra ont la même cote")
        XCTAssertEqual(Self.width(of: ComposerMicHoldDoor(tint: .blue, onStart: {})), MeeshyControlSize.tapTarget, accuracy: 0.5,
                       "la cible fait 44 pt de large")
        let toolbar = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Toolbar.swift"))
        guard let start = toolbar.range(of: "struct ComposerFieldGlassDisc: View {") else { return XCTFail("ComposerFieldGlassDisc introuvable") }
        let disc = toolbar[start.upperBound...].prefix(900)
        XCTAssertTrue(disc.contains(".meeshyGlass(in: Circle(), tone: .theme"), "le disque est le verre adaptatif du kit, jamais un verre posé à la main")
        XCTAssertTrue(disc.contains("height: MeeshyControlSize.tapTarget"), "la cible garde 44 pt de haut")
        XCTAssertTrue(toolbar.contains(".buttonStyle(MeeshyGlassPressStyle())"), "l'appui de la caméra est celui du kit")
    }

    /// #25386 — la baguette seule ouvre le champ ; le micro et la caméra sont à côté de lui, hors de son verre.
    func test_field_opensWithTheWandOnly_micAndCameraSitBesideIt() throws {
        let field = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift"))
        XCTAssertFalse(field.contains("ComposerMicHoldDoor("), "plus de micro dans le champ")
        XCTAssertTrue(field.contains("if placement.wand == .field {"))
        XCTAssertTrue(field.contains("{ fieldEnd }"), "le bout du champ porte la langue")
        XCTAssertTrue(field.contains("fieldTextArea(leadingDoor: placement.wand == .field)"))
        let layout = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift"))
        guard let input = layout.range(of: "textInputField"), let beside = layout.range(of: "besideDoor(.trailing)", range: input.upperBound..<layout.endIndex),
              let trailing = layout.range(of: "ComposerTrailingActions(", range: beside.upperBound..<layout.endIndex) else {
            return XCTFail("la caméra se pose entre le champ et le sticker")
        }
        XCTAssertLessThan(beside.lowerBound, trailing.lowerBound)
    }

    /// La baguette s'écarte du bord du champ plus que du dessus et du dessous : elle ne colle pas à la bordure (#24699).
    @MainActor func test_fieldStartDoor_breathesFromTheFieldEdge() throws {
        let discInset = (ComposerBarMetrics.fieldDoorWidth - ComposerBarMetrics.fieldDiscSide) / 2
        let verticalGap = (ComposerBarMetrics.fieldMinHeight - ComposerBarMetrics.fieldDiscSide) / 2
        XCTAssertGreaterThan(ComposerBarMetrics.fieldEdgeDoorGap, verticalGap)
        XCTAssertEqual(ComposerBarMetrics.fieldStartDoorPadding + discInset, ComposerBarMetrics.fieldEdgeDoorGap, accuracy: 0.01)
        let field = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift"))
        XCTAssertTrue(field.contains(".padding(.leading, ComposerBarMetrics.fieldStartDoorPadding)"), "la porte du début s'écarte du bord")
    }

    /// #26572 — au plus grand texte, l'aide du champ rétrécit : sa dernière lettre reste à l'écran.
    @MainActor func test_fieldHint_atTheLargestText_keepsItsLastLetter() throws {
        func photo(_ text: String) throws -> Data {
            let renderer = ImageRenderer(content: ComposerFieldHint(text: text).frame(width: 110).dynamicTypeSize(.accessibility5))
            renderer.scale = 2
            return try XCTUnwrap(renderer.uiImage?.pngData())
        }
        XCTAssertNotEqual(try photo("Message"), try photo("Messago"))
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
