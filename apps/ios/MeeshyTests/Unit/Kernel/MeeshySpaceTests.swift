import XCTest
@testable import Meeshy
import MeeshySDK

/// L'onglet Meeshy du panneau (écran P4, #22448) : ses puces, ses sections par
/// scène, et ce qu'une passerelle qui ne sert pas la route laisse voir.
final class MeeshySpaceTests: XCTestCase {

    private func media(_ id: String, post: String, type: String = "STORY", day: Int = 2,
                       index: Int = 0, count: Int = 1, mime: String = "image/jpeg",
                       excerpt: String? = nil) throws -> KernelService.SceneMedia {
        let served = excerpt.map { #","excerpt":"\#($0)""# } ?? ""
        let json = """
        {"id":"\(id)","mimeType":"\(mime)","fileUrl":"/f/\(id)","thumbnailUrl":null,"thumbHash":null,
         "width":null,"height":null,"duration":null,"fileSize":null,"originalName":null,
         "origin":{"postId":"\(post)","type":"\(type)","createdAt":"2026-12-\(String(format: "%02d", day))T10:00:00Z",
                   "mediaIndex":\(index),"mediaCount":\(count)\(served)}}
        """
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(KernelService.SceneMedia.self, from: Data(json.utf8))
    }

    // MARK: - Les puces

    func test_available_servedGateway_offersEveryChip() {
        XCTAssertEqual(MeeshySpaceFilter.available(mediaLibrary: .served),
                       [.scenes, .stories, .reels, .posts, .conversations, .media, .audios, .documents, .links])
    }

    /// La puce Kernel a quitté l'espace : le Kernel est l'onglet « My Kernel » (#23087).
    func test_spaceFilters_carryNoKernelChip() {
        XCTAssertFalse(MeeshySpaceFilter.allCases.map(\.rawValue).contains("kernel"))
        XCTAssertFalse(MeeshySpaceFilter.available(mediaLibrary: .unknown).map(\.source.rawValue).contains("kernel"))
    }

    func test_available_gatewayWithoutMediaLibrary_dropsEverySceneChip() {
        let chips = MeeshySpaceFilter.available(mediaLibrary: .absent)
        XCTAssertEqual(chips, [.conversations, .media, .audios, .documents, .links])
        XCTAssertTrue(chips.allSatisfy { $0.sceneKinds.isEmpty })
    }

    /// #22601 — rien ne dit encore que ce serveur sert mes scènes : aucune puce à retirer ensuite sous le doigt.
    func test_available_unknownServer_showsNoSceneChip() {
        XCTAssertEqual(MeeshySpaceFilter.available(mediaLibrary: .unknown), MeeshySpaceFilter.available(mediaLibrary: .absent))
    }

    func test_shown_chosenChipNoLongerServed_fallsBackToFirstServed() {
        let available: [MeeshySpaceFilter] = [.conversations, .media]
        XCTAssertEqual(MeeshySpaceFilter.shown(chosen: .stories, among: available), .conversations)
        XCTAssertEqual(MeeshySpaceFilter.shown(chosen: .media, among: available), .media)
    }

    func test_sceneKinds_scenesReadsTheThreeKinds_eachKindChipReadsItsOwn() {
        XCTAssertEqual(MeeshySpaceFilter.scenes.sceneKinds, [.story, .reel, .post])
        XCTAssertEqual(MeeshySpaceFilter.reels.sceneKinds, [.reel])
        XCTAssertEqual(MeeshySpaceFilter.conversations.sceneKinds, [])
    }

    func test_admits_familyChips_filterConversationMediaByMime() {
        XCTAssertTrue(MeeshySpaceFilter.media.admits(mimeType: "video/mp4"))
        XCTAssertFalse(MeeshySpaceFilter.media.admits(mimeType: "audio/m4a"))
        XCTAssertTrue(MeeshySpaceFilter.audios.admits(mimeType: "audio/m4a"))
        XCTAssertTrue(MeeshySpaceFilter.documents.admits(mimeType: "application/pdf"))
        XCTAssertFalse(MeeshySpaceFilter.documents.admits(mimeType: "image/png"))
        XCTAssertTrue(MeeshySpaceFilter.conversations.admits(mimeType: "image/png"))
    }

    /// Les liens partagés ont leur puce (#23205) : ils se lisent dans la conversation, ne sont pas des pièces.
    func test_links_readFromTheConversation_areNoAttachmentFamily() {
        XCTAssertEqual(MeeshySpaceFilter.links.source, .conversations)
        XCTAssertNil(MeeshySpaceFilter.links.searchFamily)
        XCTAssertTrue(MeeshySpaceFilter.links.sceneKinds.isEmpty)
        XCTAssertFalse(MeeshySpaceFilter.links.searchesConversations)
        XCTAssertFalse(MeeshySpaceFilter.links.label.isEmpty)
    }

    func test_searches_onlyConversationChips() {
        XCTAssertFalse(MeeshySpaceFilter.scenes.searchesConversations)
        XCTAssertTrue(MeeshySpaceFilter.audios.searchesConversations)
    }

    // MARK: - Les puces de l'onglet Meeshy : fichiers ET espace, sans doublon (#23087)

    private static let fullSpace = MeeshySpaceFilter.available(mediaLibrary: .served)

    /// Récents (les fichiers passés par Meeshy, sans réseau) ouvre la rangée ; puis l'espace ; puis les types de
    /// fichier que l'espace ne dit pas déjà. « Sons » et « Documents » des fichiers cèdent à « Audios » et
    /// « Documents » de l'espace : aucun mot deux fois.
    func test_chips_filesAndSpace_recentsFirst_noDuplicateLabel() {
        let chips = ComposerMeeshyChips.served(files: true, space: Self.fullSpace)
        XCTAssertEqual(chips, [.file(.recents), .space(.scenes), .space(.stories), .space(.reels), .space(.posts),
                               .space(.conversations), .space(.media), .space(.audios), .space(.documents), .space(.links),
                               .file(.pdf), .file(.archives)])
        XCTAssertEqual(Set(chips.map(\.label)).count, chips.count)
        XCTAssertEqual(Set(chips.map(\.id)).count, chips.count)
    }

    /// Sans espace (un invité), les fichiers gardent tous leurs types.
    func test_chips_filesOnly_keepEveryFileType() {
        XCTAssertEqual(ComposerMeeshyChips.served(files: true, space: []),
                       ComposerFilesFilter.allCases.map(ComposerMeeshyChip.file))
    }

    func test_chips_spaceOnly_areTheSpaceChips() {
        XCTAssertEqual(ComposerMeeshyChips.served(files: false, space: [.conversations, .audios]),
                       [.space(.conversations), .space(.audios)])
    }

    /// Un identifiant de puce se relit : « documents » existe des deux côtés, les deux ne se confondent pas.
    func test_chipId_roundTrips_andDistinguishesFileFromSpace() {
        let chips = ComposerFilesFilter.allCases.map(ComposerMeeshyChip.file) + MeeshySpaceFilter.allCases.map(ComposerMeeshyChip.space)
        XCTAssertEqual(chips.compactMap { ComposerMeeshyChip(id: $0.id) }, chips)
        XCTAssertNotEqual(ComposerMeeshyChip.file(.documents).id, ComposerMeeshyChip.space(.documents).id)
    }

    func test_shownChip_chosenWhileServed_otherwiseTheFirst() {
        let chips: [ComposerMeeshyChip] = [.file(.recents), .space(.scenes)]
        XCTAssertEqual(ComposerMeeshyChips.shown(chosen: nil, among: chips), .file(.recents))
        XCTAssertEqual(ComposerMeeshyChips.shown(chosen: .space(.scenes), among: chips), .space(.scenes))
        XCTAssertEqual(ComposerMeeshyChips.shown(chosen: .space(.reels), among: chips), .file(.recents))
        XCTAssertNil(ComposerMeeshyChips.shown(chosen: nil, among: []))
    }

    /// La rangée du panneau : les puces servies, la montrée sélectionnée, « Parcourir… » en fin quand les fichiers
    /// sont servis ; une puce touchée devient la puce choisie, « Parcourir… » ouvre l'app Fichiers.
    @MainActor
    func test_wiringFilters_selectShownChip_tapChooses_browseOpensFiles() {
        var chosen: ComposerMeeshyChip?
        var browsed = 0
        let wiring = ComposerMeeshyWiring(chosen: nil, onChip: { chosen = $0 }, space: [.conversations, .audios])
        let filters = wiring.filters(files: true) { browsed += 1 }
        XCTAssertEqual(filters.chips.map(\.id), ComposerMeeshyChips.served(files: true, space: [.conversations, .audios]).map(\.id)
                       + [ComposerFilesFilter.browseChipId])
        XCTAssertEqual(filters.selection, [ComposerMeeshyChip.file(.recents).id])
        filters.onChange([], ComposerMeeshyChip.space(.audios).id)
        XCTAssertEqual(chosen, .space(.audios))
        filters.onChange([], ComposerFilesFilter.browseChipId)
        XCTAssertEqual(browsed, 1)
        XCTAssertEqual(chosen, .space(.audios))
    }

    @MainActor
    func test_wiringFilters_spaceOnly_noBrowseChip() {
        let wiring = ComposerMeeshyWiring(chosen: nil, onChip: { _ in }, space: [.conversations])
        XCTAssertEqual(wiring.filters(files: false) {}.chips.map(\.id), [ComposerMeeshyChip.space(.conversations).id])
    }

    @MainActor
    func test_drawerSelection_opensOnTheFirstServedChip() {
        XCTAssertNil(ComposerDrawerSelection().meeshyChip)
    }

    // MARK: - Les sections par scène

    func test_sections_groupByScene_newestFirst_mediaInSceneOrder() throws {
        let items = [
            try media("b2", post: "p-old", type: "POST", day: 1, index: 1, count: 2),
            try media("a", post: "p-new", day: 3),
            try media("b1", post: "p-old", type: "POST", day: 1, index: 0, count: 2),
        ]
        let sections = MeeshySpaceSections.group(items)
        XCTAssertEqual(sections.map(\.id), ["p-new", "p-old"])
        XCTAssertEqual(sections[1].items.map(\.id), ["b1", "b2"])
        XCTAssertEqual(sections[1].kind, .post)
    }

    func test_sections_sameMediaServedTwice_keptOnce() throws {
        let one = try media("a", post: "p")
        XCTAssertEqual(MeeshySpaceSections.group([one, one]).first?.items.count, 1)
    }

    func test_sectionTitle_namesKindAndDate() throws {
        let section = try XCTUnwrap(MeeshySpaceSections.group([try media("a", post: "p", type: "REEL", day: 2)]).first)
        XCTAssertTrue(section.title.hasPrefix(MeeshySpaceSection.kindLabel(.reel) + " · "), section.title)
    }

    func test_sectionTitle_withExcerpt_leadsWithThePublicationText() throws {
        let section = try XCTUnwrap(MeeshySpaceSections.group([try media("a", post: "p", excerpt: "Soirée chez Inès")]).first)
        XCTAssertTrue(section.title.hasPrefix("Soirée chez Inès · " + MeeshySpaceSection.kindLabel(.story) + " · "), section.title)
    }

    // MARK: - Chercher dans mes publications (P4)

    func test_search_keepsScenesWhoseTextMatches_ignoringCaseOnly() throws {
        let months = MeeshySpaceSections.months([try media("a", post: "p1", excerpt: "Soirée chez Inès"),
                                                 try media("b", post: "p2", excerpt: "Marché de Dakar")])
        XCTAssertEqual(MeeshySpaceSearch.filter(months, query: "  SOIRÉE ").flatMap(\.sections).map(\.id), ["p1"])
    }

    func test_search_withoutAccent_findsWhatTheGatewayFinds_nothing() throws {
        let months = MeeshySpaceSections.months([try media("a", post: "p1", excerpt: "Soirée chez Inès")])
        XCTAssertTrue(MeeshySpaceSearch.filter(months, query: "soiree").isEmpty,
                      "La passerelle cherche par regex /i, sensible aux accents : un résultat local clignotait puis disparaissait")
    }

    func test_shown_theServedAnswerToTheTypedQuery_isNeverRefiltered() throws {
        let served = MeeshySpaceSections.months([try media("a", post: "p1", excerpt: "Vacances")])
        let shown = MeeshySpaceSearch.shown(served, servedQuery: "dakar", typed: " dakar ")
        XCTAssertEqual(shown.months, served, "« Vacances\nà Dakar avec Inès » : la passerelle l'a trouvée hors de la première ligne")
        XCTAssertTrue(shown.concluded)
    }

    func test_shown_whileTheGatewayRereads_filtersWhatIsServedUnderTheFinger_withoutConcluding() throws {
        let served = MeeshySpaceSections.months([try media("a", post: "p1", excerpt: "Vacances"),
                                                 try media("b", post: "p2", excerpt: "Marché de Dakar")])
        let shown = MeeshySpaceSearch.shown(served, servedQuery: "", typed: "dakar")
        XCTAssertEqual(shown.months.flatMap(\.sections).map(\.id), ["p2"])
        XCTAssertFalse(shown.concluded, "« Aucune publication » n'est dit qu'une fois la passerelle a répondu")
    }

    func test_shown_typingOnAfterAServedSearch_keepsWhatTheGatewayFound_untilItRereads() throws {
        let served = MeeshySpaceSections.months([try media("a", post: "p1", excerpt: "Vacances")])
        let refined = MeeshySpaceSearch.shown(served, servedQuery: "dak", typed: "dakar")
        XCTAssertEqual(refined.months, served, "Trouvée plus bas que la première ligne : elle ne clignote pas pendant la relecture")
        XCTAssertFalse(refined.concluded)
        XCTAssertEqual(MeeshySpaceSearch.shown(served, servedQuery: "dakar", typed: "Dak").months, served,
                       "Une lettre effacée : ce qui répondait à « dakar » répond à « dak »")
    }

    func test_shown_anUnrelatedQueryAfterAServedSearch_filtersUnderTheFinger() throws {
        let served = MeeshySpaceSections.months([try media("a", post: "p1", excerpt: "Vacances"),
                                                 try media("b", post: "p2", excerpt: "Soirée")])
        let shown = MeeshySpaceSearch.shown(served, servedQuery: "vacances", typed: "soirée")
        XCTAssertEqual(shown.months.flatMap(\.sections).map(\.id), ["p2"])
    }

    func test_shown_noQuery_showsEverythingServed() throws {
        let served = MeeshySpaceSections.months([try media("a", post: "p1")])
        XCTAssertEqual(MeeshySpaceSearch.shown(served, servedQuery: "", typed: "  ").months, served)
    }

    func test_search_offeredOnlyWhenSomePublicationHasText() throws {
        XCTAssertFalse(MeeshySpaceSearch.isOffered(MeeshySpaceSections.months([try media("a", post: "p1")])),
                       "Une passerelle d'avant l'extrait (ou aucun texte) : rien à chercher, pas de champ (loi 3)")
        XCTAssertTrue(MeeshySpaceSearch.isOffered(MeeshySpaceSections.months([try media("a", post: "p1"),
                                                                              try media("b", post: "p2", excerpt: "Dakar")])))
    }

    func test_search_emptyQuery_keepsEveryScene() throws {
        let months = MeeshySpaceSections.months([try media("a", post: "p1"), try media("b", post: "p2", excerpt: "Dakar")])
        XCTAssertEqual(MeeshySpaceSearch.filter(months, query: " "), months)
    }

    func test_search_dropsAMonthWithNoMatchingScene_andASceneWithoutText() throws {
        let months = MeeshySpaceSections.months([try media("a", post: "p1", day: 2, excerpt: "Dakar"),
                                                 try media("b", post: "p2", day: 3)])
        XCTAssertEqual(MeeshySpaceSearch.filter(months, query: "dakar").flatMap(\.sections).map(\.id), ["p1"])
        XCTAssertTrue(MeeshySpaceSearch.filter(months, query: "zzz").isEmpty)
    }

    // MARK: - Lire plusieurs genres

    func test_load_oneKindFails_othersStillServed() async throws {
        let story = try media("s", post: "ps")
        let served = try await MeeshySpaceScenes.load(kinds: [.story, .reel]) { kind in
            if kind == .reel { throw URLError(.badServerResponse) }
            return [story]
        }
        XCTAssertEqual(served.map(\.id), ["s"])
    }

    func test_load_everyKindFails_rethrows() async {
        do {
            _ = try await MeeshySpaceScenes.load(kinds: [.story, .post]) { _ in throw URLError(.notConnectedToInternet) }
            XCTFail("un échec complet doit se dire")
        } catch {
            XCTAssertEqual((error as? URLError)?.code, .notConnectedToInternet)
        }
    }
}
