import XCTest
@testable import Meeshy

/// **Une porte qui existe a un effet** (loi 4) — la tuile « Sticker » du
/// composer de conversation (#4823).
///
/// La tuile n'apparaît que si l'hôte câble `onRequestStickerPicker` ; l'hôte
/// n'a d'effet que s'il présente `StickerPickerView` avec ses injecteurs ; et
/// le PNG hors-ligne n'a de sens que si le dispatcher rejoue le sticker avec
/// lui. Trois absences que SwiftUI ne signale jamais — d'où une lecture de la
/// source, sur le patron de `ComposerIngestWiringParityTests`.
final class ConversationStickerSendGuardTests: XCTestCase {

    private func appSource(_ relativePath: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // Views/
            .deletingLastPathComponent()   // Unit/
            .deletingLastPathComponent()   // MeeshyTests/
            .deletingLastPathComponent()   // ios/
            .appendingPathComponent(relativePath)
        return try String(contentsOf: url, encoding: .utf8)
    }

    private func occurrences(of needle: String, in haystack: String) -> Int {
        haystack.components(separatedBy: needle).count - 1
    }

    // MARK: - La tuile

    func test_composerBar_declaresStickerCallback_andGatesTheGlassDoorOnIt() throws {
        let bar = try appSource("Meeshy/Features/Main/Components/UniversalComposerBar.swift")
        XCTAssertTrue(bar.contains("var onRequestStickerPicker: (() -> Void)? = nil"),
                      "la barre déclare la porte, avec `nil` pour défaut : un hôte qui ne la câble pas n'a pas de tuile")

        let door = try appSource("Meeshy/Features/Main/Components/UniversalComposerBar+Toolbar.swift")
        XCTAssertTrue(door.contains("let openStickers = resolvedOnStickerPicker {"),
                      "la porte est GATÉE sur le rappel — loi 4, une porte sans effet n'est pas rendue")
        XCTAssertTrue(door.contains("symbol: \"rectangle.portrait.on.rectangle.portrait.angled\""),
                      "même glyphe que `ComposerRailDoor.sticker` et que l'en-tête de la palette — pas un smiley")
        XCTAssertTrue(door.contains("\"composer.attach.sticker\""))
    }

    // MARK: - L'hôte

    func test_conversationComposer_wiresTheDoor_andPresentsThePalette() throws {
        let composer = try appSource("Meeshy/Features/Main/Views/ConversationView+Composer.swift")

        let range = try XCTUnwrap(composer.range(of: "onRequestStickerPicker:"),
                                  "la conversation doit câbler `onRequestStickerPicker` sur son UniversalComposerBar")
        let tail = composer[range.upperBound...].prefix(120).trimmingCharacters(in: .whitespacesAndNewlines)
        XCTAssertFalse(tail.hasPrefix("nil"), "câblé à `nil`, la tuile serait absente")
        // Depuis #10006, la porte passe par `guestDoor(offerte) { … }` : un invité
        // restreint ne voit la tuile que si son lien sert les médias visuels.
        let fermeture = tail.hasPrefix("guestDoor(")
            ? tail.drop(while: { $0 != ")" }).dropFirst().trimmingCharacters(in: .whitespaces)
            : tail
        XCTAssertTrue(fermeture.hasPrefix("{"), "la porte doit ouvrir quelque chose : une fermeture, pas une valeur")

        // **La palette est la feuille unique du produit** (#9189) : ses
        // injecteurs vivent dans `MeeshyStickerSheet`, une fois, et
        // `StickerSheetHasOneMountSiteTests` les compte.
        let layers = try appSource("Meeshy/Features/Main/Views/ConversationLayers/ConversationComposerLayers.swift")
        XCTAssertTrue(layers.contains("MeeshyStickerSheet("),
                      "la porte n'a d'effet que si la palette est PRÉSENTÉE")
        let feuille = try appSource("Meeshy/Features/Main/Components/MeeshyStickerSheet.swift")
        for injecteur in [".storyPasteProvided()", ".storyStickerLibraryProvided()", ".stickerNearbyPlacesProvided()"] {
            XCTAssertTrue(feuille.contains(injecteur),
                          "sans `\(injecteur)`, un onglet de la palette n'est pas rendu (loi 4)")
        }
    }

    /// Depuis #22112, un choix de la palette ne part plus par un rappel par famille :
    /// `ConversationStickerPayload.of` en fait un `PendingSticker`, que la barre du haut
    /// envoie et que le tiroir pose dans la zone. Chaque famille y garde sa branche.
    func test_stickerSendPath_staysWithinItsBudget() throws {
        let sticker = try appSource("Meeshy/Features/Main/Views/ConversationView+Sticker.swift")
        XCTAssertLessThanOrEqual(sticker.components(separatedBy: .newlines).count, 300,
                                 "le chemin d'envoi d'un sticker tient en ≤ 300 lignes — au-delà, on extrait")
        for chemin in ["return Self.emoji(emoji)",
                       "case .template(let gabarit, let slots): return Self.template(gabarit, slots: slots)",
                       "return Self.template(gabarit, slots: ConversationStickerRendering.locationSlots(for: lieu))",
                       "case .library(let item): return Self.library(item)"] {
            XCTAssertTrue(sticker.contains(chemin), "les quatre rappels de la palette ont chacun leur chemin")
        }
        XCTAssertTrue(sticker.contains("return PendingSticker(image: loaded.image, sticker: pack.messageSticker(for: item)"),
                      "un sticker de pack part comme un Mee : image de repli + descripteur (#9190)")
        let portes = try appSource("Meeshy/Features/Main/Views/ConversationView+StickerSheet.swift")
        XCTAssertEqual(occurrences(of: "await ConversationStickerPayload.of(choice)", in: portes), 2,
                       "la barre du haut et le tiroir font du même choix le même sticker")
    }

    // MARK: - Le rejeu hors-ligne

    func test_outboxDispatcher_replaysStickerOnEveryMessagePath() throws {
        let dispatcher = try appSource("Meeshy/Features/Main/Services/OutboxDispatcher+Messages.swift")
        XCTAssertEqual(occurrences(of: "sticker: item.sticker", in: dispatcher), 3,
                       "audio socket, média socket et REST : les trois rejeux portent `item.sticker`")
    }
}
