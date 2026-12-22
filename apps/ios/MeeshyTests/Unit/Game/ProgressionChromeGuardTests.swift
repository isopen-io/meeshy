import XCTest
import SwiftUI
@testable import Meeshy
import MeeshySDK

/// **Le chrome et le toucher des pages de Progression** (#9564, amendement n° 2) — l'en-tête dynamique sur TOUTES
/// les pages, le groupe blason + Meeshes de la première page, et le rebond qui ouvre les précisions de chaque
/// élément. Des gardes de source (ce qu'aucun rendu ne peut dire à la place du code) et le rendu de l'en-tête.
@MainActor
final class ProgressionChromeGuardTests: XCTestCase {

    private var ecran: RenderedScreen?

    override func tearDown() async throws {
        ecran?.dismount()
        ecran = nil
        try await super.tearDown()
    }

    private var iosRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    }

    private func source(_ relative: String) throws -> String {
        try String(contentsOf: iosRoot.appendingPathComponent(relative), encoding: .utf8)
    }

    private func sources(under relative: String) throws -> [(name: String, code: String)] {
        let root = iosRoot.appendingPathComponent(relative)
        let files = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil)?.compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" } ?? []
        return try files.map { ($0.lastPathComponent, try String(contentsOf: $0, encoding: .utf8)) }
    }

    // MARK: - L'en-tête dynamique, partout

    func test_noProgressionPage_mountsAStaticHeader() throws {
        let game = try sources(under: "Meeshy/Features/Game")
        XCTAssertGreaterThan(game.count, 50, "les sources du jeu sont introuvables : la garde ne lirait rien")
        for file in game {
            XCTAssertFalse(file.code.contains("GamePageHeader"), "\(file.name) : l'en-tête statique des pages du jeu a disparu (#6480)")
        }
        // UN seul site monte l'en-tête qui se réduit pour le jeu : le gabarit.
        let mounting = game.filter { $0.code.contains("CollapsibleHeader(") }.map(\.name)
        XCTAssertEqual(mounting, ["GamePageScaffold.swift"], "l'en-tête dynamique du jeu se monte en UN endroit")
    }

    func test_everyProgressionPage_goesThroughTheSharedScaffold() throws {
        let pages = [
            "Meeshy/Features/Profile/Views/ProgressionView.swift",
            "Meeshy/Features/Profile/Views/ProgressionHub.swift",
            "Meeshy/Features/Game/ProgressionConceptPage.swift",
            "Meeshy/Features/Game/GameRulesView.swift",
            "Meeshy/Features/Game/GameNotebookView.swift",
            "Meeshy/Features/Game/Wave2/GameWave2Parts.swift",
        ]
        for page in pages {
            XCTAssertTrue(try source(page).contains("GamePageScaffold("), "\(page) ne passe pas par le gabarit à en-tête dynamique")
        }
        // Les six pages de la vague 2 (ligue, saison, vitrine, Atlas, Prestige, réglages) passent par leur cadre commun.
        for page in ["GameLeagueViews", "GameSeasonViews", "GameShowcaseViews", "GameAtlasViews", "GamePrestigeViews", "GameSettingsViews"] {
            XCTAssertTrue(try source("Meeshy/Features/Game/Wave2/\(page).swift").contains("GamePageShell("), "\(page) a quitté son cadre")
        }
        let scaffold = try source("Meeshy/Features/Game/GamePageScaffold.swift")
        XCTAssertTrue(scaffold.contains("PanelBackAction("), "le retour opère dans les trois contextes : pile, panneau iPad, feuille")
        XCTAssertTrue(scaffold.contains("trackScrollContentOffset"), "sans le suivi iOS 18+, l'en-tête reste figé")
        XCTAssertTrue(scaffold.contains("onPreferenceChange(ScrollOffsetPreferenceKey.self)"), "sans la préférence iOS 16–17, l'en-tête reste figé")
        XCTAssertFalse(scaffold.contains("safeAreaInsets"), "mesurer la fenêtre clé depuis l'intérieur fige la vue (cycle AttributeGraph)")
    }

    // MARK: - Le rebond et la feuille partagée

    func test_theGameHasOneBounce_andOneDetailSheet() throws {
        let game = try sources(under: "Meeshy/Features/Game")
        let styles = game.filter { $0.code.contains(": ButtonStyle {") }.map(\.name)
        XCTAssertEqual(styles, ["GameBounce.swift"], "UNE courbe de rebond pour tout le jeu, déclarée une fois")
        let sheets = game.filter { $0.code.contains("sheet(item: detail)") }.map(\.name)
        XCTAssertEqual(sheets, ["GameElementSheet.swift"], "UN composant de feuille pour tous les éléments")

        let sheet = try source("Meeshy/Features/Game/GameElementSheet.swift")
        XCTAssertFalse(sheet.contains("fullScreenCover("), "une feuille, jamais un `fullScreenCover` : il laisse l'écran recouvert aveugle")
        XCTAssertTrue(sheet.contains(".presentationDragIndicator(.visible)"), "la poignée se voit")
        XCTAssertTrue(sheet.contains("GameMotion.release"), "l'emblème entre avec le ressort du rebond")
        XCTAssertTrue(sheet.contains("accessibilityReduceMotion"), "« réduire les animations » remplace le ressort par un fondu")
    }

    /// Les pièces des fiches et de la première page : tout ce qui se touche y rebondit — plus aucun bouton nu, plus
    /// aucun toucher sans ressort.
    func test_theSheetsAndTheFrontPage_touchOnlyThroughTheBounce() throws {
        for file in ["ProgressionConceptViews", "ProgressionConceptPage", "ProgressionFrontList", "ProgressionHeaderStanding"] {
            let code = try source("Meeshy/Features/Game/\(file).swift")
            XCTAssertFalse(code.contains(".buttonStyle(.plain)"), "\(file) : un bouton sans rebond")
            XCTAssertFalse(code.contains(".onTapGesture"), "\(file) : un toucher qui n'est pas un bouton")
            XCTAssertFalse(code.contains("Button {"), "\(file) : un bouton hors du bouton à rebond")
        }
        let views = try source("Meeshy/Features/Game/ProgressionConceptViews.swift")
        XCTAssertTrue(views.contains(".gameElement(GameElementDetails.fact(fact, of: concept))"), "chaque ligne de donnée ouvre SES précisions")
        let page = try source("Meeshy/Features/Game/ProgressionConceptPage.swift")
        XCTAssertTrue(page.contains(".gameElement(GameElementDetails.hero(of: concept"), "le héros d'une fiche ouvre l'élément principal du concept")
    }

    func test_everyElementFamilyRendered_opensItsOwnDetails() throws {
        let wired: [(file: String, call: String)] = [
            ("Meeshy/Features/Game/GameBadgeShelf.swift", "GameElementDetails.badge(item"),
            ("Meeshy/Features/Profile/Views/ProgressionHub.swift", "GameElementDetails.badge(for: axis"),
            ("Meeshy/Features/Profile/Views/ProgressionHub.swift", "GameElementDetails.elanFamily("),
            ("Meeshy/Features/Profile/Views/ProgressionComponents.swift", "GameElementDetails.challenge(entry)"),
            ("Meeshy/Features/Game/GameMissionsView.swift", "GameElementDetails.mission(mission)"),
            ("Meeshy/Features/Game/GameMissionsView.swift", "GameElementDetails.chest(chest"),
            ("Meeshy/Features/Game/GameHeroView.swift", "GameElementDetails.levelRing(game.level)"),
            ("Meeshy/Features/Game/GameHeroView.swift", "GameElementDetails.rank(glory)"),
            ("Meeshy/Features/Game/ProgressionConceptPage.swift", "GameElementDetails.flameForm("),
            ("Meeshy/Features/Game/ProgressionConceptPage.swift", "GameElementDetails.freeze("),
            ("Meeshy/Features/Game/ProgressionConceptPage.swift", "GameElementDetails.treasuryTier("),
            ("Meeshy/Features/Game/Wave2/GameShowcaseViews.swift", "GameElementDetails.trophy("),
            ("Meeshy/Features/Game/Wave2/GameAtlasViews.swift", "GameElementDetails.stamp(stamp)"),
            ("Meeshy/Features/Game/Wave2/GameSeasonViews.swift", "GameElementDetails.seasonStep(step"),
            ("Meeshy/Features/Game/Wave2/GameSeasonViews.swift", "GameElementDetails.seal(season)"),
            ("Meeshy/Features/Game/Wave2/GamePrestigeViews.swift", "GameElementDetails.prestigeStar("),
            ("Meeshy/Features/Game/Wave2/GameLeagueViews.swift", "GameElementDetails.leagueGem(league)"),
            ("Meeshy/Features/Game/Wave2/GameLeagueViews.swift", "GameElementDetails.player(entry)"),
            ("Meeshy/Features/Game/ProgressionHeaderStanding.swift", "GameElementDetails.rank(glory)"),
        ]
        for site in wired {
            XCTAssertTrue(try source(site.file).contains(site.call), "\(site.file) : « \(site.call) » — l'élément ne s'ouvre pas")
        }
        // Un succès garde SA précision (la célébration en grand) : jamais deux modales pour un même élément.
        let hub = try source("Meeshy/Features/Profile/Views/ProgressionHub.swift")
        XCTAssertFalse(hub.contains("GameElementDetails.achievement("), "un succès n'ouvre pas une seconde modale")
        XCTAssertTrue(hub.contains(".buttonStyle(GameBounceButtonStyle())"), "la ligne d'un succès rebondit")
    }

    /// Points et Élans ont leur DESSIN : plus de Signature teintée. Le Tableau de bord est parti avec son emblème.
    func test_pointsAndElans_wearTheirDrawnEmblem() throws {
        let views = try source("Meeshy/Features/Game/ProgressionConceptViews.swift")
        XCTAssertTrue(views.contains("ConceptMarkView(kind: .points)"))
        XCTAssertTrue(views.contains("ConceptMarkView(kind: .elans)"))
        XCTAssertFalse(views.contains("signature(.struck") , "plus de Signature teintée pour les Points")
        XCTAssertFalse(try source("Meeshy/Features/Game/ProgressionFrontList.swift").contains("dashboard"),
                       "le tableau de bord a quitté la première page (amendement n° 4)")
    }

    // MARK: - L'en-tête de la première page

    private func loadedViewModel(_ payload: APIEngagementProgress) async -> ProgressionViewModel {
        let service = MockEngagementProgressService()
        service.fetchProgressResult = .success(payload)
        let vm = ProgressionViewModel(
            service: service,
            gameService: MockGameService(),
            networkMonitor: FakeNetworkMonitor(isOnline: true),
            currentUserId: "chrome-\(UUID().uuidString)",
            notebook: MockGamePhotoNotebook()
        )
        await vm.load(forceNetwork: true)
        return vm
    }

    func test_theFrontPageHeader_carriesTheRankCrestAndTheMeeshCounter_whenServed() async {
        let vm = await loadedViewModel(GameFixture.snapshot(GameFixture.game()))
        let rendu = RenderedScreen(ProgressionView(viewModel: vm), size: CGSize(width: 402, height: 4200))
        ecran = rendu

        let blason = rendu.frame(of: "progression.rank.entry", borne: 30)
        let compteur = rendu.frame(of: "progression.meesh.entry", borne: 30)
        let identifiants = rendu.identifiers
        XCTAssertNotNil(blason, "le blason de rang n'est pas dans l'en-tête. Vus : \(identifiants)")
        XCTAssertNotNil(compteur, "le compteur de Meeshes n'est pas dans l'en-tête. Vus : \(identifiants)")
    }

    func test_theFrontPageHeader_carriesNothing_whenNothingIsServed() async {
        let sans = APIEngagementProgress(
            counters: [], milestones: [], streak: .init(currentStreakDays: 0, longestStreakDays: 0), level: .init(engagementScore: 10)
        )
        let vm = await loadedViewModel(sans)
        let rendu = RenderedScreen(ProgressionView(viewModel: vm), size: CGSize(width: 402, height: 4200))
        ecran = rendu

        // #10693 — `RenderedScreen.init` rend la main dès que N'IMPORTE QUEL nœud parle
        // (la barre d'en-tête) ; les cartes de la page se posent quelques tours plus tard,
        // plus tard encore sur le runtime 26.1 de la CI. Lire l'arbre aussitôt rendait la
        // « preuve de montage » fausse. On ATTEND la carte (plafond, pas durée) avant de
        // juger l'ABSENCE : le témoin ne dépend plus de la vitesse du runtime.
        let carte = rendu.frame(of: "progression.concept.level", borne: 30)
        XCTAssertNotNil(carte, "la page est montée : le témoin d'absence ne prouve rien sans elle")

        let identifiants = rendu.identifiers
        XCTAssertFalse(identifiants.contains("progression.rank.entry"), "un blason sans bloc game : \(identifiants)")
        XCTAssertFalse(identifiants.contains("progression.meesh.entry"), "un compteur sans solde servi : \(identifiants)")
    }

    /// La frappe a UN site : la fiche des Meeshes. Toucher le solde de l'en-tête ouvre cette fiche (amendement n° 4).
    func test_theHeaderCounter_opensTheMeeshSheet_andMintsNothing() throws {
        let page = try source("Meeshy/Features/Profile/Views/ProgressionView.swift")
        XCTAssertTrue(page.contains("onOpenMeesh: { router.push(.progressionConcept(.meesh)) }"), "le solde ouvre la fiche des Meeshes")
        XCTAssertFalse(page.contains("viewModel.mint()"), "la première page ne frappe plus")
        let entry = try source("Meeshy/Features/Profile/Views/ProgressionMeeshEntry.swift")
        let compteur = entry.components(separatedBy: "struct ProgressionMeeshEntry").dropFirst().first?
            .components(separatedBy: "struct MeeshCoinGlyph").first ?? ""
        XCTAssertFalse(compteur.contains(".popover("), "le compteur n'ouvre plus de feuille de frappe")
        XCTAssertFalse(compteur.contains("onMint"), "le compteur ne frappe plus")
        XCTAssertTrue(compteur.contains("onOpen()"))
    }

    /// Le groupe ne vit QUE sur la première page : la fiche des Meeshes a son héros.
    func test_theHeaderGroup_livesOnlyOnTheFrontPage() async throws {
        XCTAssertTrue(try source("Meeshy/Features/Profile/Views/ProgressionView.swift").contains("ProgressionHeaderStanding("))
        XCTAssertFalse(try source("Meeshy/Features/Game/ProgressionConceptPage.swift").contains("ProgressionMeeshEntry("),
                       "le compteur a quitté l'en-tête de la fiche des Meeshes")

        let vm = await loadedViewModel(GameFixture.snapshot(GameFixture.game()))
        let rendu = RenderedScreen(ProgressionConceptPage(concept: .meesh, viewModel: vm), size: CGSize(width: 402, height: 4200))
        ecran = rendu
        XCTAssertFalse(rendu.identifiers.contains("progression.meesh.entry"))
        XCTAssertFalse(rendu.identifiers.contains("progression.rank.entry"))
    }

    /// À 320 pt, le groupe et le titre tiennent dans l'écran : rien ne sort de la fenêtre.
    func test_theFrontPageHeader_staysInsideA320ptScreen() async {
        let vm = await loadedViewModel(GameFixture.snapshot(GameFixture.game(), meesh: GameFixture.meesh(balance: 9_999)))
        let rendu = RenderedScreen(ProgressionView(viewModel: vm), size: CGSize(width: 320, height: 4200))
        ecran = rendu

        for identifier in ["progression.rank.entry", "progression.meesh.entry"] {
            let frame = rendu.frame(of: identifier)
            XCTAssertNotNil(frame, "« \(identifier) » n'est pas rendu à 320 pt")
            XCTAssertGreaterThanOrEqual(frame?.minX ?? -1, -0.5, "« \(identifier) » sort à gauche")
            XCTAssertLessThanOrEqual(frame?.maxX ?? .infinity, 320.5, "« \(identifier) » sort à droite")
        }
    }

    // MARK: - « Jeu masqué » remplace la liste

    func test_whenTheGameIsHidden_theHiddenCardReplacesTheList_andTheHeaderGroup() throws {
        let front = try source("Meeshy/Features/Game/ProgressionFrontList.swift")
        let hidden = try XCTUnwrap(front.range(of: "if prefs.prefs.hidden, viewModel.game != nil {")?.upperBound)
        let branch = front[hidden...].prefix(200)
        XCTAssertTrue(branch.contains("GameHiddenCard("), "sous « Jeu masqué », la carte masquée prend la place de la liste")
        XCTAssertTrue(branch.contains("} else {\n            list"), "la liste n'est montée que hors de « Jeu masqué »")
        XCTAssertTrue(try source("Meeshy/Features/Profile/Views/ProgressionView.swift").contains("if !hidesTheGame {"),
                      "sous « Jeu masqué », l'en-tête ne montre ni blason ni compteur")
    }

    // MARK: - Le mouvement du jeu passe par le kit (K26, #25750)

    /// Les sources du jeu, côté app ET côté SDK (`MeeshyUI/Game`).
    private func gameSources() throws -> [(name: String, code: String)] {
        let app = try sources(under: "Meeshy/Features/Game")
        let sdk = try sources(under: "../../packages/MeeshySDK/Sources/MeeshyUI/Game")
        XCTAssertGreaterThan(app.count, 50, "les sources du jeu sont introuvables : la garde ne lirait rien")
        XCTAssertGreaterThan(sdk.count, 5, "les sources du jeu dans MeeshyUI sont introuvables")
        return app + sdk
    }

    /// Aucune courbe redéclarée : le ressort, la durée et le fondu réduit viennent de `MeeshyMotion`. Les seules
    /// exceptions attendent un jeton que le kit n'a pas encore (vacillement en boucle, reflet ponctuel) ou sont une
    /// durée de planche épinglée par un témoin (la sortie lente de la bannière).
    func test_theGame_neverRedeclaresASpringOrACurve() throws {
        let pending: Set<String> = ["FlameView.swift", "PlayerBannerHost.swift", "PlayerBannerCopy.swift"]
        let curves = [".spring(response", ".easeInOut(duration", ".easeOut(duration", ".easeIn(duration", ".linear(duration"]
        for file in try gameSources() where !pending.contains(file.name) {
            for curve in curves {
                XCTAssertFalse(file.code.contains(curve), "\(file.name) redéclare \(curve) : passer par MeeshyMotion (K26)")
            }
        }
    }

    /// « Réduire les animations » a deux interrupteurs : un site qui lit le réglage système lit aussi la préférence
    /// de l'app (`MeeshyMotion.shouldReduce(system:userForced:)`).
    func test_everyGameSiteThatReadsReduceMotion_readsBothHalves() throws {
        for file in try gameSources() where file.code.contains("\\.accessibilityReduceMotion") {
            XCTAssertTrue(file.code.contains("\\.meeshyForceReduceMotion"),
                          "\(file.name) ne lit que le réglage système de « Réduire les animations »")
        }
    }

    /// L'action principale indigo du jeu est le bouton du kit ; les paires « geste + Plus tard » sont la paire du kit.
    func test_theGameBrandActions_andPairs_areTheKitButtons() throws {
        let app = try sources(under: "Meeshy/Features/Game")
        let surface = try XCTUnwrap(app.first { $0.name == "GameSurface.swift" }?.code)
        XCTAssertTrue(surface.contains("MeeshyButton(title, kind: .primary, size: .s50, width: .fill, isPending: busy"))
        for file in app {
            for call in file.code.components(separatedBy: "GameActionButton(").dropFirst() {
                let head = call.prefix(400)
                XCTAssertFalse(head.contains("tint: MeeshyColors.brandPrimary"),
                               "\(file.name) : une action indigo passe par style: .brand (le bouton du kit)")
            }
        }
        for name in ["GameGuideCardView.swift", "GamePhotoOfferView.swift", "GamePhotoInvitationSlot.swift"] {
            let code = try XCTUnwrap(app.first { $0.name == name }?.code, name)
            XCTAssertTrue(code.contains("MeeshyButtonPair {"), "\(name) : la paire « geste + Plus tard » est celle du kit")
        }
    }

    /// Une pastille ambre du jeu est PLEINE (encre sombre) : la variante tonale écrit l'ambre sur un voile d'ambre,
    /// illisible en thème clair (#25750). Le coffre en porte une par récompense.
    func test_theGameAmberBadges_areSolid_soTheirInkStaysDark() throws {
        let sources = try gameSources()
        let chest = try XCTUnwrap(sources.first { $0.name == "ChestStage.swift" }?.code)
        XCTAssertTrue(chest.contains("MeeshyBadge(.label(text), surface: .solid, kind: .warn"), "la récompense du coffre est la pastille pleine")
        for file in sources {
            XCTAssertFalse(file.code.contains("surface: .tonal, kind: .warn"), "\(file.name) : ambre sur voile d'ambre, illisible en clair")
        }
    }

    /// Le déroulé photo : ses gestes sont les boutons du kit, et l'avis « plus de place » ne redouble pas
    /// « Enregistrer » d'un second bouton vers le même enregistrement (#25750).
    func test_thePhotoFlow_usesTheKitButtons_andSaysSaveOnce() throws {
        let app = try sources(under: "Meeshy/Features/Game/Photo")
        let flow = try XCTUnwrap(app.first { $0.name == "GamePhotoFlowView.swift" }?.code)
        XCTAssertFalse(flow.contains("game.photo.no_space_save"), "un seul bouton Enregistrer")
        XCTAssertTrue(flow.contains("PhotoNotice.highlightsSave(session.notice"))
        XCTAssertTrue(flow.contains("MeeshyLabeledAction("))
        XCTAssertTrue(flow.contains("MeeshyGlassButton(systemImage: \"xmark\""))
        XCTAssertFalse(flow.contains("Capsule().fill("), "plus de capsule redessinée")
        XCTAssertFalse(flow.contains("PhotosPicker(selection:"), "la galerie s'ouvre depuis le verre du kit")
    }
}
