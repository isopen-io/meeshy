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

    private func occupant(recording: Bool = false, panel: Bool = false, mentions: Bool = false,
                          notice: Bool = false, emojis: [String] = []) -> ComposerFieldBandOccupant {
        .resolve(recording: recording, panelOpen: panel, mentionsOpen: mentions, noticeShowing: notice, textEmojis: emojis)
    }

    func test_mentionsOuvertes_prennentLaBande() {
        XCTAssertEqual(occupant(mentions: true, emojis: ["🎂"]), .mentions)
        XCTAssertEqual(occupant(mentions: true), .mentions)
    }

    // MARK: - Une seule bande, arbitrée (décision du 2026-12-07, #22692)

    func test_resolve_mentions_passentAvantLeDetailEtLesEmojis() {
        XCTAssertEqual(occupant(mentions: true, notice: true, emojis: ["🎂"]), .mentions)
    }

    /// #22708 : un hôte qui montre SA liste de mentions au-dessus de la barre
    /// (commentaires d'un post) — « @Ma » tapé ne fait pas paraître les
    /// emojis de repli par-dessus : une seule bande à la fois.
    func test_resolve_mentionTapeeSansChipsDeLaBarre_laBandeResteVide() {
        let typed = ComposerFieldBandOccupant.resolve(recording: false, panelOpen: false, mentionsOpen: false, mentionTyped: true,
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
        XCTAssertEqual(occupant(recording: true, mentions: true, notice: true, emojis: ["🎂"]), .empty)
    }

    func test_resolve_panneauOuvert_fermeLaBande() {
        XCTAssertEqual(occupant(panel: true, mentions: true, notice: true, emojis: ["🎂"]), .empty)
    }

    // MARK: - Membres d'abord, sans libellé (F3, #24357)

    private func candidate(_ id: String) -> MentionCandidate {
        MentionCandidate(id: id, username: id, displayName: id.capitalized, avatarURL: nil)
    }

    func test_ordered_membresDAbord_puisLesAutres_ordreGarde() {
        let list = ["c1", "m1", "c2", "m2"].map(candidate)
        XCTAssertEqual(ComposerMentionOrder.ordered(list, memberIds: ["m1", "m2"]).map(\.id), ["m1", "m2", "c1", "c2"])
    }

    func test_ordered_sansMembreConnu_ordreDuServeurIntact() {
        XCTAssertEqual(ComposerMentionOrder.ordered(["a", "b"].map(candidate), memberIds: []).map(\.id), ["a", "b"])
    }

    /// F3 : la rangée ne dit pas « Membres » ni « Contacts » — aucune
    /// rubrique, aucun en-tête, une seule rangée de personnes.
    func test_rangee_neRendAucunLibelleDeGroupe() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Components/ComposerMentionBand.swift")
        let source = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        XCTAssertFalse(source.contains("composer.mention.section."), "la rangée des mentions ne porte aucun libellé de groupe")
        XCTAssertFalse(source.contains(".isHeader"), "la rangée des mentions n'a pas d'en-tête")
        XCTAssertTrue(source.contains("ComposerMentionOrder.ordered(controller.suggestions"), "la rangée rend la liste ordonnée d'un seul tenant")
    }

    // MARK: - La teinte d'une chip est celle de la PERSONNE (retour porteur du 2026-12-07)

    /// La chip se teinte de la couleur qui représente la PERSONNE : la même
    /// personne a la même teinte d'une liste à l'autre, quels que soient son
    /// identifiant de suggestion ou la conversation qui la propose.
    func test_tint_memePersonne_memeTeinte_dUneListeALAutre() {
        let ici = MentionCandidate(id: "u1", username: "marie", displayName: "Marie", avatarURL: nil)
        let ailleurs = MentionCandidate(id: "u1", username: "marie", displayName: "Marie", avatarURL: "https://exemple/a.jpg")
        XCTAssertEqual(ComposerMentionChips.tint(for: ici), ComposerMentionChips.tint(for: ailleurs))
        XCTAssertEqual(ComposerMentionChips.tint(for: ici).count, 6, "une teinte hexadécimale servie au verre et à l'avatar")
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

    /// Retour porteur 11 (2026-12-07) : le texte passe SOUS le (@) sans être
    /// gêné — l'icône devient très transparente, sans disque plein qui le
    /// masquerait, et garde sa cible de 44 pt.
    func test_mentionDoor_isVeryTransparent_textReadsThrough() throws {
        XCTAssertLessThanOrEqual(ComposerMentionDoor.restingOpacity, 0.35)
        XCTAssertGreaterThanOrEqual(ComposerMentionDoor.restingOpacity, 0.15)
        let band = try source("Meeshy/Features/Main/Components/ComposerMentionBand.swift")
        XCTAssertFalse(band.contains(".background(Circle().fill(ink.backdropColor))"), "plus de disque plein sous le (@)")
        XCTAssertTrue(band.contains(".opacity(armed == nil ? Self.restingOpacity : 1)"))
        XCTAssertTrue(band.contains("MeeshyControlSize.tapTarget"), "la cible reste de 44 pt")
    }

    /// Retour porteur du 2026-12-18 (#24651) : la baguette a le style du (@) — UN glyphe partagé, même police,
    /// même encre, même cote, même appui, aucun fond ; armée seulement, elle prend sa couleur, pleine.
    func test_wand_hasTheMentionDoorStyle() throws {
        let band = try source("Meeshy/Features/Main/Components/ComposerMentionBand.swift")
        let controls = try source("Meeshy/Features/Main/Components/ComposerOneLineControls.swift")
        XCTAssertTrue(band.contains("ComposerFieldDoorGlyph(symbol: \"at\", accent: accent)"), "le (@) rend le glyphe partagé")
        XCTAssertTrue(controls.contains("ComposerFieldDoorGlyph(symbol: ComposerWandMenu.wandSymbol, accent: accent, armed: count > 0 ? tint : nil)"),
                      "la baguette rend le même glyphe, à l'encre du (@) au repos")
        XCTAssertTrue(band.contains(".buttonStyle(ComposerFieldDoorPressStyle())") && controls.contains(".buttonStyle(ComposerFieldDoorPressStyle())"),
                      "le même appui")
        XCTAssertTrue(controls.contains(".menuStyle(.button)"), "la baguette reste le menu système")
        XCTAssertFalse(controls.contains("ComposerGlassDoorGlyph(symbol: ComposerWandMenu.wandSymbol"), "plus du glyphe des portes de verre")
        XCTAssertEqual(ComposerMentionDoor.diameter, ComposerFieldDoorGlyph.diameter)
        XCTAssertEqual(ComposerMentionDoor.restingOpacity, ComposerFieldDoorGlyph.restingOpacity)
        let line = try source("Meeshy/Features/Main/Components/UniversalComposerBar+OneLine.swift")
        XCTAssertTrue(line.contains("wandButton\n                    .padding(.vertical, -(MeeshyControlSize.tapTarget - ComposerBarMetrics.aboveAddDoorHeight) / 2)"),
                      "au-dessus de (+), la baguette déborde comme le (@)")
    }

    /// Un hôte qui n'offre pas les mentions n'a ni (@) ni chips (loi 8).
    func test_leArobase_nExisteQueSiLHoteOffreLesMentions() throws {
        let field = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift")
        XCTAssertTrue(field.contains("ComposerFieldTrailingDoors(offersMentions: placement.mention == .field"))
        let line = try source("Meeshy/Features/Main/Components/UniversalComposerBar+OneLine.swift")
        XCTAssertTrue(line.contains("mentions: mentionSource != nil"), "la loi de la ligne ne pose (@) que si l'hôte l'offre")
        let layout = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift")
        XCTAssertTrue(layout.contains("mentions: mentionSource"))
    }

    /// Écran 3 de la planche : le disque du (@) est le fond de la feuille lavé
    /// de l'accent — ni le blanc nu, ni l'accent plein.
    func test_disque_estLeFondLaveDeLAccent() {
        let accent = rgb("7B9FB0")
        let door = ComposerMentionDoorInk(accent: accent, isDark: false)
        XCTAssertNotEqual(door.backdrop, MeeshyKitRGB.white)
        XCTAssertNotEqual(door.backdrop, accent)
        XCTAssertGreaterThan(door.backdrop.luminance, accent.luminance, "en clair, le disque reste clair")
        XCTAssertLessThan(ComposerMentionDoorInk(accent: accent, isDark: true).backdrop.luminance, 0.05,
                          "en sombre, le disque reste sombre")
    }

    // MARK: - L'encre du (@) est lisible sur son disque (WCAG 1.4.11, dimension 5)

    private static let nonTextMinimum = 3.0

    private func rgb(_ hex: String) -> MeeshyKitRGB {
        ComposerMentionDoorInk.rgb(Color(hex: hex))
    }

    /// Recette du 2026-12-07 : l'accent ardoise de « Talkie Deux » (7B9FB0),
    /// brut sur son disque, mesurait 2,34:1. Le témoin prouve qu'il tombait
    /// SOUS le seuil — donc qu'il rougit si l'encre redevient l'accent brut.
    func test_ink_accentArdoiseBrut_tombeSousLeSeuil_lEncreLeRemonte() {
        let accent = rgb("7B9FB0")
        let door = ComposerMentionDoorInk(accent: accent, isDark: false)
        XCTAssertLessThan(MeeshyKitRGB.contrast(accent, door.backdrop), Self.nonTextMinimum)
        XCTAssertGreaterThanOrEqual(door.contrast, Self.nonTextMinimum)
        XCTAssertNotEqual(door.ink, accent)
    }

    /// Tout accent de conversation de luminance moyenne ou claire — ardoise,
    /// sarcelle, ambre, rose, jaune — se lit à 3:1 au moins, en clair et en sombre.
    func test_ink_accentsClairsEtMoyens_atteignentLeSeuil_dansLesDeuxApparences() {
        for hex in ["7B9FB0", "14B8A6", "F59E0B", "F472B6", "FDE047", "34D399", "60A5FA", "4F46E5", "CF695E"] {
            for isDark in [false, true] {
                let door = ComposerMentionDoorInk(accent: rgb(hex), isDark: isDark)
                XCTAssertGreaterThanOrEqual(door.contrast, ComposerMentionDoorInk.minimumContrast - 0.01,
                                            "\(hex) \(isDark ? "sombre" : "clair")")
                XCTAssertGreaterThanOrEqual(door.contrast, Self.nonTextMinimum)
            }
        }
    }

    /// Une protection armée prête sa couleur au (@) (écran 2 de la planche) :
    /// rouge de l'éphémère, indigo de la vue unique, gris du flou — lisibles.
    @MainActor
    func test_ink_protectionArmee_resteLisible() {
        for protection in ComposerProtection.allCases {
            for isDark in [false, true] {
                let door = ComposerMentionDoorInk(accent: ComposerMentionDoorInk.rgb(protection.tint), isDark: isDark)
                XCTAssertGreaterThanOrEqual(door.contrast, Self.nonTextMinimum, "\(protection) \(isDark ? "sombre" : "clair")")
            }
        }
    }

    /// Un accent déjà lisible n'est pas touché : l'encre reste l'accent.
    func test_ink_accentDejaLisible_resteLAccent() {
        let indigo = rgb("4F46E5")
        XCTAssertEqual(ComposerMentionDoorInk(accent: indigo, isDark: false).ink, indigo)
    }

    /// Le (@) prend l'accent servi (celui de la protection armée, sinon de
    /// l'hôte), jamais la teinte commune des icônes de la rangée.
    func test_leArobase_prendLAccentServi() throws {
        let field = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift")
        XCTAssertTrue(field.contains("offersMentions: placement.mention == .field, accent: servedAccent"),
                      "le (@) du champ suit la loi de la ligne (#24353) et prend l'accent servi")
    }

    /// Le (@) ouvre la même liste que taper « @ », par la règle `opening`.
    func test_leArobase_ouvreLaListeEtDonneLeFocus() throws {
        let field = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift")
        XCTAssertTrue(field.contains("text = ComposerMentionTrigger.opening(text); focusTextField()"))
    }

    /// La bande unique se monte AU-DESSUS de la ligne (#24353, A1 : plus de
    /// rangée d'outils), et le menu de la baguette passe par elle.
    func test_laBandeUnique_seMonteAuDessusDeLaLigne() throws {
        let layout = try source("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift")
        guard let band = layout.range(of: "ComposerFieldBand("),
              let line = layout.range(of: "            composerRow\n") else {
            return XCTFail("La bande ou la ligne n'est pas montée.")
        }
        XCTAssertTrue(band.lowerBound < line.lowerBound, "La bande se pose AU-DESSUS de la ligne.")
        XCTAssertEqual(layout.components(separatedBy: "ComposerFieldBand(").count, 2, "Une seule bande.")
        XCTAssertFalse(layout.contains("wandMenu"), "Le menu de la baguette est le menu système, jamais dans la bande.")
        XCTAssertFalse(layout.contains("topToolbar"), "Plus de rangée d'outils (A1).")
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
        XCTAssertTrue(host.contains(".source { .conversation(viewModel, text: composerText) }"))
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

    // MARK: - Où le (@) s'offre, hôte par hôte (prédicat par valeur)

    func test_offre_hotesQuiServentLesMentions_offrentLeArobase() {
        for host in [ComposerMentionHost.comments, .postDetail, .mediaReply, .storyReply,
                     .conversation(isPreview: false, isGuest: false)] {
            XCTAssertTrue(host.offersMentions, "\(host)")
        }
    }

    /// L'invité d'un lien mentionne les auteurs du fil que la passerelle lui
    /// sert (#10205) : le (@) lui est offert.
    func test_offre_inviteDeLien_offreLeArobase() {
        XCTAssertTrue(ComposerMentionHost.conversation(isPreview: false, isGuest: true).offersMentions)
    }

    /// L'aperçu d'une conversation (notification, aperçu tiré) ne sert pas les
    /// mentions, invité ou non.
    func test_offre_apercuDeConversation_nOffrePasLeArobase() {
        XCTAssertFalse(ComposerMentionHost.conversation(isPreview: true, isGuest: false).offersMentions)
        XCTAssertFalse(ComposerMentionHost.conversation(isPreview: true, isGuest: true).offersMentions)
    }

    func test_source_horsOffre_rendNil_sansFabriquerDeSource() {
        var made = 0
        let controller = MentionComposerController(context: .composerDraft)
        let make: () -> ComposerMentionSource = {
            made += 1
            return .writing(into: .constant(""), controller: controller)
        }
        XCTAssertNil(ComposerMentionHost.conversation(isPreview: true, isGuest: false).source(make))
        XCTAssertEqual(made, 0)
        XCTAssertNotNil(ComposerMentionHost.comments.source(make))
        XCTAssertEqual(made, 1)
    }

    private static let servingHosts: [(composer: String, panelHost: String, host: String)] = [
        ("Meeshy/Features/Main/Views/FeedCommentsSheet+Composer.swift", "Meeshy/Features/Main/Views/FeedCommentsSheet.swift", ".comments"),
        ("Meeshy/Features/Main/Views/PostDetailView+CommentComposer.swift", "Meeshy/Features/Main/Views/PostDetailView.swift", ".postDetail"),
        ("Meeshy/Features/Main/Views/MediaReplyComposerBar.swift", "Meeshy/Features/Main/Views/MediaReplyComposerBar.swift", ".mediaReply"),
        ("Meeshy/Features/Stories/Views/StoryViewerView+CanvasComposerBar.swift",
         "Meeshy/Features/Stories/Views/StoryViewerView+CanvasComposerBar.swift", ".storyReply"),
        ("Meeshy/Features/Main/Views/ConversationView+Composer.swift",
         "Meeshy/Features/Main/Views/ConversationView+ComposerDock.swift", ".conversation(isPreview: previewMode"),
    ]

    /// Câblage : chaque hôte remet sa source à la barre PAR le prédicat
    /// d'offre (`ComposerMentionHost`), jamais en direct.
    func test_hotesQuiServentLesMentions_passentParLePredicatDOffre() throws {
        for host in Self.servingHosts {
            let composer = try source(host.composer)
            XCTAssertTrue(composer.contains("mentionSource: ComposerMentionHost\(host.host)"), "\(host.composer) : le (@) manque")
        }
    }

    func test_hotesQuiServentLesMentions_nOuvrentPlusDeListeALeur() throws {
        for host in Self.servingHosts {
            let panelHost = try source(host.panelHost)
            XCTAssertFalse(panelHost.contains("MentionSuggestionPanel("), "\(host.panelHost) : seconde liste")
            XCTAssertFalse(panelHost.contains("MentionSuggestionOverlay("), "\(host.panelHost) : seconde liste")
        }
    }

    func test_hotesSansMentions_nOntPasDeArobase() throws {
        for path in ["Meeshy/Features/Contacts/ProfileQuickComposer.swift", "Meeshy/Features/Contacts/QuickComposerBar.swift",
                     "Meeshy/Features/Main/Components/ComposerBarPreviewLaunch.swift"] {
            XCTAssertFalse(try source(path).contains("mentionSource"), "\(path) ne sert pas les mentions")
        }
    }
}
