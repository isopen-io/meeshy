import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **Loi 10 de la barre de saisie** (#22484) : le (@) se pose dans le champ,
/// et les personnes à mentionner s'affichent en chips dans la bande au-dessus
/// du champ — elles y passent avant les emojis et le détail d'une protection.
final class ComposerMentionBandTests: XCTestCase {

    private func source(_ path: String) throws -> String {
        let iosRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: iosRoot.appendingPathComponent(path), encoding: .utf8)
    }

    private func occupant(recording: Bool = false, panel: Bool = false, options: Bool = false, mentions: Bool = false,
                          notice: Bool = false, emojis: [String] = []) -> ComposerFieldBandOccupant {
        .resolve(recording: recording, panelOpen: panel, optionsOpen: options, mentionsOpen: mentions, noticeShowing: notice, textEmojis: emojis)
    }

    func test_mentionsOuvertes_prennentLaBande() {
        XCTAssertEqual(occupant(mentions: true, emojis: ["🎂"]), .mentions)
        XCTAssertEqual(occupant(mentions: true), .mentions)
    }

    // MARK: - Une seule bande, arbitrée (décision du 2026-12-07, #22692)

    func test_resolve_optionsOuvertes_passentAvantTout() {
        XCTAssertEqual(occupant(options: true, mentions: true, notice: true, emojis: ["🎂"]), .toolOptions)
    }

    func test_resolve_mentions_passentAvantLeDetailEtLesEmojis() {
        XCTAssertEqual(occupant(mentions: true, notice: true, emojis: ["🎂"]), .mentions)
    }

    /// #22708 : un hôte qui montre SA liste de mentions au-dessus de la barre
    /// (commentaires d'un post) — « @Ma » tapé ne fait pas paraître les
    /// emojis de repli par-dessus : une seule bande à la fois.
    func test_resolve_mentionTapeeSansChipsDeLaBarre_laBandeResteVide() {
        let typed = ComposerFieldBandOccupant.resolve(recording: false, panelOpen: false, optionsOpen: false,
                                                      mentionsOpen: false, mentionTyped: true,
                                                      noticeShowing: true, textEmojis: ["🎂"])
        XCTAssertEqual(typed, .empty)
    }

    func test_resolve_detailDeProtection_passeAvantLesEmojis() {
        XCTAssertEqual(occupant(notice: true, emojis: ["🎂"]), .protectionNotice)
    }

    func test_resolve_emojisDuTexte_sansRienDAutre() {
        XCTAssertEqual(occupant(emojis: ["🎂"]), .textEmojis(["🎂"]))
    }

    func test_resolve_rienAMontrer_laBandeEstVide() {
        XCTAssertEqual(occupant(), .empty)
    }

    /// Loi 5 : pendant une prise vocale, toute la plaque est l'enregistreur —
    /// rien ne s'affiche au-dessus, rien n'écrit dans un champ caché.
    func test_resolve_enregistrement_videLaBande() {
        XCTAssertEqual(occupant(recording: true, options: true, mentions: true, notice: true, emojis: ["🎂"]), .empty)
    }

    func test_resolve_panneauOuvert_fermeLaBande() {
        XCTAssertEqual(occupant(panel: true, options: true, mentions: true, notice: true, emojis: ["🎂"]), .empty)
    }

    // MARK: - Membres d'abord (loi 14)

    private func candidate(_ id: String) -> MentionCandidate {
        MentionCandidate(id: id, username: id, displayName: id.capitalized, avatarURL: nil)
    }

    func test_sections_membresDAbord_puisContacts_ordreGarde() {
        let list = ["c1", "m1", "c2", "m2"].map(candidate)
        let sections = ComposerMentionSections(list, memberIds: ["m1", "m2"])
        XCTAssertEqual(sections.members.map(\.id), ["m1", "m2"])
        XCTAssertEqual(sections.contacts.map(\.id), ["c1", "c2"])
    }

    func test_sections_sansMembreConnu_toutEstContact() {
        let sections = ComposerMentionSections(["a", "b"].map(candidate), memberIds: [])
        XCTAssertTrue(sections.members.isEmpty)
        XCTAssertEqual(sections.contacts.map(\.id), ["a", "b"])
    }

    // MARK: - Ce qu'écrit le (@) (repris du lot interrompu du 2026-12-06, décision 4 du 2026-12-07)

    func test_opening_champVide_ecritLArobase() {
        XCTAssertEqual(ComposerMentionTrigger.opening(""), "@")
    }

    func test_opening_apresUnMot_lEspaceSepare() {
        XCTAssertEqual(ComposerMentionTrigger.opening("Salut"), "Salut @")
    }

    func test_opening_apresUneEspaceOuUnRetour_aucunSecondSeparateur() {
        XCTAssertEqual(ComposerMentionTrigger.opening("Salut "), "Salut @")
        XCTAssertEqual(ComposerMentionTrigger.opening("Salut\n"), "Salut\n@")
    }

    func test_opening_mentionDejaEnCours_rienNeChange() {
        XCTAssertEqual(ComposerMentionTrigger.opening("Salut @"), "Salut @")
        XCTAssertEqual(ComposerMentionTrigger.opening("Salut @Ma"), "Salut @Ma")
    }

    func test_opening_laisseToujoursUnHandleOuvert_laListeSOuvre() {
        for text in ["", "Salut", "Salut ", "écrit à contact@exemple.com", "Salut @Maman "] {
            XCTAssertEqual(ComposerMentionQuery.trailingHandle(in: ComposerMentionTrigger.opening(text)), "",
                           "« \(text) » : le (@) doit ouvrir la liste des mentions")
        }
    }

    /// Un hôte qui n'offre pas les mentions n'a ni (@) ni chips (loi 8).
    func test_leArobase_nExisteQueSiLHoteOffreLesMentions() throws {
        let layout = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift")
        XCTAssertTrue(layout.contains("if mentionSource != nil { ComposerMentionDoor("))
        XCTAssertTrue(layout.contains("mentions: mentionSource"))
    }

    /// Le (@) ouvre la même liste que taper « @ », par la règle `opening`.
    func test_leArobase_ouvreLaListeEtDonneLeFocus() throws {
        let layout = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift")
        XCTAssertTrue(layout.contains("text = ComposerMentionTrigger.opening(text); focusTextField()"))
    }

    /// La bande unique se monte à l'emplacement des options de l'éphémère,
    /// AU-DESSUS de la rangée d'outils, et plus dans la rangée du champ.
    func test_laBandeUnique_seMonteAuDessusDeLaRangeeDOutils() throws {
        let layout = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift")
        guard let band = layout.range(of: "ComposerFieldBand("),
              let toolbar = layout.range(of: "                topToolbar\n") else {
            return XCTFail("La bande ou la rangée d'outils n'est pas montée.")
        }
        XCTAssertTrue(band.lowerBound < toolbar.lowerBound, "La bande se pose AU-DESSUS de la rangée d'outils.")
        XCTAssertEqual(layout.components(separatedBy: "ComposerFieldBand(").count, 2, "Une seule bande.")
        let options = try XCTUnwrap(layout.range(of: "var toolOptions: some View {"), "Les options d'outil sont confiées à la bande.")
        for (opening, label) in [("if showEphemeralPicker {", "l'éphémère"), ("if showEffectsPanel {", "les effets"),
                                 ("if showPermanentEffectsPicker {", "les effets permanents")] {
            let sites = layout.ranges(of: opening)
            XCTAssertEqual(sites.count, 1, "Les options de \(label) ne se montent qu'une fois.")
            XCTAssertTrue(sites.allSatisfy { $0.lowerBound > options.lowerBound }, "Les options de \(label) passent par la bande.")
        }
    }

    /// Plus rien à droite du champ que l'envoi (décision 6 du 2026-12-07).
    func test_plusDEmojisRapides_aDroiteDuChamp() throws {
        let send = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Send.swift")
        XCTAssertFalse(send.contains("quickEmojiButtons"))
        XCTAssertFalse(send.contains("QuickEmojiExpansion"))
    }

    /// La conversation passe par la bande : le panneau posé au-dessus de la
    /// barre n'y est plus monté.
    func test_laConversation_offreLesMentionsParLaBande() throws {
        let host = try source("Meeshy/Features/Main/Views/ConversationView+Composer.swift")
        let dock = try source("Meeshy/Features/Main/Views/ConversationView+ComposerDock.swift")
        XCTAssertTrue(host.contains("mentionSource: .conversation(viewModel"))
        XCTAssertFalse(dock.contains("MentionSuggestionOverlay("))
    }

    /// Chaque chip garde une cible de 44 pt et un libellé VoiceOver.
    func test_lesChips_cibleDe44ptEtLibelle() throws {
        let band = try source("Meeshy/Features/Main/Components/ComposerMentionBand.swift")
        XCTAssertTrue(band.contains(".frame(minHeight: MeeshyControlSize.tapTarget)"))
        XCTAssertTrue(band.contains("composer.mention.row"))
        XCTAssertTrue(band.contains("composer.mention.door"))
    }
}
