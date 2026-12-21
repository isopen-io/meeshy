import XCTest
@testable import Meeshy

final class MediaSaveLabelGuardTests: XCTestCase {
    private func sourceWithoutComments(_ path: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent(path)
        let raw = try String(contentsOf: url, encoding: .utf8)
        return raw
            .replacingOccurrences(of: #"//[^\n]*"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"/\*[\s\S]*?\*/"#, with: "", options: .regularExpression)
    }

    func test_reelFeedCard_saveMediaMenuItem_usesSauvegarderLabel() throws {
        let source = try sourceWithoutComments("Meeshy/Features/Main/Views/ReelFeedCard.swift")
        XCTAssertTrue(source.contains(#"String(localized: "feed.reel.save_media", defaultValue: "Sauvegarder", bundle: .main)"#),
            "Le téléchargement média du menu « … » de ReelFeedCard doit afficher « Sauvegarder », distinct du bookmark « Enregistrer »")
        XCTAssertTrue(source.contains(#"String(localized: "feed.post.save", defaultValue: "Enregistrer", bundle: .main)"#),
            "Le bouton bookmark dédié de la rail (actionsRow) doit rester « Enregistrer »")
    }

    func test_reelsPlayerView_saveMediaMenuItem_usesSauvegarderLabel() throws {
        // #6693 — le rail d'actions, son menu « … » et son bouton bookmark ont quitté
        // l'hôte pour `ReelsPlayerView+ActionRail.swift`. Les deux fichiers sont lus
        // ENSEMBLE, comme `FeedPostCard` au #4078 : sur l'hôte seul, la garde ne
        // verrait plus aucune des deux étiquettes qu'elle oppose.
        let source = try sourceWithoutComments("Meeshy/Features/Main/Views/ReelsPlayerView.swift")
            + sourceWithoutComments("Meeshy/Features/Main/Views/ReelsPlayerView+ActionRail.swift")
        XCTAssertTrue(source.contains(#"String(localized: "feed.reel.save_media", defaultValue: "Sauvegarder", bundle: .main)"#),
            "Le téléchargement média du menu « … » du lecteur plein écran doit afficher « Sauvegarder »")
        XCTAssertTrue(source.contains(#"String(localized: "reels.action.bookmark", defaultValue: "Enregistrer", bundle: .main)"#),
            "Le bouton bookmark dédié de la rail (ReelActionRail) doit rester « Enregistrer »")
    }

    func test_feedPostCard_saveMenuItem_usesDynamicLabelByMediaPresence() throws {
        // #4078 — le menu « … » a suivi la rangée auteur dans l'extension ; le
        // bouton bookmark dédié de `actionsBar` est resté chez l'hôte. Les deux
        // moitiés sont donc lues ENSEMBLE : sur un seul fichier, la garde
        // n'aurait plus vu qu'une des deux étiquettes qu'elle oppose.
        // #21859 — le ⋯ ne garde que « Sauvegarder » le média ; « Enregistrer »
        // n'a plus qu'une place, le marque-page de la rangée d'actions.
        let source = try sourceWithoutComments("Meeshy/Features/Main/Views/FeedPostCard.swift")
            + sourceWithoutComments("Meeshy/Features/Main/Views/FeedPostCard+Header.swift")
        XCTAssertTrue(source.contains(#"PostSaveAction.route(for: post, coordinator: mediaSaveCoordinator) != .unavailable"#),
            "#9681 — la branche « Sauvegarder » du menu de FeedPostCard est conditionnée par la règle UNIQUE PostSaveRoute")
        XCTAssertTrue(source.contains(#"String(localized: "feed.reel.save_media", defaultValue: "Sauvegarder", bundle: .main)"#),
            "Quand la branche média est active, le menu « … » de FeedPostCard doit afficher « Sauvegarder »")
        XCTAssertFalse(source.contains(#"String(localized: "feed.post.save", defaultValue: "Enregistrer", bundle: .main)"#),
            "Le ⋯ de la carte ne redit pas le marque-page de la rangée (#21859)")
        let bar = try sourceWithoutComments("Meeshy/Features/Main/Views/FeedPostActionsBar.swift")
        XCTAssertTrue(bar.contains(#"String(localized: "feed.post.save", defaultValue: "Enregistrer", bundle: .main)"#),
            "Le bouton dédié de la rangée reste « Enregistrer »")
    }

    func test_postDetailView_saveMenuItem_usesDynamicLabelByMediaPresence() throws {
        let source = try sourceWithoutComments("Meeshy/Features/Main/Views/PostDetailView.swift")
            + sourceWithoutComments("Meeshy/Features/Main/Views/PostDetailView+Actions.swift")
        XCTAssertTrue(source.contains(#"PostSaveAction.route(for: $0, coordinator: mediaSaveCoordinator) != .unavailable"#),
            "#9681 — la branche « Sauvegarder » du menu de PostDetailView est conditionnée par la règle UNIQUE PostSaveRoute")
        XCTAssertTrue(source.contains(#"String(localized: "feed.reel.save_media", defaultValue: "Sauvegarder", bundle: .main)"#),
            "Quand la branche média est active, le menu « … » de PostDetailView doit afficher « Sauvegarder »")
        XCTAssertTrue(source.contains(#"String(localized: "a11y.post.bookmark_add", defaultValue: "Ajouter aux favoris", bundle: .main)"#),
            "Le bouton bookmark dédié de la barre d'action (hors menu), sur ses propres clés a11y.post.bookmark_*, ne doit pas être touché")
    }
}
