import XCTest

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
            source.contains(".modifier(ComposerRestPlate(atRest: restsCompact, besideDoors: linePlacement.besideDoors, shape: Self.panelShape, tint: panelGlassTint))"),
            "la bande principale repose sur UN panneau de verre, teinté par la protection armée (#7884, #7667), effacé au repos (#25386)"
        )
        let plate = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerRestPlate.swift"))
        XCTAssertTrue(plate.contains(".meeshyGlass(in: shape, tone: .theme, tint: tint)"), "la plaque est le verre du kit (#7884)")
        XCTAssertTrue(plate.contains(".meeshyMotion(.morph, value: atRest)"), "repos et focus se changent l'un en l'autre par le jeton du kit (#25386)")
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
