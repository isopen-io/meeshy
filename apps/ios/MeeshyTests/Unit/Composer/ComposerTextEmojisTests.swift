import XCTest
@testable import Meeshy
import MeeshyUI

/// **Loi 9 de la barre de saisie** (#22483) : pendant la saisie, la bande
/// au-dessus du champ propose une dizaine d'emojis tirés du texte, sinon les
/// plus récents ; toucher un emoji l'insère au curseur.
final class ComposerTextEmojisTests: XCTestCase {

    private let recents = ["😂", "❤️", "👍"]

    /// La rangée OUVERTE sur un champ vide sert les habituels (la décision de l'ouvrir est `band`).
    func test_suggestions_blankField_servesTheUsualRow() {
        XCTAssertEqual(ComposerTextEmojis.suggestions(for: "   ", recents: recents, defaults: ["🔥"]), ["😂", "❤️", "👍", "🔥"])
    }

    /// Retour porteur du 2026-12-18, qui retourne le 12 : AU REPOS, la rangée ne paraît pas. Elle vient
    /// quand on touche l'icône emoji, ou quand un mot du texte appelle un emoji.
    func test_band_atRest_isEmpty() {
        XCTAssertEqual(ComposerTextEmojis.band(reading: ComposerTextReading(text: ""), railOpen: false,
                                               recents: recents, defaults: ["🔥"]), [])
        XCTAssertEqual(ComposerTextEmojis.band(reading: ComposerTextReading(text: "xqzw"), railOpen: false,
                                               recents: recents, defaults: ["🔥"]), [], "un texte sans mot à emoji ne l'appelle pas")
    }

    func test_band_iconTouched_servesTheUsualRow() {
        XCTAssertEqual(ComposerTextEmojis.band(reading: ComposerTextReading(text: ""), railOpen: true,
                                               recents: recents, defaults: ["🔥"]), ["😂", "❤️", "👍", "🔥"])
    }

    func test_band_aWordCallingAnEmoji_bringsTheRow_itsEmojiFirst() {
        let band = ComposerTextEmojis.band(reading: ComposerTextReading(text: "un gâteau"), railOpen: false,
                                           recents: recents, defaults: [])
        XCTAssertEqual(band.first, "🍰")
        XCTAssertTrue(band.contains("😂"), "la rangée appelée porte aussi les habituels")
    }

    func test_fieldBand_readsTheBandLaw_andTheBarPassesTheIcon() throws {
        let band = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerFieldBand.swift"))
        XCTAssertTrue(band.contains("ComposerTextEmojis.band(reading: reading, railOpen: railOpen"))
        let layout = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift"))
        XCTAssertTrue(layout.contains("railOpen: oneLine.emojiRail"))
    }

    func test_bandOccupant_atRest_showsTheEmojis_untilEffectsOpen() {
        let rest = ComposerTextEmojis.suggestions(for: "", recents: recents, defaults: [])
        XCTAssertEqual(ComposerFieldBandOccupant.resolve(recording: false, panelOpen: false, optionsOpen: false, mentionsOpen: false,
                                                         noticeShowing: false, textEmojis: rest), .textEmojis(rest))
        XCTAssertEqual(ComposerFieldBandOccupant.resolve(recording: false, panelOpen: false, optionsOpen: true, mentionsOpen: false,
                                                         noticeShowing: false, textEmojis: rest), .toolOptions)
    }

    /// Les emojis aux extrémités ne touchent pas les coins arrondis de la plaque.
    func test_emojiRow_keepsClearOfTheRoundedCorners() {
        XCTAssertGreaterThanOrEqual(ComposerFieldBandEmojiRow.edgeInset, MeeshyRadius.xxl / 2 + MeeshySpacing.sm)
    }

    func test_unMotFrancais_trouveSonEmoji() {
        let emojis = ComposerTextEmojis.suggestions(for: "Joyeux anniversaire", recents: recents, defaults: [])
        XCTAssertEqual(emojis.first, "🎂")
    }

    /// Le Prisme s'applique à tout : la table parle les sept langues.
    func test_lesSeptLangues_trouventLeGateau() {
        ["gâteau", "cake", "pastel", "Kuchen", "torta", "bolo", "كعكة"].forEach { word in
            XCTAssertTrue(ComposerTextEmojis.suggestions(for: word, recents: [], defaults: []).contains("🍰"), word)
        }
    }

    func test_accentsEtMajuscules_indifferents() {
        XCTAssertEqual(ComposerTextEmojis.suggestions(for: "GÂTEAU", recents: [], defaults: []).first, "🍰")
    }

    func test_lePluriel_trouveLeSingulier() {
        XCTAssertTrue(ComposerTextEmojis.suggestions(for: "des fleurs", recents: [], defaults: []).contains("🌹"))
    }

    /// Le dernier mot tapé ou dicté passe en premier.
    func test_leDernierMot_passeEnPremier() {
        let emojis = ComposerTextEmojis.suggestions(for: "pizza puis café", recents: [], defaults: [])
        XCTAssertEqual(emojis.first, "☕")
        XCTAssertTrue(emojis.contains("🍕"))
    }

    /// Les noms Unicode couvrent ce que la table ne nomme pas (anglais).
    func test_lesNomsUnicode_completentLaTable() {
        XCTAssertTrue(ComposerTextEmojis.suggestions(for: "a penguin", recents: [], defaults: []).contains("🐧"))
    }

    func test_sansCorrespondance_lesRecents() {
        XCTAssertEqual(ComposerTextEmojis.suggestions(for: "xqzw", recents: recents, defaults: ["🔥"]), ["😂", "❤️", "👍", "🔥"])
    }

    /// Écran 2 de la planche : au repli, une rangée défilable d'une dizaine —
    /// les récents d'abord, complétés par la rangée de tous les jours.
    func test_sansCorrespondance_peuDeRecents_laRangeeEstPleine() {
        let emojis = ComposerTextEmojis.suggestions(for: "xqzw", recents: recents,
                                                    defaults: ComposerTextEmojis.everyday)
        XCTAssertEqual(emojis.count, ComposerTextEmojis.limit)
        XCTAssertEqual(Array(emojis.prefix(3)), recents)
        XCTAssertEqual(Set(emojis).count, emojis.count)
    }

    func test_auPlusUneDizaineTireeDuTexte_sansDoublon() {
        let text = "fête bravo anniversaire gâteau amour bisou merci photo plage soleil musique café pizza"
        let emojis = ComposerTextEmojis.suggestions(for: text, recents: [], defaults: [])
        XCTAssertEqual(emojis.count, ComposerTextEmojis.limit)
        XCTAssertEqual(Set(emojis).count, emojis.count)
    }

    // MARK: - Retour porteur du 2026-12-07 (#22767) : concaténer, jamais remplacer

    /// Les emojis du texte passent EN TÊTE, puis la rangée habituelle suit, entière.
    func test_suggestions_texteAvecCorrespondance_emojisDuTexteEnTetePuisLesHabituels() {
        let emojis = ComposerTextEmojis.suggestions(for: "joyeux anniversaire", recents: recents,
                                                    defaults: ComposerTextEmojis.everyday)
        let contextual = ComposerTextEmojis.contextual(for: "joyeux anniversaire")
        let usual = ComposerTextEmojis.suggestions(for: "xqzw", recents: recents, defaults: ComposerTextEmojis.everyday)
        XCTAssertEqual(emojis.first, "🎂")
        XCTAssertTrue(emojis.contains("🎉"))
        XCTAssertEqual(Array(emojis.prefix(contextual.count)), contextual, "ceux du texte d'abord")
        XCTAssertEqual(Array(emojis.dropFirst(contextual.count)), usual.filter { !contextual.contains($0) },
                       "puis les habituels, jamais remplacés")
    }

    /// Le témoin du porteur, mot pour mot : « joyeux anniversaire » ⇒ 🎂 🎉 en tête.
    func test_suggestions_joyeuxAnniversaire_gateauPuisFeteEnTete() {
        let emojis = ComposerTextEmojis.suggestions(for: "joyeux anniversaire", recents: recents,
                                                    defaults: ComposerTextEmojis.everyday)
        XCTAssertEqual(Array(emojis.prefix(2)), ["🎂", "🎉"])
    }

    /// « joyeux » est un mot générique (joyeux Noël, joyeuse fête) : seul, il n'appelle pas la fête.
    func test_contextual_joyeuxSeul_nAppellePasLaFete() {
        XCTAssertFalse(ComposerTextEmojis.contextual(for: "joyeux").contains("🎉"))
    }

    /// La bande : au plus `limit` emojis du texte, puis au plus `limit` habituels.
    func test_suggestions_bornee_aDeuxFoisLaLimite() {
        let text = "fête bravo anniversaire gâteau amour bisou merci photo plage soleil musique café pizza"
        let emojis = ComposerTextEmojis.suggestions(for: text, recents: [], defaults: ComposerTextEmojis.everyday)
        XCTAssertLessThanOrEqual(emojis.count, ComposerTextEmojis.bandLimit)
        XCTAssertEqual(ComposerTextEmojis.bandLimit, 2 * ComposerTextEmojis.limit)
    }

    /// La lecture garde le mot tel qu'écrit, accents compris : c'est lui que le panneau cite.
    func test_reading_gardeLeMotOriginal() {
        let reading = ComposerTextReading(text: "Un GÂTEAU !")
        XCTAssertEqual(reading.cues.first?.word, "GÂTEAU")
        XCTAssertEqual(reading.emojis.first, "🍰")
        XCTAssertTrue(ComposerTextReading(text: "   ").isBlank)
    }

    func test_suggestions_emojiDuTexteDejaHabituel_nApparaitQuUneFois() {
        let emojis = ComposerTextEmojis.suggestions(for: "joyeux anniversaire", recents: ["🎂", "😂"],
                                                    defaults: ComposerTextEmojis.everyday)
        XCTAssertEqual(emojis.filter { $0 == "🎂" }.count, 1)
        XCTAssertEqual(emojis.first, "🎂")
        XCTAssertEqual(Set(emojis).count, emojis.count)
    }

    // MARK: - La bande : une seule chose à la fois

    /// Décision 2 du 2026-12-07 : mentions > détail de protection > emojis du texte.
    func test_priorite_mentionsAvantDetailAvantEmojis() {
        func resolve(mentions: Bool, notice: Bool, emojis: [String]) -> ComposerFieldBandOccupant {
            .resolve(recording: false, panelOpen: false, optionsOpen: false, mentionsOpen: mentions, noticeShowing: notice, textEmojis: emojis)
        }
        XCTAssertEqual(resolve(mentions: true, notice: true, emojis: ["🎂"]), .mentions)
        XCTAssertEqual(resolve(mentions: false, notice: true, emojis: ["🎂"]), .protectionNotice)
        XCTAssertEqual(resolve(mentions: false, notice: false, emojis: ["🎂"]), .textEmojis(["🎂"]))
        XCTAssertEqual(resolve(mentions: false, notice: false, emojis: []), .empty)
    }

    // MARK: - L'insertion au curseur

    func test_insertion_auCurseur() {
        let result = ComposerCaretInsertion.insert("🎂", into: "Bon anniv", replacing: (start: 3, end: 3))
        XCTAssertEqual(result.text, "Bon🎂 anniv")
        XCTAssertEqual(result.caret, 4)
    }

    func test_insertion_remplaceLaSelection() {
        let result = ComposerCaretInsertion.insert("❤️", into: "je t'aime fort", replacing: (start: 5, end: 9))
        XCTAssertEqual(result.text, "je t'❤️ fort")
    }

    func test_insertion_sansCurseurConnu_aLaFin() {
        let result = ComposerCaretInsertion.insert("🎉", into: "Bravo", replacing: nil)
        XCTAssertEqual(result.text, "Bravo🎉")
        XCTAssertEqual(result.caret, 6)
    }

    func test_insertion_bornesHorsTexte_restentDansLeTexte() {
        XCTAssertEqual(ComposerCaretInsertion.insert("👍", into: "ok", replacing: (start: 9, end: 12)).text, "ok👍")
    }

    /// Économie d'énergie et « Réduire les animations » réduisent l'entrée à un
    /// fondu, sans mouvement (#22692, lois 9 et 12).
    func test_laBande_seReduitAUnFondu_sousReductionOuEconomie() throws {
        let iosRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let source = try String(contentsOf: iosRoot.appendingPathComponent("Meeshy/Features/Main/Components/ComposerFieldBand.swift"),
                                encoding: .utf8)
        XCTAssertTrue(source.contains("reduceMotion || ProcessInfo.processInfo.isLowPowerModeEnabled"))
        XCTAssertTrue(source.contains("still ? .opacity"))
    }

    // MARK: - Décision 20 : la rangée au repos, selon l'hôte

    func test_resolve_hostOverMedia_atRest_bandStaysEmpty() {
        XCTAssertEqual(ComposerFieldBandOccupant.resolve(recording: false, panelOpen: false, optionsOpen: false, mentionsOpen: false,
                                                         noticeShowing: false, textEmojis: ["😂"],
                                                         emojisAtRest: false, engaged: false), .empty)
    }

    func test_resolve_hostOverMedia_engaged_showsTheEmojis() {
        XCTAssertEqual(ComposerFieldBandOccupant.resolve(recording: false, panelOpen: false, optionsOpen: false, mentionsOpen: false,
                                                         noticeShowing: false, textEmojis: ["😂"],
                                                         emojisAtRest: false, engaged: true), .textEmojis(["😂"]))
    }

    func test_resolve_hostOverMedia_atRest_stillShowsAnArmedProtection() {
        XCTAssertEqual(ComposerFieldBandOccupant.resolve(recording: false, panelOpen: false, optionsOpen: false, mentionsOpen: false,
                                                         noticeShowing: true, textEmojis: ["😂"],
                                                         emojisAtRest: false, engaged: false), .protectionNotice)
    }

    /// Story et réponse à un média passent `emojiBandAtRest: false`.
    func test_hostsOverMedia_declareNoEmojiRowAtRest() throws {
        for path in ["Meeshy/Features/Stories/Views/StoryViewerView+CanvasComposerBar.swift",
                     "Meeshy/Features/Main/Views/MediaReplyComposerBar.swift"] {
            XCTAssertTrue(AppSourceGuard.stripComments(try AppSourceGuard.unit(path)).contains("emojiBandAtRest: false"), path)
        }
    }

    /// Recette 1 : « merci bravo » sortait 😡 en deuxième place — « bravo » (« en colère » en portugais du Brésil)
    /// était rangé sous la colère ; en français, anglais, italien et espagnol, c'est une félicitation.
    func test_contextual_bravo_congratulates_neverAngers() {
        let emojis = ComposerTextEmojis.contextual(for: "merci bravo")
        XCTAssertEqual(emojis.first, "🎉")
        XCTAssertFalse(emojis.contains("😡"), "\(emojis)")
    }

    /// Retour porteur du 2026-12-18 : les rangées d'infos de la bande — mentions, durées de l'éphémère —
    /// se fondent à leurs bords comme les emojis, par le MÊME fondu.
    func test_everyBandRail_fadesAtItsEdges_likeTheEmojis() throws {
        for path in ["Meeshy/Features/Main/Components/ComposerFieldBand.swift",
                     "Meeshy/Features/Main/Components/ComposerMentionBand.swift",
                     "Meeshy/Features/Main/Components/UniversalComposerBar+Protections.swift"] {
            let source = AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
            XCTAssertTrue(source.contains(".mask(ComposerFieldBandEmojiRow.edgeFade)"), path)
            XCTAssertTrue(source.contains(".padding(.horizontal, ComposerFieldBandEmojiRow.edgeInset)"), path)
        }
    }
}
