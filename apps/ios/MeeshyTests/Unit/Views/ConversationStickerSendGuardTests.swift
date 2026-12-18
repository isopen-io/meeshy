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

        // Sur une ligne (#24353), le sticker vit à droite du champ ; sans onglet emoji, il ouvre la feuille de l'hôte.
        let line = try appSource("Meeshy/Features/Main/Components/UniversalComposerBar+OneLine.swift")
        XCTAssertTrue(line.contains("resolvedOnStickerPicker?()"),
                      "sans panneau d'emojis, la porte remet la feuille de stickers à l'hôte")
        let door = try appSource("Meeshy/Features/Main/Components/ComposerSendButton.swift")
        XCTAssertTrue(door.contains("} else if stickerDoor, items.contains(.sticker) {"),
                      "la porte n'est rendue que si la loi la pose — loi 4, une porte sans effet n'est pas rendue")
        XCTAssertTrue(door.contains("symbol: ComposerDrawerTab.stickers.systemImage"),
                      "même glyphe que l'onglet Stickers du panneau — pas un smiley")
        let ladder = try appSource("Meeshy/Features/Main/Components/ComposerAttachmentLadder.swift")
        XCTAssertTrue(ladder.contains("case .stickers: return \"rectangle.portrait.on.rectangle.portrait.angled\""))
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

    func test_stickerSendPath_staysWithinItsBudget() throws {
        let sticker = try appSource("Meeshy/Features/Main/Views/ConversationView+Sticker.swift")
        XCTAssertLessThanOrEqual(sticker.components(separatedBy: .newlines).count, 300,
                                 "le chemin d'envoi d'un sticker tient en ≤ 300 lignes — au-delà, on extrait")
        // #22112 — un choix de la feuille devient UN `PendingSticker`, que la
        // porte du haut envoie et que le tiroir pose dans la zone : chaque
        // famille garde son chemin, dans `ConversationStickerPayload`.
        for famille in ["case .emoji(let emoji):", "case .library(let item):", "case .template(let gabarit, let slots):",
                        "case .locationTemplate(let lieu, let gabarit):", "case .mee(let mee):",
                        "case .instant(let instant, let slots, let live):", "case .vivant(let vivant, let slots):",
                        "case .packItem(let pack, let item):",
                        "case .catalogue(let pick):"] {
            XCTAssertTrue(sticker.contains(famille), "chaque famille de la palette a son chemin : \(famille)")
        }
        XCTAssertTrue(sticker.contains("sticker: pack.messageSticker(for: item)"),
                      "un sticker de pack part comme un Mee : image de repli + descripteur (#9190)")
        let choix = try appSource("Meeshy/Features/Main/Views/ConversationView+StickerSheet.swift")
        XCTAssertTrue(choix.contains("func sendStickerChoice("),
                      "la porte du haut et le tiroir envoient aussitôt (retour porteur 27)")
    }

    // MARK: - Le rejeu hors-ligne

    func test_outboxDispatcher_replaysStickerOnEveryMessagePath() throws {
        let dispatcher = try appSource("Meeshy/Features/Main/Services/OutboxDispatcher+Messages.swift")
        XCTAssertEqual(occurrences(of: "sticker: item.sticker", in: dispatcher), 3,
                       "audio socket, média socket et REST : les trois rejeux portent `item.sticker`")
    }
}
