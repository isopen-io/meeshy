import XCTest
@testable import Meeshy

/// Garde de forme pour #3927 : le tourbillon (grossit+tourne à l'arrivée,
/// rétrécit+tourne en sens inverse au départ). Le bouton d'envoi a quitté la
/// barre (retour porteur 10 du 2026-12-07) ; le tourbillon porte le sticker
/// suggéré à droite du champ.
final class ComposerTourbillonAndQuickEmojiSourceGuardTests: XCTestCase {

    private static let composerPath = "Meeshy/Features/Main/Components/UniversalComposerBar.swift"

    // MARK: - Le sticker suggéré change en tourbillon (retour porteur 13, 2026-12-07)

    /// Plus de bouton d'envoi (retour porteur 10) : le tourbillon accompagne
    /// désormais le sticker posé à droite du champ quand le texte en appelle
    /// un autre.
    func test_suggestedSticker_swapsInTourbillon() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerSuggestedStickerButton.swift"))
        XCTAssertTrue(source.contains(".transition(.composerTourbillon)"))
        XCTAssertTrue(source.contains(".id(pick.sticker.id)"))
    }

    func test_tourbillonTransition_isAsymmetricWithOppositeRotationSigns() throws {
        let block = try Self.propertyBlock(anchor: "static var composerTourbillon: AnyTransition {", in: Self.tourbillonSource())
        XCTAssertTrue(block.contains(".asymmetric("), "l'apparition et la disparition doivent être des animations DISTINCTES (grossir en tournant / rétrécir en tournant en sens inverse)")
        XCTAssertTrue(block.contains("insertion:"), "insertion manquante")
        XCTAssertTrue(block.contains("removal:"), "removal manquante")
        XCTAssertTrue(
            block.contains("rotation: .degrees(-ComposerSlotMotion.rotationDegrees)"),
            "l'insertion tourne dans un sens (rotation négative), l'amplitude venant de la règle adoucie"
        )
        XCTAssertTrue(
            block.contains("rotation: .degrees(ComposerSlotMotion.rotationDegrees)"),
            "le départ tourne dans l'autre sens"
        )
    }

    /// **Le retour après envoi est ADOUCI** (#7985, directive porteur
    /// 2026-09-25 : « l'effet de retour après l'envoi du message doit être
    /// moins accentué »). Il se rejoue à chaque envoi : il pivote peu, part
    /// d'une taille proche, et son ressort ne rebondit presque pas.
    func test_returnAfterSend_isSoftened() {
        XCTAssertLessThanOrEqual(ComposerSlotMotion.rotationDegrees, 45)
        XCTAssertGreaterThanOrEqual(ComposerSlotMotion.startScale, 0.5)
        XCTAssertGreaterThanOrEqual(ComposerSlotMotion.damping, 0.8)
    }

    func test_tourbillonEffect_scalesRotatesAndFadesTheContent() throws {
        let source = try Self.tourbillonSource()
        guard let structRange = source.range(of: "struct TourbillonEffect: ViewModifier {") else {
            return XCTFail("`TourbillonEffect` introuvable — le tourbillon doit être un ViewModifier réutilisable")
        }
        var depth = 0
        var index = structRange.lowerBound
        while index < source.endIndex {
            if source[index] == "{" { depth += 1 }
            if source[index] == "}" {
                depth -= 1
                if depth == 0 { break }
            }
            index = source.index(after: index)
        }
        let block = String(source[structRange.lowerBound...index])
        XCTAssertTrue(block.contains("scaleEffect"), "le tourbillon doit grossir/rétrécir")
        XCTAssertTrue(block.contains("rotationEffect"), "le tourbillon doit tourner")
        XCTAssertTrue(block.contains("opacity"), "le tourbillon doit s'estomper à l'apparition/disparition")
    }

    // MARK: - Emojis de repli de la bande : source et enregistrement d'usage

    /// #10842 — la rangée sert les DERNIERS émojis utilisés, plus les plus
    /// fréquents : l'historique récent vit À CÔTÉ du compteur des réactions,
    /// dont la sémantique ne change pas.
    func test_quickSendEmojis_sourcesTheRecentHistory() throws {
        let block = try Self.propertyBlock(anchor: "var quickSendEmojis: [String] {")
        XCTAssertTrue(
            block.contains("RecentEmojiHistory.row(history: RecentEmojiStore.load()"),
            "les emojis rapides viennent de l'historique récent (#10842)"
        )
        XCTAssertFalse(block.contains("EmojiUsageTracker.topEmojis"), "plus le compteur de fréquence")
    }

    /// #10842 — « utilisé » = envoyé depuis la rangée, contenu dans un message
    /// composé et envoyé : `handleSend()` est le seul passage de ces deux
    /// envois (l'émoji rapide y passe aussi), il enregistre l'historique AVANT
    /// de rendre la main à l'hôte.
    func test_handleSend_recordsTheEmojisOfTheSentText() throws {
        let source = try Self.strippedSource()
        guard let start = source.range(of: "func handleSend() {"),
              let custom = source.range(of: "if let onCustomSend", range: start.upperBound..<source.endIndex) else {
            return XCTFail("`handleSend()` introuvable")
        }
        let head = String(source[start.upperBound..<custom.lowerBound])
        XCTAssertTrue(head.contains("RecentEmojiStore.record(RecentEmojiHistory.emojis(in: text))"),
                      "l'envoi enregistre les émojis du texte envoyé dans l'historique récent")
    }

    // MARK: - Extraction

    private struct GuardIsBlind: Error, CustomStringConvertible {
        let description: String
    }

    private static func repoRoot() -> URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // Composer
            .deletingLastPathComponent()   // Unit
            .deletingLastPathComponent()   // MeeshyTests
            .deletingLastPathComponent()   // apps/ios
            .deletingLastPathComponent()   // apps
            .deletingLastPathComponent()   // repo root
    }

    /// **L'UNITÉ, jamais le seul fichier-tête.** Le type a été découpé pour
    /// rentrer dans le budget de taille, et les blocs que cette garde ancre ont
    /// suivi dans ses extensions. Une garde de source qui nomme des FICHIERS se
    /// périme au premier fichier ajouté ; une garde qui nomme une UNITÉ survit
    /// au découpage — c'est ce que `AppSourceGuard.unit` fait, par glob sur
    /// `Type+*.swift`.
    private static func strippedSource() throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(composerPath))
    }

    /// Le tourbillon est un type à part (#22484) : la barre ne fait que l'employer.
    private static func tourbillonSource() throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerTourbillon.swift"))
    }

    private static func propertyBlock(anchor: String, in given: String? = nil) throws -> String {
        let source = try given ?? strippedSource()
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
                if depth == 0 {
                    return String(source[anchorRange.lowerBound...index])
                }
            }
            index = source.index(after: index)
        }
        throw GuardIsBlind(description: "Accolade fermante du bloc introuvable pour « \(anchor) »")
    }
}
