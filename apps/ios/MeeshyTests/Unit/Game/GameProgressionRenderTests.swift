import XCTest
import SwiftUI
@testable import Meeshy
import MeeshySDK
import MeeshyUI
import UIKit

/// **Ce que l'utilisateur VOIT, pas ce que le code déclare** (#9383, #9564) — la première page de Progression ne
/// porte que des CARTES de concept ; les gestes du jeu sont RENDUS dans la fiche de leur concept, chaque fiche a UN
/// héros (sa pièce de jeu, ou le héros générique). Une vue écrite et montée par personne ne fait rougir aucun
/// compilateur.
@MainActor
final class GameProgressionRenderTests: XCTestCase {

    private var ecran: RenderedScreen?

    override func tearDown() async throws {
        ecran?.dismount()
        ecran = nil
        try await super.tearDown()
    }

    /// Combien de fois un motif paraît dans les sources du jeu (hors tests) : la garde d'unicité, indépendante du harnais.
    private func sourceCount(of needle: String) throws -> Int {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Game")
        let files = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil)?.compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" } ?? []
        return try files.reduce(0) { total, file in
            total + (try String(contentsOf: file, encoding: .utf8)).components(separatedBy: needle).count - 1
        }
    }

    private func loadedViewModel(_ payload: APIEngagementProgress) async -> ProgressionViewModel {
        let service = MockEngagementProgressService()
        service.fetchProgressResult = .success(payload)
        let vm = ProgressionViewModel(
            service: service,
            gameService: MockGameService(),
            networkMonitor: FakeNetworkMonitor(isOnline: true),
            currentUserId: "game-render-\(UUID().uuidString)",
            notebook: MockGamePhotoNotebook()
        )
        await vm.load(forceNetwork: true)
        return vm
    }

    /// Tout tient dans la fenêtre : aucun élément n'est hors cadre, donc aucun n'est élagué de l'arbre.
    @discardableResult
    private func monter(_ vue: some View) -> RenderedScreen {
        let e = RenderedScreen(vue, size: CGSize(width: 402, height: 6400))
        ecran = e
        return e
    }

    /// Les identifiants des GESTES du jeu : aucun ne doit paraître hors de la fiche de son concept. (Le compteur
    /// de Meeshes, lui, a retrouvé l'en-tête de la première page — `ProgressionChromeGuardTests`.)
    private static let gestures = [
        "game.mission.m1", "game.chest.ready", "game.mint.action", "game.mint.hero", "game.flame.freeze.buy",
        "game.flame.relight", "game.hero",
    ]

    private func fullGame(chest: GameBlock.Chest.Status = .ready) -> GameBlock {
        GameFixture.game(chestStatus: chest).replacing(wave2: GameWave2Fixture.game().wave2)
    }

    // MARK: - La première page : des cartes, rien d'autre

    func test_theFrontPage_carriesOneCardPerServedConcept() async {
        let vm = await loadedViewModel(GameFixture.snapshot(fullGame()))
        XCTAssertNotNil(vm.game, "le modèle n'a pas le bloc : ce n'est pas la vue qui est en cause")

        let ecran = monter(ProgressionView(viewModel: vm))
        let identifiants = ecran.identifiers

        // L'ORDRE est gardé par la loi (`ProgressionConceptModelTests`) : le harnais ne promet pas celui de l'arbre.
        XCTAssertEqual(Set(identifiants.filter { $0.hasPrefix("progression.concept.") }),
                       Set(ProgressionConcept.allCases.map { "progression.concept.\($0.rawValue)" }),
                       "une carte par concept servi, ni plus ni moins. Vus : \(identifiants)")
        for attendu in ["game.guide.line", "game.door.notebook", "game.door.rules", "game.door.settings"] {
            XCTAssertTrue(identifiants.contains(attendu), "« \(attendu) » n'est pas dans l'arbre rendu. Vus : \(identifiants)")
        }
        XCTAssertFalse(identifiants.contains("progression.dashboard"), "le tableau de bord a quitté la première page (amendement n° 4)")
    }

    func test_theFrontPage_carriesNoGestureNorGauge_onlyCards() async {
        let vm = await loadedViewModel(GameFixture.snapshot(fullGame()))

        let identifiants = monter(ProgressionView(viewModel: vm)).identifiers

        for geste in Self.gestures {
            XCTAssertFalse(identifiants.contains(geste), "« \(geste) » est sur la première page : les gestes vivent dans les fiches")
        }
        XCTAssertFalse(identifiants.contains { $0.hasPrefix("game.hero.earn.") }, "les puces « Comment gagner » sont dans la fiche du niveau")
        XCTAssertFalse(identifiants.contains("game.guide.card"), "Mee ne dit qu'UNE ligne ici ; son message entier s'ouvre au toucher")
    }

    /// Trois étages (#11180) : le nom, la valeur, une ligne — et UN seul élément d'accessibilité par carte, qui les dit.
    func test_eachCard_saysItsNameItsValueAndItsLine_toVoiceOver() async {
        let game = fullGame()
        let vm = await loadedViewModel(GameFixture.snapshot(game))
        let ecran = monter(ProgressionView(viewModel: vm))
        let progress = EngagementProgressResolver.resolve(GameFixture.snapshot(game))

        for card in ProgressionConceptModel.cards(progress: progress, game: game) {
            let dit = ecran.node("progression.concept.\(card.concept.rawValue)")?.label ?? ""
            XCTAssertTrue(dit.contains(card.name), "\(card.concept.rawValue) : le nom manque dans « \(dit) »")
            XCTAssertTrue(dit.contains(card.value), "\(card.concept.rawValue) : la valeur manque dans « \(dit) »")
            if let line = card.line {
                XCTAssertTrue(dit.contains(line.text), "\(card.concept.rawValue) : la ligne manque dans « \(dit) »")
            }
        }
    }

    func test_anOldServerWithoutTheBlock_keepsTheLinesOfBefore_andNothingOfTheGame() async {
        let sans = APIEngagementProgress(
            counters: [], milestones: [], streak: .init(currentStreakDays: 0, longestStreakDays: 0),
            level: .init(engagementScore: 36),
            meesh: GameFixture.meesh()
        )
        let vm = await loadedViewModel(sans)

        let identifiants = monter(ProgressionView(viewModel: vm)).identifiers

        XCTAssertFalse(identifiants.contains { $0.hasPrefix("game.") }, "du jeu est monté sans que la passerelle serve le bloc : \(identifiants)")
        XCTAssertTrue(identifiants.contains("progression.meesh.entry"), "le compteur de Meeshes d'avant reste dans l'en-tête : \(identifiants)")
        for concept in [ProgressionConcept.level, .meesh, .flame, .elans, .badges, .defis, .succes] {
            XCTAssertTrue(identifiants.contains("progression.concept.\(concept.rawValue)"), "la carte « \(concept.rawValue) » doit rester : \(identifiants)")
        }
        for concept in [ProgressionConcept.points, .glory, .missions, .league, .season, .prestige, .showcase, .atlas] {
            XCTAssertFalse(identifiants.contains("progression.concept.\(concept.rawValue)"), "« \(concept.rawValue) » n'est pas servi : pas de carte")
        }
    }

    // MARK: - Les fiches : les gestes y vivent

    func test_theMissionsSheet_carriesTheMissionsAndTheChest() async {
        let vm = await loadedViewModel(GameFixture.snapshot(fullGame()))

        let identifiants = monter(ProgressionConceptPage(concept: .missions, viewModel: vm)).identifiers

        for attendu in ["progression.concept.hero", "game.mission.m1", "game.chest.ready"] {
            XCTAssertTrue(identifiants.contains(attendu), "« \(attendu) » n'est pas dans la fiche des missions. Vus : \(identifiants)")
        }
    }

    /// Le héro de frappe — le SEUL du jeu (#9537) — vit dans la fiche des Meeshes.
    func test_theMeeshSheet_carriesTheOnlyMintHero() async {
        let vm = await loadedViewModel(GameFixture.snapshot(fullGame()))

        let identifiants = monter(ProgressionConceptPage(concept: .meesh, viewModel: vm)).identifiers

        for attendu in ["game.mint.hero", "game.mint.action"] {
            XCTAssertTrue(identifiants.contains(attendu), "« \(attendu) » n'est pas dans la fiche des Meeshes. Vus : \(identifiants)")
        }
        XCTAssertFalse(identifiants.contains("game.mint.info"), "plus de lien transverse de la fiche vers les règles (amendement n° 4)")
        // Le compte des identifiants dépend de la façon dont le harnais lit l'arbre : l'unicité se garde par la SOURCE.
        XCTAssertEqual(try? sourceCount(of: "GameMintPreviewView("), 1, "UNE seule section Héro de frappe")
        XCTAssertEqual(try? sourceCount(of: "\"game.mint.minting\" : \"game.mint.action\""), 1, "UN seul bouton de frappe")
    }

    func test_theMintHeroSaysHowManyPointsAreMissing_insteadOfAGreyedButton() async {
        let poor = GameFixture.game(score: 400, debitable: 400, held: 0)
        let vm = await loadedViewModel(GameFixture.snapshot(poor, meesh: GameFixture.meesh(balance: 0, minted: 0, debitable: 400)))

        let identifiants = monter(ProgressionConceptPage(concept: .meesh, viewModel: vm)).identifiers

        XCTAssertTrue(identifiants.contains("game.mint.missing"), "« Il en manque encore N pour la frapper » : la phrase du manque à la place du bouton (#9705, #11180)")
        XCTAssertFalse(identifiants.contains("game.mint.action"), "un bouton grisé : la directive est « sinon pas de bouton »")
    }

    func test_theLevelSheet_carriesTheHero_withOneChipPerFamily() async {
        let vm = await loadedViewModel(GameFixture.snapshot(fullGame()))

        let identifiants = monter(ProgressionConceptPage(concept: .level, viewModel: vm)).identifiers

        for attendu in ["game.hero"] + EngagementAxisFamily.allCases.map({ "game.hero.earn.\($0.rawValue)" }) {
            XCTAssertTrue(identifiants.contains(attendu), "« \(attendu) » n'est pas dans la fiche du niveau. Vus : \(identifiants)")
        }
        XCTAssertFalse(identifiants.contains { $0.hasPrefix("game.hero.mint") }, "le doublon du héro de niveau a disparu : \(identifiants)")
    }

    func test_theFlameSheet_carriesTheFreeze_andTheRelightOnlyForAnExtinguishedFlame() async {
        let lit = await loadedViewModel(GameFixture.snapshot(GameFixture.game(flameStatus: .lit)))
        let vus = monter(ProgressionConceptPage(concept: .flame, viewModel: lit)).identifiers
        XCTAssertTrue(vus.contains("game.flame.freeze.buy"), "le gel se prend dans la fiche de la Flamme. Vus : \(vus)")
        XCTAssertFalse(vus.contains("game.flame.relight"))

        ecran?.dismount()
        let out = GameFixture.game(held: 5, flameDays: 0, flameStatus: .out, canRelight: true)
        let vm = await loadedViewModel(GameFixture.snapshot(out, meesh: GameFixture.meesh(balance: 5)))
        let identifiants = monter(ProgressionConceptPage(concept: .flame, viewModel: vm)).identifiers
        XCTAssertTrue(identifiants.contains("game.flame.relight"))
    }

    func test_theLeagueSheet_carriesItsDetail_andTheDoorToTheRanking() async {
        let vm = await loadedViewModel(GameFixture.snapshot(fullGame()))

        let identifiants = monter(ProgressionConceptPage(concept: .league, viewModel: vm)).identifiers

        for attendu in ["game.league.detail", "progression.concept.link.page.league"] {
            XCTAssertTrue(identifiants.contains(attendu), "« \(attendu) » n'est pas dans la fiche de la Ligue. Vus : \(identifiants)")
        }
    }

    /// Chaque concept servi a SA fiche, et UN héros (règle n° 3) : sa pièce de jeu quand il en a une — l'anneau du
    /// niveau, l'Héritage et sa frappe, le détail de ligue, les Élans —, la tête des Étincelles (ta lumière, #11180),
    /// le héros générique sinon. Jamais deux.
    func test_everyServedConcept_hasItsSheet_withOneHero() async {
        let game = fullGame()
        let vm = await loadedViewModel(GameFixture.snapshot(game))
        let progress = EngagementProgressResolver.resolve(GameFixture.snapshot(game))
        let pieces: [ProgressionConcept: String] = [.level: "game.hero", .meesh: "game.mint.hero", .league: "game.league.detail"]
        let heads: [ProgressionConcept: String] = [.points: "game.fiche.light", .meesh: "game.fiche.heritage"]

        for concept in ProgressionConcepts.served(for: progress, game: game) {
            let identifiants = monter(ProgressionConceptPage(concept: concept, viewModel: vm)).identifiers
            let piece = ProgressionConceptGestures.isHero(for: concept, progress: progress, game: game)
            let ownHead = concept == .points
            XCTAssertEqual(identifiants.contains("progression.concept.hero"), !piece && !ownHead,
                           "\(concept.rawValue) : un héros générique À CÔTÉ de la pièce, ou aucun héros. Vus : \(identifiants)")
            if let attendu = pieces[concept] {
                XCTAssertTrue(identifiants.contains(attendu), "\(concept.rawValue) : sa pièce « \(attendu) » n'est pas montée")
            }
            if let attendu = heads[concept] {
                XCTAssertTrue(identifiants.contains(attendu), "\(concept.rawValue) : sa tête « \(attendu) » n'est pas montée")
            }
            ecran?.dismount()
        }
        XCTAssertEqual(Set(pieces.keys).union([.elans]),
                       Set(ProgressionConcept.allCases.filter { ProgressionConceptGestures.isHero(for: $0, progress: progress, game: game) }),
                       "niveau, Meeshes, Ligue et Élans ont leur pièce pour héros")
    }

    func test_anOldServer_keepsTheMintInTheMeeshSheet() async {
        let sans = APIEngagementProgress(
            counters: [], milestones: [], streak: .init(currentStreakDays: 0, longestStreakDays: 0),
            level: .init(engagementScore: 36),
            meesh: GameFixture.meesh(debitable: 50_000_000)
        )
        let vm = await loadedViewModel(sans)

        let rendu = monter(ProgressionConceptPage(concept: .meesh, viewModel: vm))
        // Le harnais ne relève que les ÉLÉMENTS d'accessibilité : le conteneur du détail d'avant (`.contain`) n'en est
        // pas un, son bouton de frappe si — d'où des points de quoi frapper. On attend le bouton, posé après la relecture.
        let detail = rendu.frame(of: "progression.meesh.mint")
        let identifiants = rendu.identifiers

        XCTAssertNotNil(detail, "la fiche des Meeshes garde sa frappe d'avant : \(identifiants) — "
                        + "progress \(vm.progress != nil), game \(vm.game != nil), état \(vm.loadState)")
        XCTAssertFalse(identifiants.contains("progression.concept.hero"), "la frappe d'avant est le héros : pas de second")
        XCTAssertFalse(identifiants.contains { $0.hasPrefix("game.") && !$0.hasPrefix("game.element.") },
                       "du jeu est monté sans le bloc : \(identifiants)")
    }

    private func diagTree(_ v: UIView, _ d: Int = 0) -> String {
        guard d < 14 else { return "" }
        let me = "\(String(repeating: ".", count: d))\(type(of: v))[\(Int(v.frame.width))x\(Int(v.frame.height)) h\(v.isHidden ? 1 : 0) a\(v.alpha < 0.01 ? 0 : 1) ax\(v.accessibilityElementCount())]"
        return ([me] + v.subviews.map { diagTree($0, d + 1) }).joined(separator: "\n")
    }

    private func diagReport(_ tag: String, _ rendu: RenderedScreen, _ vm: ProgressionViewModel?) {
        let ids = rendu.identifiers
        let labels = rendu.labels
        XCTFail("DIAG[\(tag)] mint=\(rendu.frame(of: "progression.meesh.mint", borne: 6).map { "\($0)" } ?? "nil") ids=\(ids) labels=\(labels.prefix(60)) game=\(vm?.game != nil) canMint=\(vm?.progress?.meesh?.canMint ?? false) TREE\n\(diagTree(rendu.root))")
    }

    private func oldServerVM() async -> ProgressionViewModel {
        await loadedViewModel(APIEngagementProgress(
            counters: [], milestones: [], streak: .init(currentStreakDays: 0, longestStreakDays: 0),
            level: .init(engagementScore: 36),
            meesh: GameFixture.meesh(debitable: 50_000_000)
        ))
    }

    func test_anOldServerX1_secondInProcess_repairs() async {
        let vm = await oldServerVM()
        let rendu = monter(ProgressionConceptPage(concept: .meesh, viewModel: vm))
        let avant = rendu.frame(of: "progression.meesh.mint", borne: 4)
        let arbreAvant = diagTree(rendu.root)
        UIAccessibility.post(notification: .layoutChanged, argument: nil)
        let apresLayoutChanged = rendu.frame(of: "progression.meesh.mint", borne: 4)
        UIAccessibility.post(notification: .screenChanged, argument: nil)
        let apresScreenChanged = rendu.frame(of: "progression.meesh.mint", borne: 4)
        rendu.root.setNeedsLayout(); rendu.root.layoutIfNeeded()
        let apresLayout = rendu.frame(of: "progression.meesh.mint", borne: 4)
        XCTFail("DIAG[X1] avant=\(avant.map { "\($0)" } ?? "nil") layoutChanged=\(apresLayoutChanged.map { "\($0)" } ?? "nil") screenChanged=\(apresScreenChanged.map { "\($0)" } ?? "nil") relayout=\(apresLayout.map { "\($0)" } ?? "nil") ids=\(rendu.identifiers) TREE-AVANT\n\(arbreAvant)")
    }

    func test_anOldServerX2_thirdInProcess() async {
        let vm = await oldServerVM()
        diagReport("X2-third", monter(ProgressionConceptPage(concept: .meesh, viewModel: vm)), vm)
    }

    func test_diagA_page() async {
        let vm = await oldServerVM()
        diagReport("A-page", monter(ProgressionConceptPage(concept: .meesh, viewModel: vm)), vm)
    }

    func test_diagC_detailInScaffold() async {
        let vm = await oldServerVM()
        let meesh = vm.progress!.meesh!
        diagReport("C-scaffold", monter(GamePageScaffold(title: "x") { ProgressionMeeshDetail(meesh: meesh, isMinting: false, onMint: {}) }), vm)
    }

    func test_diagE_levelPageNoGame() async {
        let vm = await oldServerVM()
        diagReport("E-level", monter(ProgressionConceptPage(concept: .level, viewModel: vm)), vm)
    }

    // MARK: - Le tableau de bord a disparu (amendement n° 4)

    /// L'ancienne route a servi sa version de transition (liens déjà posés) : elle a quitté la navigation.
    func test_theOldDashboardRoute_isGone_andNothingPushesItAnymore() throws {
        let ios = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        for host in ["Meeshy/Features/Main/Views/RootLayers/RootRouteDestination.swift", "Meeshy/Features/Main/Views/iPadRootView+Panels.swift"] {
            let code = try String(contentsOf: ios.appendingPathComponent(host), encoding: .utf8)
            XCTAssertFalse(code.contains("progressionDashboard"), "\(host) : l'ancienne route est revenue")
        }
        XCTAssertEqual(try sourceCount(of: "push(.progressionDashboard"), 0, "une page du jeu pousse encore le tableau de bord")
        XCTAssertFalse(FileManager.default.fileExists(atPath: ios.appendingPathComponent("Meeshy/Features/Game/ProgressionDashboardPage.swift").path))
    }

    // MARK: - Les niveaux à 3, 4 et 5 chiffres tiennent (#9688)

    private func width(_ digits: String, size: CGFloat) -> CGFloat {
        (digits as NSString).size(withAttributes: [.font: UIFont.systemFont(ofSize: size, weight: .heavy)]).width
    }

    /// Le niveau 100 tenait dans la pointe de l'écu à 15 pt : un niveau à 4 ou 5 chiffres n'y prend pas plus de place.
    func test_theCrestEngraving_shrinksWithTheDigits_soThatLevel1000FitsWhereLevel100Did() {
        let room = width("100", size: GameRankCrest.levelEngraving.size)
        for level in [1_000, 9_999, 12_345] {
            let size = CGFloat(GameRankCrest.levelEngravingSize(forLevel: level))
            XCTAssertLessThanOrEqual(width(String(level), size: size), room + 0.5, "niveau \(level) déborde de la pointe")
        }
        XCTAssertEqual(GameRankCrest.levelEngravingSize(forLevel: 42), GameRankCrest.levelEngraving.size)
        XCTAssertGreaterThan(GameRankCrest.levelEngravingSize(forLevel: 499), GameRankCrest.levelEngravingSize(forLevel: 1_000))
    }

    /// Dans l'anneau, le chiffre tient dans les 30 pt du disque, de 1 à 5 chiffres.
    func test_theRingNumber_shrinksWithTheDigits_andFitsTheDisc() {
        for level in [7, 99, 499, 1_000, 12_345] {
            let size = LevelRingView.levelTypeSize(forLevel: level)
            XCTAssertLessThanOrEqual(width(String(level), size: size), 30, "niveau \(level) déborde du disque")
        }
        XCTAssertGreaterThan(LevelRingView.levelTypeSize(forLevel: 999), LevelRingView.levelTypeSize(forLevel: 1_000))
    }
}
