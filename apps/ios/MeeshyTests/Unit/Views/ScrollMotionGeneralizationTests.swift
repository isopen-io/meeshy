import XCTest
@testable import Meeshy

/// Directive produit 2026-08-14 : « de manière générale c'est une
/// généralisation à faire sur l'application — lorsqu'on a une vue en
/// mouvement, cacher les boutons d'action ».
///
/// La loi vit dans le SDK (`ScrollMotion`, `packages/MeeshySDK/…/MeeshyUI/
/// Primitives/ScrollMotionVisibility.swift`) et se pose en deux moitiés :
/// une SOURCE publie le mouvement (`.scrollMotionActive`), les BOUTONS s'y
/// abonnent (`.hiddenWhileScrolling()`). Une source sans abonné n'efface rien,
/// un abonné sans source ne revient jamais : là où la loi s'applique, ces
/// témoins exigent les deux moitiés.
///
/// Elle ne s'applique PLUS aux en-têtes « Chats » et « Feed » (directive
/// porteur du 2026-12-18, #24573) : leur titre et leurs boutons restent à
/// demeure, et les témoins de ces trois écrans gardent désormais l'absence
/// des deux moitiés.
@MainActor
final class ScrollMotionGeneralizationTests: XCTestCase {

    private func viewSource(_ name: String) throws -> String {
        try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent()   // Views/
                .deletingLastPathComponent()   // Unit/
                .deletingLastPathComponent()   // MeeshyTests/
                .deletingLastPathComponent()   // ios/
                .appendingPathComponent("Meeshy/Features/Main/Views/\(name)"),
            encoding: .utf8
        )
    }

    /// **La loi se lit sur l'UNITÉ, pas sur un fichier.**
    ///
    /// Les deux moitiés — publier le mouvement, y abonner les boutons — n'ont
    /// aucune raison de vivre dans le même fichier, et depuis le 2026-09-13
    /// elles n'y vivent plus pour la conversation : la grappe a été extraite
    /// dans `ConversationExpandedHeaderBand.swift` (type nominal
    /// `ConversationHeaderActionsCluster`) pour cesser de peser sur la LARGEUR
    /// de la valeur `ConversationView`, cause du débordement de pile à
    /// l'ouverture (#6213 bis). La loi, elle, n'a pas bougé d'un pouce.
    ///
    /// > Un témoin qui lit UN fichier mesure un découpage autant qu'une règle.
    /// > Quand le code déménage, il n'a pas la décence de se taire : il affirme
    /// > que la loi a disparu.
    private func assertWiresBothHalves(
        _ fileName: String,
        sourceExpression: String,
        companions: [String] = [],
        file: StaticString = #filePath,
        line: UInt = #line
    ) throws {
        let source = try ([fileName] + companions)
            .map { try viewSource($0) }
            .joined(separator: "\n")
        let unitName = ([fileName] + companions).joined(separator: " + ")
        XCTAssertTrue(
            source.contains(sourceExpression),
            "\(unitName) doit PUBLIER le mouvement de sa liste (\(sourceExpression))",
            file: file, line: line
        )
        XCTAssertTrue(
            source.contains(".hiddenWhileScrolling()"),
            "\(unitName) doit abonner ses boutons d'action à la loi commune",
            file: file, line: line
        )
    }

    /// Conversation : le vrai signal UIKit (drag / décélération) remonte des
    /// délégués `UIScrollView`, pas d'un offset à débouncer.
    func test_conversationHeader_wiresBothHalvesOfTheLaw() throws {
        // La valeur publiée s'appelle `hidesHeaderActions` DANS le type extrait,
        // et `ConversationView` la lui remet sous son nom d'origine
        // (`hidesHeaderActions: hidesHeaderActionsForScroll`). C'est la CHAÎNE
        // qui est gardée — l'hôte calcule, le type publie — et non l'orthographe
        // d'un seul maillon, qui changerait au prochain déplacement.
        try assertWiresBothHalves(
            "ConversationView.swift",
            sourceExpression: "hidesHeaderActions: hidesHeaderActionsForScroll",
            companions: ["ConversationExpandedHeaderBand.swift"]
        )
        let band = try viewSource("ConversationExpandedHeaderBand.swift")
        XCTAssertTrue(
            band.contains(".scrollMotionActive(hidesHeaderActions)"),
            "Le type nominal du header doit publier le mouvement à la loi commune."
        )
    }

    /// **Les en-têtes « Chats » et « Feed » sont SORTIS de la loi** (directive
    /// porteur du 2026-12-18, #24573) : « la barre header où on lit Chats et
    /// Feeds avec les boutons à droite doit toujours rester visible ».
    ///
    /// Ces trois témoins exigeaient que chacun de ces en-têtes publie le
    /// mouvement de sa liste ET y abonne ses boutons. Ils ont été RETOURNÉS,
    /// pas supprimés : ils gardent maintenant l'inverse, et la moitié qui reste
    /// vraie — l'offset vient du relais.
    ///
    /// La loi commune, elle, vit toujours : l'en-tête d'une CONVERSATION
    /// l'applique (témoin ci-dessus), et un abonné reposé ici par habitude
    /// referait disparaître les boutons que la directive veut à demeure.
    private func assertHeaderActionsNeverHide(
        _ fileName: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) throws {
        let source = try viewSource(fileName)
        XCTAssertFalse(
            source.contains(".hiddenWhileScrolling()"),
            "\(fileName) : les boutons de l'en-tête restent visibles pendant le défilement (#24573).",
            file: file, line: line
        )
        XCTAssertFalse(
            source.contains(".scrollMotionActive("),
            "\(fileName) : un en-tête dont rien ne se cache n'a pas de mouvement à publier — " +
            "une source sans abonné attend le prochain abonné posé par habitude.",
            file: file, line: line
        )
    }

    /// Liste de conversations : le relais porte l'offset jusqu'à l'en-tête, qui
    /// s'en sert pour se replier et poser la bande — jamais pour cacher.
    func test_conversationListHeader_keepsItsActionsWhileScrolling() throws {
        try assertHeaderActionsNeverHide("ConversationListView+HeaderOverlay.swift")
        let overlay = try viewSource("ConversationListView+HeaderOverlay.swift")
        XCTAssertTrue(
            overlay.contains("scrollOffset: scrollRelay.offset"),
            "L'en-tête de la liste se replie sur l'offset du RELAIS."
        )
    }

    /// Fil (iPad) : même montage que la liste depuis #6226 — l'offset arrive
    /// par le `ScrollOffsetReader` du relais.
    func test_feedHeader_keepsItsActionsWhileScrolling() throws {
        try assertHeaderActionsNeverHide("FeedView.swift")
        let feed = try viewSource("FeedView.swift")
        XCTAssertTrue(
            feed.contains("ScrollOffsetReader(relay: scrollRelay)"),
            "L'offset de l'en-tête du fil doit venir du RELAIS, pas d'un `@State` de la racine (#6226)."
        )
    }

    /// Fil de l'iPhone (`ThemedFeedOverlay`) : le plus défilé de l'app, et le
    /// même relais que son jumeau iPad.
    func test_iPhoneFeedHeader_keepsItsActionsWhileScrolling() throws {
        try assertHeaderActionsNeverHide("RootViewComponents.swift")
        let overlay = try viewSource("RootViewComponents.swift")
        XCTAssertTrue(
            overlay.contains("ScrollOffsetReader(relay: scrollRelay)"),
            "L'offset de l'en-tête du fil iPhone doit venir du RELAIS (#6226)."
        )
    }
}
