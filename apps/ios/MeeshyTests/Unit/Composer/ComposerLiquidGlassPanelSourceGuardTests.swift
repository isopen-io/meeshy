import XCTest
import SwiftUI
import MeeshyUI
@testable import Meeshy

/// Garde de forme pour #7884 : la barre de composition repose sur UN panneau de
/// verre liquide, et les éléments posés dessus sont du verre aussi.
///
/// Directive porteur 2026-09-25 : « toute la barre repose sur un seul panneau de
/// verre et les éléments par-dessus sont des composants de verre si possible
/// aussi ». Le verre passe par `adaptiveLiquidGlass` (MeeshyUI) : `glassEffect`
/// réel sur iOS 26, verre fait maison avant — jamais `glassEffect` en direct,
/// qui ne compile pas sous iOS 26 sans sa bascule.
final class ComposerLiquidGlassPanelSourceGuardTests: XCTestCase {

    private static let composerPath = "Meeshy/Features/Main/Components/UniversalComposerBar.swift"
    private static let languageMenuPath = "Meeshy/Features/Main/Components/ComposerLanguageMenu.swift"
    private static let voiceBandPath = "Meeshy/Features/Main/Components/ComposerVoiceBand.swift"

    func test_panel_isOneLiquidGlassSurface_tintedByTheDominantProtection() throws {
        let source = try Self.source()
        XCTAssertTrue(
            source.contains(".modifier(ComposerPlate(context: plateContext, shape: Self.panelShape, tint: panelGlassTint))"),
            "la bande principale repose sur UN panneau de verre, teinté par la protection armée (#7884, #7667), effacé sans bande ni panneau (#25712)"
        )
        let plate = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerPlate.swift"))
        XCTAssertTrue(plate.contains(".meeshyGlass(in: shape, tone: .theme, tint: tint)"), "la plaque est le verre du kit (#7884)")
        XCTAssertTrue(plate.contains(".meeshyMotion(.rise, value: served)"), "la plaque et le bandeau qu'elle porte paraissent et s'effacent d'un seul mouvement du kit (#25712)")
        let tint = try Self.block(named: "var panelGlassTint: Color?", in: source)
        XCTAssertTrue(tint.contains("dominantProtection"), "le voile du panneau suit la protection dominante (#7667)")
    }

    func test_transparentBackground_isGone() throws {
        let source = try Self.source()
        XCTAssertFalse(source.contains("composerBackground"),
                       "l'ancien fond transparent (#3920) est remplacé par le panneau de verre (#7884)")
    }

    func test_elementsOnThePanel_areGlassToo() throws {
        let source = try Self.source()
        let expectations: [(anchor: String, shape: String)] = [
            ("var textInputField: some View {", "adaptiveLiquidGlass(in: Self.fieldShape"),
        ]
        for expectation in expectations {
            let block = try Self.block(named: expectation.anchor, in: source)
            XCTAssertTrue(block.contains(expectation.shape),
                          "« \(expectation.anchor) » doit porter du verre liquide (#7884)")
        }
        let attach = try Self.block(named: "var attachButton: some View {", in: source)
        XCTAssertTrue(attach.contains("ComposerPlusButton("), "le (+) est le bouton du panneau d'ajout")
        let plus = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerDrawerLaws.swift"))
        XCTAssertTrue(plus.contains("adaptiveLiquidGlass(in: Circle()"), "le (+) porte du verre liquide (#7884)")
    }

    /// #24360 — la plaque d'enregistrement a disparu (I10) : l'onde vit dans la bande ; #24927 — aucun ×
    /// ne remplace plus (+) pendant la prise.
    func test_noCancelDoor_andNoPlateRemains() throws {
        let band = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.voiceBandPath))
        XCTAssertFalse(band.contains("struct ComposerRecordingCancelDoor"), "le ■ du spectre suffit, (+) reste (+)")
        XCTAssertFalse(band.contains("struct ComposerRecordingPlate"), "l'ancien bloc « Garder · corbeille » ne revient pas")
        XCTAssertFalse(band.contains(".disabled("), "sous la durée minimale, l'haptique d'erreur dit pourquoi rien ne part")
        XCTAssertFalse(band.contains(".easeInOut("))
    }

    func test_languageChip_isGlass() throws {
        let menu = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.languageMenuPath))
        let block = try Self.block(named: "struct ComposerLanguageMenu: View {", in: menu)
        XCTAssertTrue(block.contains("adaptiveLiquidGlass(in: Capsule()"),
                      "la pastille de langue de la barre d'outils est une capsule de verre (#7884)")
    }

    func test_noRawGlassEffect_inTheBar() throws {
        let source = try Self.source()
        XCTAssertFalse(source.contains(".glassEffect("),
                       "le verre passe par l'atome adaptatif du SDK, jamais par `glassEffect` en direct")
    }

    /// L'appui long sur le sticker de la barre, suggéré ou générique, ouvre la
    /// feuille des stickers vivants (#24574), et VoiceOver garde son action
    /// nommée ; Envoyer ne porte plus les cadres à mots.
    func test_barSticker_opensTheLiveStickerSheetOnLongPress() throws {
        let button = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerSuggestedStickerButton.swift"))
        XCTAssertTrue(button.contains("LongPressGesture"), "l'appui long sur le sticker ouvre la feuille")
        XCTAssertTrue(button.contains("onLiveStickers"), "l'appui long ouvre les stickers vivants")
        XCTAssertTrue(button.contains("ComposerNamedHoldAction(name: Self.liveStickersActionName"),
                      "VoiceOver atteint la feuille par une action nommée")
        let trailing = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerSendButton.swift"))
        XCTAssertTrue(trailing.contains("onHold: onLiveStickers ?? onOpenSticker"),
                      "le sticker générique ouvre aussi la feuille à l'appui long")
        let layout = try Self.source()
        XCTAssertTrue(layout.contains("onLiveStickers: liveStickerOpener"), "la barre mène l'appui long à la feuille")
        XCTAssertFalse(layout.contains("onTextStickers:"), "Envoyer n'ouvre plus les cadres à mots")
    }

    func test_textStickerPastille_isGone() throws {
        let source = try Self.source()
        XCTAssertFalse(source.contains("ComposerTextStickerButton("),
                       "la pastille qui remplaçait le bouton d'envoi est retirée (directive 2026-09-25)")
    }

    // MARK: - Extraction

    private struct GuardIsBlind: Error, CustomStringConvertible {
        let description: String
    }

    private static func source() throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(composerPath))
    }

    private static func block(named anchor: String, in source: String) throws -> String {
        guard let anchorRange = source.range(of: anchor) else {
            throw GuardIsBlind(description: "Ancre « \(anchor) » introuvable : la garde ne garde plus rien")
        }
        var depth = 0
        var index = anchorRange.lowerBound
        while index < source.endIndex {
            let character = source[index]
            if character == "{" {
                depth += 1
            } else if character == "}" {
                depth -= 1
                if depth == 0 { return String(source[anchorRange.lowerBound...index]) }
            }
            index = source.index(after: index)
        }
        throw GuardIsBlind(description: "Accolade fermante du bloc « \(anchor) » introuvable")
    }
}

/// #26168, retour du porteur du 2026-12-24 (« trop mat ») : ce que la plaque du panneau laisse voir du fil, lu sur ses
/// PIXELS. Les couleurs passent franchement, et aucun mot ne se lit.
@MainActor
final class ComposerPlateRenderTests: XCTestCase {

    private var mounted: [RenderedPixels] = []

    override func tearDown() {
        mounted.forEach { $0.dismount() }
        mounted = []
        super.tearDown()
    }

    /// Une image colorée du fil teinte la plaque : une matière empilée sur une autre l'éteignait.
    func test_openPanel_letsTheThreadColoursThrough_inLightAndDark() throws {
        for style in [UIUserInterfaceStyle.light, .dark] {
            let peak = ThreadUnderPlate.peakChroma(try render(.init(panelOpen: true), style: style))
            XCTAssertGreaterThan(peak, 80, "\(style.rawValue) : la plaque éteint les couleurs du fil")
            XCTAssertLessThan(peak, 200, "\(style.rawValue) : la plaque adoucit les couleurs, elle ne les laisse pas nues")
        }
    }

    /// Translucide n'est pas transparent : la rangée de texte ne laisse qu'une nuance, jamais une lettre.
    func test_openPanel_hidesEveryWordOfTheThread_inLightAndDark() throws {
        for style in [UIUserInterfaceStyle.light, .dark] {
            let bare = ThreadUnderPlate.strongestEdge(try render(.init(), style: style))
            XCTAssertGreaterThan(bare, 60, "le témoin doit d'abord lire le texte nu")
            let covered = ThreadUnderPlate.strongestEdge(try render(.init(panelOpen: true), style: style))
            XCTAssertLessThan(covered, 8, "\(style.rawValue) : un mot du fil se lit à travers le panneau")
        }
    }

    /// La bande que le fil porte sous le clavier : mêmes lois, avant même que le clavier ne la couvre.
    func test_keyboardUnderlay_keepsTheColours_andHidesEveryWord() throws {
        for style in [UIUserInterfaceStyle.light, .dark] {
            let pixels = try render(style: style) {
                MeeshyKeyboardUnderlay(cover: ThreadUnderPlate.height).offset(y: -ThreadUnderPlate.height)
            }
            XCTAssertGreaterThan(ThreadUnderPlate.peakChroma(pixels), 120, "\(style.rawValue) : le clavier n'aurait rien à laisser voir")
            XCTAssertLessThan(ThreadUnderPlate.strongestEdge(pixels), 12, "\(style.rawValue) : un mot du fil se lit sous le clavier")
        }
    }

    func test_thread_carriesTheKeyboardUnderlay() throws {
        let layer = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationView+MessageListLayer.swift"))
        XCTAssertTrue(layer.contains("MeeshyKeyboardUnderlay(cover: insets.keyboard)"))
    }

    private func render(_ context: ComposerPlateLaw.Context, style: UIUserInterfaceStyle) throws -> RenderedPixels {
        try render(style: style) { Color.clear.modifier(ComposerPlate(context: context, shape: Rectangle(), tint: nil)) }
    }

    private func render(style: UIUserInterfaceStyle, @ViewBuilder over: () -> some View) throws -> RenderedPixels {
        let thread = ThreadUnderPlate()
            .overlay { over() }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .ignoresSafeArea()
            .environment(\.colorScheme, style == .dark ? .dark : .light)
        let pixels = try RenderedPixels(thread)
        mounted.append(pixels)
        pixels.root.window?.overrideUserInterfaceStyle = style
        pixels.attendre(borne: 0.8) { false }
        pixels.capture()
        return pixels
    }
}

/// Une image à bandes vives, puis une rangée de texte, sur le fond du thème.
private struct ThreadUnderPlate: View {
    static let height: CGFloat = 560
    static let barsBand = (x: 40..<340, y: 170..<230)
    static let textBand = (x: 40..<340, y: 400..<430)

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let isDark = colorScheme == .dark
        ZStack(alignment: .top) {
            MeeshyColors.backgroundPrimary(isDark: isDark)
            HStack(spacing: 0) {
                ForEach([Color.green, .purple, .red, .blue], id: \.self) { $0 }
            }
            .frame(height: 160)
            .padding(.top, 120)
            Text("Je prends le train de 18 h")
                .font(.system(size: 24, weight: .bold))
                .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                .padding(.top, 400)
        }
        .frame(height: Self.height)
    }

    /// L'écart le plus fort entre deux canaux d'un pixel de l'image : 0 pour un gris, 255 pour une couleur pure.
    @MainActor static func peakChroma(_ pixels: RenderedPixels) -> Int {
        barsBand.y.flatMap { y in
            barsBand.x.map { x in
                let pixel = pixels.rgb(x: x, y: y)
                return max(pixel.r, pixel.g, pixel.b) - min(pixel.r, pixel.g, pixel.b)
            }
        }.max() ?? 0
    }

    /// Le saut de clarté le plus fort à deux points d'écart, dans la rangée de texte : le bord d'une lettre.
    @MainActor static func strongestEdge(_ pixels: RenderedPixels) -> Int {
        textBand.y.flatMap { y in
            textBand.x.map { x in
                let (near, far) = (pixels.rgb(x: x, y: y), pixels.rgb(x: x + 2, y: y))
                return abs(near.r + near.g + near.b - far.r - far.g - far.b) / 3
            }
        }.max() ?? 0
    }
}
