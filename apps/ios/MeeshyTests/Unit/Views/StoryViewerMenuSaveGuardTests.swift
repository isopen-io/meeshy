import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **Le menu « … » de la story** (#9953, revu par le porteur le 2026-10-24).
///
/// Le même menu pour TOUT lecteur, sa story ou celle d'un autre :
/// Plein écran · Transcription ▸ langue (si présente) · Composer · Enregistrer
/// (#22722) · Signaler / Supprimer · Fermer.
///
/// **Le menu ne double pas le rail.** « Envoyer » ouvre la feuille de partage
/// MEESHY — envoi à des personnes, republication en story, post ou réel,
/// studio, partage hors de Meeshy (#12644) ; « Republier » republie en story
/// d'un tap. « Partager à un ami » (la feuille du système) et « Republier en
/// post / en réel » quittent donc le menu, et « Composer » reste la
/// republication qui passe par le composer. Le (X) de l'en-tête est retiré :
/// le glissement vers le bas ferme, « Fermer » est la dernière entrée.
enum StoryOptionsMenuPlanFixture {
    static func plan(
        hasStory: Bool = true,
        isOwnStory: Bool = false,
        hasAudioTranscript: Bool = false,
        canCompose: Bool = true
    ) -> StoryOptionsMenuPlan {
        StoryOptionsMenuPlan.resolve(
            hasStory: hasStory,
            isOwnStory: isOwnStory,
            hasAudioTranscript: hasAudioTranscript,
            canCompose: canCompose
        )
    }

    /// Les 8 combinaisons d'un lecteur devant une story, plus le menu sans story.
    static var everyReader: [StoryOptionsMenuPlan] {
        let combinations: [StoryOptionsMenuPlan] = (0..<8).map { (bits: Int) -> StoryOptionsMenuPlan in
            plan(
                isOwnStory: bits & 1 != 0,
                hasAudioTranscript: bits & 2 != 0,
                canCompose: bits & 4 != 0
            )
        }
        return combinations + [plan(hasStory: false)]
    }
}

final class StoryOptionsMenuPlanTests: XCTestCase {

    func test_theMenu_ofSomeoneElsesStory_inTheDecidedOrder() {
        let plan = StoryOptionsMenuPlanFixture.plan(isOwnStory: false, hasAudioTranscript: true)
        XCTAssertEqual(plan.sections, [[.fullscreen, .transcript], [.share, .compose, .save, .imager], [.report], [.close]])
    }

    func test_theMenu_ofOnesOwnStory_isTheSame_butDeletes() {
        let plan = StoryOptionsMenuPlanFixture.plan(isOwnStory: true, hasAudioTranscript: true)
        XCTAssertEqual(plan.sections, [[.fullscreen, .transcript], [.share, .compose, .save, .imager], [.delete], [.close]])
    }

    /// #15198 — « Supprimer » une story en attente, c'est annuler son envoi
    /// par la file ; rien de ce que le serveur sert (lien, republication,
    /// export) n'est offert sur un id local.
    func test_theMenu_ofAPendingStory_onlyReadsCancelsTheSendAndCloses() {
        let plan = StoryOptionsMenuPlan.resolve(
            hasStory: true, isOwnStory: true, hasAudioTranscript: true, canCompose: true, isPending: true)
        XCTAssertEqual(plan.sections, [[.fullscreen, .transcript], [.cancelSend], [.close]])
    }

    func test_close_isTheLastEntry_forEveryReader() {
        for plan in StoryOptionsMenuPlanFixture.everyReader {
            XCTAssertEqual(plan.entries.last, .close, "« Fermer » doit être la DERNIÈRE option : \(plan.entries)")
            XCTAssertEqual(plan.sections.last, [.close])
        }
    }

    /// « Enregistrer » est offert sur TOUTE story, qu'on puisse la recomposer
    /// ou non (#22722).
    func test_save_isForEveryStory() {
        for plan in StoryOptionsMenuPlanFixture.everyReader.dropLast() {
            XCTAssertTrue(plan.entries.contains(.save), "\(plan.entries)")
        }
    }

    func test_noEntryAppearsTwice_andTheMenuStaysShort() {
        for plan in StoryOptionsMenuPlanFixture.everyReader {
            XCTAssertEqual(Set(plan.entries).count, plan.entries.count, "Doublon : \(plan.entries)")
            // 8 depuis « Partager » (#14311, décision porteur 2026-11-01).
            XCTAssertLessThanOrEqual(plan.entries.count, 8, "Trop d'entrées : \(plan.entries)")
            XCTAssertFalse(plan.sections.contains { $0.isEmpty }, "Aucune section vide.")
        }
    }

    /// « Partager » (hors Meeshy) est offert sur toute story (#14311).
    func test_share_isForEveryStory() {
        for plan in StoryOptionsMenuPlanFixture.everyReader.dropLast() {
            XCTAssertEqual(plan.entries.first(where: { $0 != .fullscreen && $0 != .transcript }), .share, "\(plan.entries)")
        }
    }

    /// **Un chemin visible par action** (#25565) : quand le rail porte
    /// « Envoyer », le menu ne le redit pas.
    func test_resolve_railOffersSend_dropsShareFromTheMenu() {
        let plan = StoryOptionsMenuPlan.resolve(hasStory: true, isOwnStory: false, hasAudioTranscript: false,
                                                canCompose: true, railOffersSend: true)
        XCTAssertEqual(plan.sections, [[.fullscreen], [.compose, .save, .imager], [.report], [.close]])
        let bare = StoryOptionsMenuPlan.resolve(hasStory: true, isOwnStory: true, hasAudioTranscript: false,
                                                canCompose: false, railOffersSend: true)
        XCTAssertEqual(bare.sections, [[.fullscreen], [.save, .imager], [.delete], [.close]])
    }

    /// « Traduire » (#26316) suit ce que la story dit ; une story en attente n'existe pas encore chez le serveur.
    func test_resolve_canTranslate_offersTheSheet_exceptWhilePending() {
        let plan = StoryOptionsMenuPlan.resolve(hasStory: true, isOwnStory: false, hasAudioTranscript: true, canCompose: false, canTranslate: true)
        XCTAssertEqual(plan.sections.first, [.fullscreen, .transcript, .translate])
        let pending = StoryOptionsMenuPlan.resolve(hasStory: true, isOwnStory: true, hasAudioTranscript: false,
                                                   canCompose: false, isPending: true, canTranslate: true)
        XCTAssertFalse(pending.entries.contains(.translate))
    }

    func test_offersSend_isTheRailsOwnRule_andAPendingStoryHasNeither() {
        XCTAssertTrue(StoryActionRailPlan.offersSend(isPending: false))
        XCTAssertFalse(StoryActionRailPlan.offersSend(isPending: true))
        for isPending in [false, true] {
            let rail = StoryActionRailPlan.resolve(isOwnStory: false, canReply: true, isPublicStory: true,
                                                   hasAudibleSound: false, commentCount: 0, isPending: isPending)
            XCTAssertEqual(rail.showsForward, StoryActionRailPlan.offersSend(isPending: isPending))
        }
        let pending = StoryOptionsMenuPlan.resolve(hasStory: true, isOwnStory: true, hasAudioTranscript: false,
                                                   canCompose: false, isPending: true,
                                                   railOffersSend: StoryActionRailPlan.offersSend(isPending: true))
        XCTAssertFalse(pending.entries.contains(.share))
    }

    func test_compose_followsWhatTheSlideOffers() {
        XCTAssertFalse(StoryOptionsMenuPlanFixture.plan(canCompose: false).entries.contains(.compose))
        XCTAssertTrue(StoryOptionsMenuPlanFixture.plan(canCompose: true).entries.contains(.compose))
    }

    func test_withoutAStory_theMenuOffersReadingAndClose_only() {
        let plan = StoryOptionsMenuPlanFixture.plan(hasStory: false, hasAudioTranscript: true)
        XCTAssertEqual(plan.sections, [[.fullscreen, .transcript], [.close]])
    }
}

/// La vue rend le plan, rien que le plan.
final class StoryHeaderMenuWiringGuardTests: XCTestCase {

    private static let headerFile = "Meeshy/Features/Stories/Views/StoryViewerView+Header.swift"

    private func header() throws -> String {
        try MyStoriesSourceCorpus.text(of: Self.headerFile)
    }

    private func headerBody() throws -> String {
        let text = try header()
        let start = try XCTUnwrap(text.range(of: "var body: some View {"))
        let end = try XCTUnwrap(text.range(of: "private var optionsMenuPlan", range: start.upperBound..<text.endIndex))
        return String(text[start.upperBound..<end.lowerBound])
    }

    /// Le bloc de code d'une entrée : de son `case` jusqu'au `case` suivant.
    private func entryBlock(_ marker: String) throws -> String {
        let text = try header()
        let start = try XCTUnwrap(text.range(of: marker), "\(marker) introuvable")
        let rest = text[start.upperBound...]
        let next = rest.range(of: "case .")?.lowerBound ?? rest.endIndex
        return String(rest[..<next])
    }

    /// Le sous-menu de la transcription, de sa déclaration à la règle d'offre.
    private func transcriptMenu() throws -> String {
        let text = try header()
        let start = try XCTUnwrap(text.range(of: "private var transcriptMenuContent: some View {"))
        let end = try XCTUnwrap(text.range(of: "private func resolveComposableSlide()", range: start.upperBound..<text.endIndex))
        return String(text[start.upperBound..<end.lowerBound])
    }

    func test_theStoryHeader_hasNoCloseButton() throws {
        let body = try headerBody()
        XCTAssertFalse(body.contains("FullscreenCloseButton("), "Le (X) a quitté l'en-tête : le glissement vers le bas ferme la story.")
        XCTAssertFalse(body.contains("dismissViewer()"), "La sortie passe par « Fermer », dans le menu.")
    }

    func test_theMenu_rendersThePlan_sectionBySection_andKeepsTheStoryLooping() throws {
        let body = try headerBody()
        XCTAssertTrue(body.contains("FullscreenMoreMenu(onPresentationChange: optionsMenuPresenceChange)"),
                      "Le menu ouvert reste une cause de BOUCLE (#9821).")
        XCTAssertTrue(body.contains("ForEach(plan.sections, id: \\.self)"))
        XCTAssertTrue(body.contains("optionsMenuItem(entry)"))
        XCTAssertTrue(try entryBlock("case .transcript:").contains(".onAppear { optionsMenuPresenceChange?(true) }"),
                      "Le sous-menu « Transcription » redit l'ouverture : la story boucle tant qu'on y choisit.")
        let hold = StoryPlaybackHold.resolve(StoryPlaybackCauses(engaged: true))
        XCTAssertEqual(StoryPlaybackHold.endAction(for: hold), .restartInPlace,
                       "Menu ouvert : la story repart à son début, elle ne passe pas à la suivante.")
    }

    func test_everyEntry_keepsItsEffect() throws {
        let effects: [(String, String)] = [
            ("case .fullscreen:", "isFullscreenStorySession.toggle()"),
            ("case .transcript:", "transcriptMenuContent"),
            ("case .translate:", "Button(action: openTranslation)"),
            ("case .share:", "sendButton(story: story, group: group)"),
            ("case .compose:", "demanderComposer(cible)"),
            ("case .save:", "storySaveRequested = true"),
            ("case .imager:", "MessageCardExportPresenter.present(ImagerCardRequest.story("),
            ("case .report:", "showReportSheet = true"),
            ("case .remove:", "ContentRemovalPresenter.present(.story) { deleteStory(story, $0) }"),
            ("case .delete:", "deleteStory(currentStory, nil)"),
            ("case .close:", "dismissViewer()"),
        ]
        for (marker, effect) in effects {
            XCTAssertTrue(try entryBlock(marker).contains(effect), "\(marker) doit appeler \(effect)")
        }
        let send = try XCTUnwrap(try header().components(separatedBy: "private func sendButton(").dropFirst().first)
        let sendBody = String(send.prefix(700))
        XCTAssertTrue(sendBody.contains("sharedContentWrapper = SharedContentWrapper(subject: .story(id: story.id"),
                      "« Envoyer » ouvre la vue d'envoi Meeshy, sans lien sortant (#21306)")
        XCTAssertFalse(sendBody.contains("outgoing:"), "La feuille du système n'est plus présentée depuis le menu.")
        XCTAssertTrue(sendBody.contains("\"feed.post.send\""))
        XCTAssertTrue(try entryBlock("case .close:").contains("\"common.close\""))
        XCTAssertTrue(try entryBlock("case .save:").contains("\"story.viewer.action.save\""),
                      "« Exporter en vidéo » devient « Enregistrer » (#22722)")
        XCTAssertFalse(try header().contains("\"story.export.share.title\""))
    }

    /// **Le menu ne double pas le rail** (porteur, 2026-10-24) : l'envoi et la
    /// republication vivent dans la feuille Meeshy qu'ouvre « Envoyer ». Seul
    /// « Partager » (hors Meeshy) revient au menu (porteur 2026-11-01, #14311) —
    /// et depuis le 2026-12-02 (#21306) cette entrée dit « Envoyer » et ouvre la
    /// même feuille Meeshy, d'où « Partager » mène hors de Meeshy.
    func test_theMenu_doesNotDuplicateTheRail_orTheMeeshySheet() throws {
        let text = try header()
        XCTAssertTrue(text.contains("railOffersSend: StoryActionRailPlan.offersSend(isPending: StoryHeaderTime.showsPendingClock(for: currentStory))"),
                      "L'en-tête dit au plan ce que le rail offre : « Envoyer » n'a qu'un chemin visible (#25565).")
        for gone in ["story.viewer.share.friend", "mintAndShareStory", "ShareSheet(activityItems:",
                     "StoryDirectRepost.publish(", "story.viewer.repostAsPost", "story.viewer.repostAsReel",
                     "story.viewer.action.send", "story.viewer.editAndRepostAsPost", "editAndRepostAsPostSource",
                     "story.viewer.sticker.save", "StoryPhotoSaveService.shared.save("] {
            XCTAssertFalse(text.contains(gone), "\(gone) a quitté le menu (#9953)")
        }
        XCTAssertFalse(try headerBody().contains("Divider()"), "Les groupes sont les sections du plan.")
        XCTAssertFalse(text.contains("hors Meeshy"), "Le libellé ne dit pas « hors Meeshy ».")
    }

    /// Le sous-menu « Transcription » choisit AUSSI la langue (#12646), par
    /// l'état d'exploration du rail — jamais un second.
    func test_theTranscriptSubmenu_offersEveryLanguage_throughTheRailsState() throws {
        let menu = try transcriptMenu()
        XCTAssertTrue(menu.contains("ForEach(transcriptMenu.languages)"))
        XCTAssertTrue(menu.contains("transcriptMenu.select(language.id)"))
        XCTAssertTrue(menu.contains("showAudioTranscript = true"))
        XCTAssertTrue(menu.contains("showAudioTranscript = false"), "« Masquer » quand elle est affichée.")
        let layers = MyStoriesSourceCorpus.strippingComments(
            try AppSourceGuard.unit("Meeshy/Features/Stories/Views/StoryViewerView+Canvas+Layers.swift"))
        let headerCall = try XCTUnwrap(layers.range(of: "StoryHeaderView("))
        let call = String(layers[headerCall.upperBound...].prefix(1400))
        XCTAssertTrue(call.contains("transcriptMenu: StoryReaderContentRules.transcriptMenu(of: currentStory, chain: resolvedViewerLanguageChain, select: onSelectLanguageOverride)"))
    }

    /// **« Enregistrer » ouvre IMMÉDIATEMENT la feuille du système** (#22722,
    /// porteur 2026-12-07) : l'en-tête demande, le conteneur rend la story
    /// habillée — prélude et générique de fin — sous l'anneau du rail, puis
    /// présente `ShareSheet` avec le fichier. La feuille au choix de la langue
    /// ne s'ouvre plus d'ici.
    func test_save_rendersTheDressedStory_thenPresentsTheSystemSheetAtOnce() throws {
        let canvas = MyStoriesSourceCorpus.strippingComments(
            try AppSourceGuard.unit("Meeshy/Features/Stories/Views/StoryViewerView+Canvas.swift"))
        let headerCall = try XCTUnwrap(canvas.range(of: "StoryHeaderView("))
        XCTAssertTrue(canvas[headerCall.upperBound...].prefix(1600).contains("storySaveRequested: $storySaveRequested"))
        let sheets = MyStoriesSourceCorpus.strippingComments(
            try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Stories/Views/StoryViewerSheets.swift"))
        XCTAssertTrue(sheets.contains("saveService.renderForSharing(story: story, author: currentGroup.map { StoryExportAuthor.served(from: $0) })"))
        XCTAssertTrue(sheets.contains("ShareSheet(activityItems: [rendered.url])"))
        XCTAssertTrue(sheets.contains("saveService.finishSharing()"), "le fichier temporaire part à la fermeture")
        XCTAssertFalse(sheets.contains("StoryExportShareSheet("), "plus de feuille intermédiaire")
    }
}

/// **Une mécanique, trois cibles** (#9953) : le rail republie en story, la
/// feuille Meeshy en story, post ou réel (#12644) — `RepostIntent.simple` remis
/// à `RepostPublisher`, seule la cible change.
@MainActor
final class StoryDirectRepostTests: XCTestCase {

    func test_eachDestination_targetsItsFormat() {
        XCTAssertEqual(StoryRepostDestination.story.targetType, .story)
        XCTAssertEqual(StoryRepostDestination.post.targetType, .post)
        XCTAssertEqual(StoryRepostDestination.reel.targetType, .reel)
    }

    func test_eachSheetTarget_mapsToItsDestination() {
        XCTAssertEqual(StoryRepostDestination(.story), .story)
        XCTAssertEqual(StoryRepostDestination(.post), .post)
        XCTAssertEqual(StoryRepostDestination(.reel), .reel)
    }

    func test_eachDestination_announcesWhereItLanded() {
        let messages = StoryRepostDestination.allCases.map { StoryDirectRepost.successMessage(for: $0) }
        XCTAssertFalse(messages.contains { $0.isEmpty })
        XCTAssertEqual(Set(messages).count, StoryRepostDestination.allCases.count,
                       "Story, post et réel ne disent pas la même chose.")
    }

    func test_theThreeGestures_shareOneWriter() throws {
        // L'écrivain unique est rangé sous son nom : `StoryDirectRepost.swift`.
        let sidebar = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Stories/Views/StoryDirectRepost.swift")
        XCTAssertTrue(sidebar.contains(".simple(postId: storyId, targetType: destination.targetType, visibility: nil)"))
        XCTAssertTrue(sidebar.contains("StoryViewerParticipationStore.shared.note(.reposted, storyId: storyId)"),
                      "Le rail pose l'anneau « republié » comme le faisait la porte de republication.")
    }
}

// MARK: - « Composer » ne vit qu'au menu « … » (#25565)

/// Le rail portait « Composer » sur la story d'une autre personne (#9953, v4),
/// par la même porte que l'entrée du menu : deux chemins visibles vers la même
/// action sur un même écran. Le menu garde la seule entrée, sous `canCompose`.
final class StoryRailComposeTests: XCTestCase {

    func test_theRail_noLongerCarriesCompose() throws {
        let rail = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Stories/Views/StoryViewerView+Sidebar.swift")
        XCTAssertFalse(rail.contains("composeButton"))
        XCTAssertFalse(rail.contains("demanderComposer"))
        XCTAssertFalse(rail.contains("\"message.compose.title\""))
        XCTAssertFalse(rail.contains("canCompose"))
        let plan = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Stories/Views/StoryActionRailPlan.swift")
        XCTAssertFalse(plan.contains("showsCompose"))
    }

    func test_theMenuEntry_staysUnderCanCompose() throws {
        XCTAssertTrue(StoryOptionsMenuPlanFixture.plan(canCompose: true).entries.contains(.compose))
        XCTAssertFalse(StoryOptionsMenuPlanFixture.plan(canCompose: false).entries.contains(.compose))
        let header = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Stories/Views/StoryViewerView+Header.swift")
        XCTAssertTrue(header.contains("case .compose:"), "L'entrée du menu reste.")
        XCTAssertTrue(header.contains("canCompose: composableSlide != nil && demanderComposer != nil"))
    }
}
