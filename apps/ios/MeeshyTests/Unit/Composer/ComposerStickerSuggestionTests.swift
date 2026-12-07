import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **Loi 11 de la barre de saisie** (#22485, retour porteur #22767) : à droite
/// du champ, UN sticker — tiré du texte en cours, sinon le plus récent, sinon
/// le premier du catalogue. Calculé sur l'appareil, sans aucun appel réseau.
@MainActor
final class ComposerStickerSuggestionTests: XCTestCase {

    private func sticker(_ id: String, _ emoji: String) -> MeeSticker {
        MeeSticker(id: id, tab: .mee, intent: .fete, title: id, emoji: emoji, animated: false)
    }

    private var catalog: [MeeSticker] { [sticker("coucou", "👋"), sticker("gateau", "🎂"), sticker("rose", "🌹"), sticker("part", "🍰")] }

    private func pick(_ text: String, recents: [StickerUsageEntry] = []) -> ComposerStickerSuggestion.Pick? {
        ComposerStickerSuggestion.pick(reading: ComposerTextReading(text: text), recents: recents, catalog: catalog)
    }

    func test_pick_texteAnniversaire_rendLeGateau() {
        XCTAssertEqual(pick("Bon anniversaire Awa !")?.sticker.id, "gateau")
    }

    /// L'état « tiré du texte » se distingue de « le plus récent » : la case
    /// porte la bordure d'accent (écran 9), et le panneau s'ouvre sur « Suggérés ».
    func test_pick_texteAnniversaire_origineLeMotDuTexte_avecSesAccents() {
        XCTAssertEqual(pick("Bon anniversaire Awa !")?.origin, .text(word: "anniversaire"))
        XCTAssertEqual(pick("un beau gâteau")?.origin, .text(word: "gâteau"))
        XCTAssertEqual(pick("un beau gâteau")?.fromText, true)
    }

    func test_pick_leDernierMotGagne() {
        XCTAssertEqual(pick("un gâteau et des fleurs")?.sticker.id, "rose")
    }

    func test_pick_auRepos_rendLePlusRecent_sansBordure() {
        let recents = [StickerUsageEntry.emoji("🔥"), StickerUsageEntry(kind: .mee, value: "rose")]
        let picked = pick("", recents: recents)
        XCTAssertEqual(picked?.sticker.id, "rose")
        XCTAssertEqual(picked?.origin, .recent)
        XCTAssertEqual(picked?.fromText, false)
    }

    func test_pick_texteSansCorrespondance_rendLePlusRecent() {
        XCTAssertEqual(pick("xqzw", recents: [StickerUsageEntry(kind: .mee, value: "gateau")])?.origin, .recent)
    }

    func test_pick_sansRecentNiCorrespondance_rendLePremierDuCatalogue() {
        let picked = pick("")
        XCTAssertEqual(picked?.sticker.id, "coucou")
        XCTAssertEqual(picked?.origin, .catalog)
    }

    func test_pick_recentSorti_duCatalogue_estIgnore() {
        XCTAssertEqual(pick("", recents: [StickerUsageEntry(kind: .mee, value: "disparu")])?.sticker.id, "coucou")
    }

    func test_pick_catalogueVide_rendNil() {
        XCTAssertNil(ComposerStickerSuggestion.pick(reading: ComposerTextReading(text: "anniversaire"), recents: [], catalog: []))
    }

    /// Le vrai catalogue Mee porte un gâteau : l'écran 9 de la planche.
    func test_pick_catalogueReel_anniversaire_rendUnGateau() {
        let picked = ComposerStickerSuggestion.pick(reading: ComposerTextReading(text: "Bon anniv, joyeux anniversaire"),
                                                    recents: [], catalog: MeeStickerCatalog.all)
        XCTAssertEqual(picked?.sticker.emoji, "🎂")
    }

    // MARK: - Qui montre le sticker, hôte par hôte

    func test_isOffered_conversationNominale_oui() {
        let drawer = ConversationStickerDestination.drawer(offersVisualMedia: true) { _ in }
        XCTAssertTrue(ComposerStickerSuggestion.isOffered(showsAttachment: true, servesStickers: drawer != nil, isEditing: false))
    }

    func test_isOffered_conversationChiffreeSansMediaVisuel_non() {
        let drawer = ConversationStickerDestination.drawer(offersVisualMedia: false) { _ in }
        XCTAssertNil(drawer)
        XCTAssertFalse(ComposerStickerSuggestion.isOffered(showsAttachment: true, servesStickers: drawer != nil, isEditing: false))
    }

    func test_isOffered_edition_non() {
        XCTAssertFalse(ComposerStickerSuggestion.isOffered(showsAttachment: true, servesStickers: true, isEditing: true),
                       "on ne joint pas de sticker à un message qu'on modifie")
    }

    func test_isOffered_hoteSansOngletStickers_non() {
        XCTAssertFalse(ComposerStickerSuggestion.isOffered(showsAttachment: true, servesStickers: false, isEditing: false))
    }

    func test_isOffered_hoteSansPanneauDAjout_non() {
        XCTAssertFalse(ComposerStickerSuggestion.isOffered(showsAttachment: false, servesStickers: true, isEditing: false))
    }

    /// Le libellé lu ne dépend d'aucun titre écrit en français : il passe par l'emoji, que VoiceOver lit dans la langue de l'appareil.
    func test_accessibilityLabel_neCiteJamaisLeTitreFrancais() {
        let gateau = MeeSticker(id: "mee-gateau", tab: .mee, intent: .fete, title: "Mon gâteau", emoji: "🎂", animated: true)
        let label = ComposerSuggestedStickerButton.accessibilityLabel(for: gateau)
        XCTAssertFalse(label.contains("Mon gâteau"))
        XCTAssertTrue(label.contains("🎂"))
    }

    // MARK: - Le texte se lit une fois par valeur

    func test_memo_memeTexte_neRelitPas() {
        let memo = ComposerTextReadingMemo()
        let first = memo.reading(for: "joyeux anniversaire")
        let second = memo.reading(for: "joyeux anniversaire")
        XCTAssertEqual(first, second)
        XCTAssertEqual(memo.computations, 1)
        _ = memo.reading(for: "joyeux anniversaire !")
        XCTAssertEqual(memo.computations, 2)
    }
}
