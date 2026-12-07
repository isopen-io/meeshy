import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **Loi 11 de la barre de saisie** (#22485, retour porteur #22767) : à droite
/// du champ, UN sticker — tiré du texte en cours, sinon le plus récent, sinon
/// le premier du catalogue. Calculé sur l'appareil, sans aucun appel réseau.
final class ComposerStickerSuggestionTests: XCTestCase {

    private func sticker(_ id: String, _ emoji: String) -> MeeSticker {
        MeeSticker(id: id, tab: .mee, intent: .fete, title: id, emoji: emoji, animated: false)
    }

    private var catalog: [MeeSticker] { [sticker("coucou", "👋"), sticker("gateau", "🎂"), sticker("rose", "🌹")] }

    func test_pick_texteAnniversaire_rendLeGateau() {
        let picked = ComposerStickerSuggestion.pick(text: "Bon anniversaire Awa !", recents: [], catalog: catalog)
        XCTAssertEqual(picked?.id, "gateau")
    }

    func test_pick_leDernierMotGagne() {
        let picked = ComposerStickerSuggestion.pick(text: "un gâteau et des fleurs", recents: [], catalog: catalog)
        XCTAssertEqual(picked?.id, "rose")
    }

    func test_pick_auRepos_rendLePlusRecent() {
        let recents = [StickerUsageEntry.emoji("🔥"), StickerUsageEntry(kind: .mee, value: "rose")]
        XCTAssertEqual(ComposerStickerSuggestion.pick(text: "", recents: recents, catalog: catalog)?.id, "rose")
    }

    func test_pick_texteSansCorrespondance_rendLePlusRecent() {
        let recents = [StickerUsageEntry(kind: .mee, value: "gateau")]
        XCTAssertEqual(ComposerStickerSuggestion.pick(text: "xqzw", recents: recents, catalog: catalog)?.id, "gateau")
    }

    func test_pick_sansRecentNiCorrespondance_rendLePremierDuCatalogue() {
        XCTAssertEqual(ComposerStickerSuggestion.pick(text: "", recents: [], catalog: catalog)?.id, "coucou")
    }

    func test_pick_recentSorti_duCatalogue_estIgnore() {
        let recents = [StickerUsageEntry(kind: .mee, value: "disparu")]
        XCTAssertEqual(ComposerStickerSuggestion.pick(text: "", recents: recents, catalog: catalog)?.id, "coucou")
    }

    func test_pick_catalogueVide_rendNil() {
        XCTAssertNil(ComposerStickerSuggestion.pick(text: "anniversaire", recents: [], catalog: []))
    }

    /// Le vrai catalogue Mee porte un gâteau : l'écran 9 de la planche.
    func test_pick_catalogueReel_anniversaire_rendUnGateau() {
        XCTAssertEqual(ComposerStickerSuggestion.pick(text: "Bon anniv, joyeux anniversaire", recents: [],
                                                      catalog: MeeStickerCatalog.all)?.emoji, "🎂")
    }
}
