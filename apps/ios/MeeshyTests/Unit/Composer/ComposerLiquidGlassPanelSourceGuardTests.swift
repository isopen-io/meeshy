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
    private static let recordingPlatePath = "Meeshy/Features/Main/Components/ComposerRecordingPlate.swift"

    func test_panel_isOneLiquidGlassSurface_tintedByTheDominantProtection() throws {
        let source = try Self.source()
        XCTAssertTrue(
            source.contains(".adaptiveLiquidGlass(in: Self.panelShape, tint: panelGlassTint)"),
            "la bande principale repose sur UN panneau de verre, teinté par la protection armée (#7884, #7667)"
        )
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

    /// #21691, #21961 — la plaque d'enregistrement est du verre du KIT, et ses
    /// deux issues secondaires sont des boutons LIBELLÉS du kit (K40),
    /// « Annuler » et « Garder », comme la vue finale `vues/Enregistrement.png`.
    func test_recordingPlate_isKitGlass_andItsSecondaryButtonsAreKitLabeledButtons() throws {
        let plate = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.recordingPlatePath))
        let block = try Self.block(named: "struct ComposerRecordingPlate: View {", in: plate)
        XCTAssertTrue(block.contains("meeshyGlass(in: UniversalComposerBar.fieldShape"),
                      "la plaque d'enregistrement porte le verre du kit, à la forme du champ (#7884)")
        XCTAssertEqual(block.components(separatedBy: "MeeshyButton(").count - 1, 2, "Annuler et Garder")
        XCTAssertTrue(block.contains("kind: .danger"), "Annuler est destructif")
        XCTAssertFalse(block.contains(".disabled("), "sous la durée minimale, l'haptique d'erreur dit pourquoi rien ne part")
        XCTAssertTrue(block.contains("composer.recording.send.hint.too_short"),
                      "l'indice VoiceOver de la durée minimale vient du catalogue")
        XCTAssertFalse(block.contains("composer.recording.send.hint.ready"),
                       "prêt, l'envoi n'a pas d'indice : il redirait son libellé « Envoyer le message vocal »")
        XCTAssertFalse(block.contains(".easeInOut("))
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

    /// Le bouton d'envoi a quitté la barre (retour porteur 10, 2026-12-07) :
    /// les cadres à mots passent à l'appui long du sticker posé à droite du
    /// champ, et VoiceOver garde son action nommée.
    func test_suggestedSticker_opensTheTextStickersOnLongPress() throws {
        let button = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerSuggestedStickerButton.swift"))
        XCTAssertTrue(button.contains("LongPressGesture"), "l'appui long sur le sticker ouvre les cadres à mots")
        XCTAssertTrue(button.contains("accessibilityAction(named:"), "VoiceOver atteint les cadres à mots par une action nommée")
        XCTAssertTrue(try Self.source().contains("onTextStickers: offersTextStickers ? { showTextStickerSheet = true } : nil"),
                      "la barre n'offre l'appui long que si l'hôte sait envoyer un cadre à mots")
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
