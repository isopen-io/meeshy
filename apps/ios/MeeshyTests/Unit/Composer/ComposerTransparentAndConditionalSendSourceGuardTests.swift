import XCTest

/// Garde de forme pour #3920 : la barre de composition est transparente ; le
/// bouton d'envoi a quitté la barre (retour porteur 10 du 2026-12-07).
///
/// Directive porteur (2026-08-26) : « La barre de composition doit être
/// principalement transparent sans fond et le bouton envoyer ne doit
/// apparaitre que lorsqu'on a quelque chose à envoyer uniquement ».
///
/// Résolution de la tension avec la directive du 2026-05-28 (bug « on ne voit
/// pas le bouton envoyer ») : le bouton reste MONTÉ (le slot ne s'effondre
/// pas, pas de saut de layout) mais devient réellement INVISIBLE (opacité 0,
/// pas 0.4) tant qu'il n'y a rien à envoyer — l'affordance disparaît des yeux
/// de l'utilisateur sans réintroduire le trou visuel du 2026-05-28.
final class ComposerTransparentAndConditionalSendSourceGuardTests: XCTestCase {

    private static let composerPath = "Meeshy/Features/Main/Components/UniversalComposerBar.swift"
    /// Le dock du composeur a quitté `ConversationView.swift` (cohésion) : l'hôte du composer vit ici.
    private static let composerDockPath = "Meeshy/Features/Main/Views/ConversationView+ComposerDock.swift"

    // MARK: - Plus de bouton d'envoi : la touche Retour envoie (retour porteur 10, 2026-12-07)

    func test_bar_hasNoSendButton_theReturnKeySendsAlways() throws {
        let source = try Self.strippedSource(at: Self.composerPath)
        XCTAssertFalse(source.contains("var actionButton"), "plus d'emplacement d'envoi à droite du champ")
        XCTAssertFalse(source.contains("var sendButton"), "plus de bouton d'envoi dans la barre")
        XCTAssertFalse(source.contains("paperplane.fill"), "plus aucun avion en papier dans la barre")
        XCTAssertTrue(source.contains(".submitLabel(.send)"), "la touche Retour s'annonce « Envoyer », quelle que soit la longueur")
        XCTAssertFalse(source.contains("exceedsTextStickerLimit"), "aucune borne ne transforme plus Retour en saut de ligne")
    }

    // MARK: - Hôte du composer : plus de fond opaque forcé

    /// Le fond `.ultraThinMaterial` de l'hôte (`ConversationView`) était
    /// appliqué à TOUT le conteneur partagé (composer + panneau de mentions +
    /// clavier emoji) — alors que `mentionSuggestionPanel`, `EmojiKeyboardPanel`,
    /// `closedConversationBanner` et `blockedComposerZone` se dotent CHACUN de
    /// leur propre matériau. Le seul état qui dépendait de ce fond PARTAGÉ était
    /// le composer nu — exactement celui que #3920 veut transparent. Le retirer
    /// ne prive donc aucune sous-vue de sa lisibilité.
    func test_composerHost_noLongerForcesOpaqueBackground() throws {
        let source = try Self.strippedSource(at: Self.composerDockPath)
        guard let anchorRange = source.range(of: ".ignoresSafeArea(.container, edges: .bottom)") else {
            throw GuardIsBlind(description: "Ancre `.ignoresSafeArea(.container, edges: .bottom)` introuvable")
        }
        let windowStart = source.index(anchorRange.lowerBound, offsetBy: -120, limitedBy: source.startIndex) ?? source.startIndex
        let window = String(source[windowStart..<anchorRange.upperBound])
        XCTAssertFalse(
            window.contains("ultraThinMaterial"),
            "l'hôte du composer ne doit plus forcer .ultraThinMaterial sur le conteneur partagé — chaque sous-vue qui en a besoin se dote de son propre matériau (#3920)"
        )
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
    private static func strippedSource(at relativePath: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(relativePath))
    }

}
