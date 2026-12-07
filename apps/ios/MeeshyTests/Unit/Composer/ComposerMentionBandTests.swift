import XCTest
import SwiftUI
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

    // MARK: - La teinte d'une chip est celle de la PERSONNE (retour porteur du 2026-12-07)

    /// La chip se teinte de la couleur qui représente la personne ailleurs
    /// (avatar, nom dans le fil : `DynamicColorGenerator.colorForName` du nom
    /// affiché), jamais de celle de la conversation.
    func test_tint_chip_estLaCouleurDeLaPersonne() {
        let marie = MentionCandidate(id: "u1", username: "marie", displayName: "Marie", avatarURL: nil)
        XCTAssertEqual(ComposerMentionChips.tint(for: marie), DynamicColorGenerator.colorForName("Marie"))
    }

    func test_tint_deuxPersonnes_deuxTeintes_quelleQueSoitLaConversation() {
        let marie = MentionCandidate(id: "u1", username: "marie", displayName: "Marie", avatarURL: nil)
        let paul = MentionCandidate(id: "u2", username: "paul", displayName: "Paul", avatarURL: nil)
        XCTAssertNotEqual(ComposerMentionChips.tint(for: marie), ComposerMentionChips.tint(for: paul))
    }

    func test_chips_neLisentPlusLaCouleurDeLaConversation() throws {
        let band = try source("Meeshy/Features/Main/Components/ComposerMentionBand.swift")
        XCTAssertFalse(band.contains("accentColor: accentColor"), "l'avatar d'une chip porte la couleur de la personne")
        XCTAssertFalse(band.contains("Color(hex: accentColor)"), "le verre d'une chip porte la couleur de la personne")
        XCTAssertTrue(band.contains("Self.tint(for: candidate)"))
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

    /// Écran 3 de la planche : le (@) est un disque CLAIR lavé de l'accent
    /// (voile léger, le glyphe garde son contraste), glyphe à l'accent — pas le
    /// verre neutre des autres outils.
    @MainActor
    func test_glass_disqueDuArobase_estTeinteDeLAccent() {
        let accent = Color(red: 0.31, green: 0.27, blue: 0.9)
        let nom = String(localized: "composer.mention.door", defaultValue: "Mentionner", bundle: .main)
        let neutre = MeeshyGlassButton(systemImage: "at", label: nom, size: .s32, glyphTint: accent, action: {})
        let teinte = MeeshyGlassButton(systemImage: "at", label: nom, size: .s32, tone: .theme,
                                       tint: accent.opacity(MeeshyOpacity.light), glyphTint: accent, action: {})
        let door = ComposerMentionDoor(accent: accent, action: {}).glass
        XCTAssertNotEqual(door, neutre)
        XCTAssertEqual(door, teinte)
    }

    /// Le (@) prend l'accent servi (celui de la protection armée, sinon de
    /// l'hôte), jamais la teinte commune des icônes de la rangée.
    func test_leArobase_prendLAccentServi() throws {
        let layout = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift")
        XCTAssertTrue(layout.contains("ComposerMentionDoor(accent: servedAccent)"))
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
        XCTAssertTrue(host.contains(".conversation(viewModel, text: composerText"))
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

/// **Le (@) s'offre sur tous les hôtes qui servent les mentions, et jamais
/// ailleurs** (#22693, loi 8 de `docs/product/barre-de-saisie-vue-finale.md`) :
/// chaque hôte qui tient un contrôleur de mentions le remet à la barre, et la
/// liste s'ouvre dans la bande unique — plus dans un panneau à lui.
@MainActor
final class ComposerMentionHostsTests: XCTestCase {

    private final class TextBox { var text: String; init(_ text: String) { self.text = text } }

    private func source(_ path: String) throws -> String {
        let iosRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: iosRoot.appendingPathComponent(path), encoding: .utf8)
    }

    func test_writingInto_pick_remplaceLeFragmentEnCoursParLaMention() {
        let box = TextBox("Salut @Ma")
        let controller = MentionComposerController(context: .composerDraft)
        let source = ComposerMentionSource.writing(
            into: Binding(get: { box.text }, set: { box.text = $0 }), controller: controller)

        source.pick(MentionCandidate(id: "u1", username: "marie", displayName: "Marie", avatarURL: nil))

        XCTAssertEqual(box.text, "Salut @marie ")
        XCTAssertEqual(controller.draftMentions["marie"]?.id, "u1")
    }

    private static let servingHosts: [(composer: String, panelHost: String)] = [
        ("Meeshy/Features/Main/Views/FeedCommentsSheet+Composer.swift", "Meeshy/Features/Main/Views/FeedCommentsSheet.swift"),
        ("Meeshy/Features/Main/Views/PostDetailView+CommentComposer.swift", "Meeshy/Features/Main/Views/PostDetailView.swift"),
        ("Meeshy/Features/Main/Views/MediaReplyComposerBar.swift", "Meeshy/Features/Main/Views/MediaReplyComposerBar.swift"),
        ("Meeshy/Features/Stories/Views/StoryViewerView+CanvasComposerBar.swift",
         "Meeshy/Features/Stories/Views/StoryViewerView+CanvasComposerBar.swift"),
    ]

    func test_hotesQuiServentLesMentions_remettentLeurSourceALaBarre() throws {
        for host in Self.servingHosts {
            let composer = try source(host.composer)
            XCTAssertTrue(composer.contains("mentionSource: .writing(into:"), "\(host.composer) : le (@) manque")
        }
    }

    func test_hotesQuiServentLesMentions_nOuvrentPlusDeListeALeur() throws {
        for host in Self.servingHosts {
            let panelHost = try source(host.panelHost)
            XCTAssertFalse(panelHost.contains("MentionSuggestionPanel("), "\(host.panelHost) : seconde liste")
            XCTAssertFalse(panelHost.contains("MentionSuggestionOverlay("), "\(host.panelHost) : seconde liste")
        }
    }

    func test_apercuDeConversation_nOffrePasLeArobase() throws {
        let composer = try source("Meeshy/Features/Main/Views/ConversationView+Composer.swift")
        XCTAssertTrue(composer.contains("mentionSource: previewMode ? nil : .conversation("),
                      "l'aperçu d'une conversation (notification, aperçu tiré) ne sert pas les mentions")
    }

    func test_hotesSansMentions_nOntPasDeArobase() throws {
        for path in ["Meeshy/Features/Contacts/ProfileQuickComposer.swift",
                     "Meeshy/Features/Main/Components/ComposerBarPreviewLaunch.swift"] {
            XCTAssertFalse(try source(path).contains("mentionSource"), "\(path) ne sert pas les mentions")
        }
    }
}
