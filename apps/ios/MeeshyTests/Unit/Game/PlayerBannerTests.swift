import XCTest
import SwiftUI
import UIKit
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// La bannière du joueur (#9494, conception XIII.1) : ce qu'elle dit, où elle a sa place, de quelle couleur elle
/// est, et comment elle se nourrit — cache d'abord, revalidation silencieuse, « Jeu masqué » sans une requête.
@MainActor
final class PlayerBannerTests: XCTestCase {

    private func completeBanner() -> GamePlayerBanner {
        GamePlayerBanner(game: GameWave2Fixture.game())
    }

    /// Un nouveau joueur : ni Meesh, ni Gloire, ni ligue, ni Flamme.
    private func newPlayerBanner() -> GamePlayerBanner {
        GamePlayerBanner(game: GameWave2Fixture.game(league: nil, held: 0).replacing(
            glory: GameBlock.Glory(glory: 0, rank: .murmure, division: .iii, next: nil, gloryMissing: nil, progress: 0),
            flame: GameBlock.Flame(days: 0, form: nil, bonusPercent: 0, freezes: 0, maxFreezes: 2, freezePrice: 1, relightPrice: 3,
                                   status: .none, canRelight: false)
        ))
    }

    // MARK: - Où elle a sa place

    func test_theBannerIsHostedOnMainScreensOnly_neverOnADeepRouteNorOverTheReels() {
        XCTAssertTrue(PlayerBannerPlacement.hosts(routeIsDeep: false, reelsAreOpen: false))
        XCTAssertFalse(PlayerBannerPlacement.hosts(routeIsDeep: true, reelsAreOpen: false), "un fil, un détail, Progression : pas de bannière")
        XCTAssertFalse(PlayerBannerPlacement.hosts(routeIsDeep: false, reelsAreOpen: true), "le lecteur de réels est plein cadre")
    }

    func test_onATablet_anOpenConversationTakesTheWholeHeight() {
        XCTAssertTrue(PlayerBannerPlacement.hostsOnTablet(conversationIsOpen: false, panelRoute: nil, reelsAreOpen: false))
        XCTAssertFalse(PlayerBannerPlacement.hostsOnTablet(conversationIsOpen: true, panelRoute: nil, reelsAreOpen: false))
        XCTAssertFalse(PlayerBannerPlacement.hostsOnTablet(conversationIsOpen: false, panelRoute: nil, reelsAreOpen: true))
    }

    /// L'iPad ouvre ses routes dans le panneau de droite, jamais dans la pile du routeur : `isDeepRoute` y reste
    /// faux. La loi de l'iPhone — un écran principal porte la bannière, un écran profond non — se lit donc sur la
    /// route du PANNEAU. Progression ouverte à droite sous la bannière la répétait (son héros dit déjà tout).
    func test_onATablet_aDeepPanelRouteHidesTheBanner_likeADeepRouteOnThePhone() {
        XCTAssertFalse(PlayerBannerPlacement.hostsOnTablet(conversationIsOpen: false, panelRoute: .progression, reelsAreOpen: false),
                       "Progression dans le panneau : son héros dit déjà tout")
        XCTAssertFalse(PlayerBannerPlacement.hostsOnTablet(conversationIsOpen: false, panelRoute: .gamePage(.league), reelsAreOpen: false))
        XCTAssertTrue(PlayerBannerPlacement.hostsOnTablet(conversationIsOpen: false, panelRoute: .settings, reelsAreOpen: false),
                      "un écran principal (un hub) porte la bannière, comme sur iPhone")
        XCTAssertTrue(PlayerBannerPlacement.hostsOnTablet(conversationIsOpen: false, panelRoute: .notifications, reelsAreOpen: false))
    }

    func test_theBannerOnlyShowsWhenNothingElseOccupiesTheTop_andTheGameIsNotHidden() {
        XCTAssertTrue(PlayerBannerPlacement.shows(hosted: true, free: true, hidden: false))
        XCTAssertFalse(PlayerBannerPlacement.shows(hosted: true, free: false, hidden: false), "un appel ou un audio prime")
        XCTAssertFalse(PlayerBannerPlacement.shows(hosted: false, free: true, hidden: false))
        XCTAssertFalse(PlayerBannerPlacement.shows(hosted: true, free: true, hidden: true), "« Jeu masqué » : rien")
    }

    /// #9536 : le bandeau ne paraît qu'à l'ouverture de l'app — passé l'ouverture, il n'a plus la place, où qu'on soit.
    func test_theBannerOnlyShowsWhileTheOpeningHoldsIt() {
        XCTAssertTrue(PlayerBannerPlacement.shows(hosted: true, free: true, hidden: false, lingering: true))
        XCTAssertFalse(PlayerBannerPlacement.shows(hosted: true, free: true, hidden: false, lingering: false),
                       "au-delà de l'ouverture, plus de bandeau : changer d'onglet ne le rouvre pas")
    }

    // MARK: - Comment elle s'en va (#9536)

    func test_theExitAfterTheOpening_isSlow_andAFadeUnderReduceMotion() {
        XCTAssertEqual(PlayerBannerMotion.animation(leaving: true, opening: false, reduceMotion: false),
                       .easeInOut(duration: GamePlayerBannerOpening.exitDuration), "lente : une seconde, courbe douce")
        XCTAssertEqual(PlayerBannerMotion.animation(leaving: true, opening: false, reduceMotion: true),
                       .easeInOut(duration: PlayerBannerMotion.reducedFade), "« Réduire les animations » : un fondu simple, jamais un saut")
        XCTAssertGreaterThanOrEqual(PlayerBannerMotion.exitDuration, 0.8)
        XCTAssertLessThanOrEqual(PlayerBannerMotion.exitDuration, 1.2)
    }

    func test_anyOtherDeparture_keepsTheSpringOfTheTopBars() {
        for reduce in [false, true] {
            XCTAssertEqual(PlayerBannerMotion.animation(leaving: true, opening: true, reduceMotion: reduce),
                           TopChromeBarMotion.animation(reduceMotion: reduce), "un appel arrive : le bandeau s'efface devant lui")
            XCTAssertEqual(PlayerBannerMotion.animation(leaving: false, opening: false, reduceMotion: reduce),
                           TopChromeBarMotion.animation(reduceMotion: reduce), "l'arrivée garde le ressort")
        }
    }

    // MARK: - Ce qu'elle dit

    func test_theSentenceReadsEveryPiece_inTheOrderOfTheBanner() {
        let banner = completeBanner()
        let label = PlayerBannerCopy.accessibilityLabel(for: banner)
        let rank = GameCopy.rankLabel(banner.rank?.rank ?? .murmure, division5: banner.rank?.division, mythic: banner.rank?.mythic)
        XCTAssertTrue(label.hasPrefix(rank), "le rang ouvre la phrase (#19705) : \(label)")
        let order = [
            rank,
            GameText.bannerLight(level: GameCopy.formatCount(banner.level)),
            GameCopy.tierName(banner.tier),
            GameCopy.meeshes(banner.meeshes ?? 0),
            GameText.leagueName(banner.league?.league ?? .quartz),
            GameCopy.days(banner.flame?.days ?? 0),
        ]
        var cursor = label.startIndex
        for piece in order {
            let found = label.range(of: piece, range: cursor..<label.endIndex)
            XCTAssertNotNil(found, "« \(piece) » manque, ou n'est pas dans l'ordre : \(label)")
            if let found { cursor = found.upperBound }
        }
        XCTAssertFalse(label.contains("game2."), "une clé brute : \(label)")
    }

    /// #19892 (#17394) : le niveau se présente comme « ta lumière », jamais comme un chiffre nu.
    func test_theLevelIsSaidAsTheLight_neverAsABareLevel() {
        let label = PlayerBannerCopy.accessibilityLabel(for: completeBanner())
        let level = GameCopy.formatCount(completeBanner().level)
        XCTAssertNotEqual(GameText.bannerLight(level: level), GameText.bannerLevel(level: level))
        XCTAssertTrue(label.contains(GameText.bannerLight(level: level)), label)
        XCTAssertFalse(label.contains(GameText.bannerLevel(level: level)), "le niveau ne se dit plus nu : \(label)")
    }

    func test_aNewPlayer_sentenceSaysOnlyTheLevelTheTierAndTheGauge() {
        let banner = newPlayerBanner()
        XCTAssertNil(banner.meeshes)
        XCTAssertNil(banner.rank)
        XCTAssertNil(banner.league)
        XCTAssertNil(banner.flame)
        let label = PlayerBannerCopy.accessibilityLabel(for: banner)
        XCTAssertFalse(label.contains(GameCopy.meeshes(0)), "jamais « aucune Meesh » : ce qui n'existe pas ne se dit pas")
        XCTAssertEqual(label.components(separatedBy: GameText.bannerSeparator).count, 3, label)
    }

    /// #9536 : au niveau 1, ni détail de niveau ni jauge — la phrase dit les points gagnés, pas « Niveau 1 ».
    func test_atLevelOne_theSentenceHasNoLevelDetail_butTheEarnedPoints() throws {
        let banner = try XCTUnwrap(GamePlayerBanner.make(game: GameFixture.game(score: 25, glory: 0, held: 0, flameDays: 0, flameStatus: .none)))
        XCTAssertFalse(banner.showsLevel)
        let label = PlayerBannerCopy.accessibilityLabel(for: banner)
        XCTAssertFalse(label.contains(GameText.bannerLight(level: GameCopy.formatCount(1))), "le niveau 1 ne se détaille pas : \(label)")
        XCTAssertTrue(label.contains(GameCopy.formatCount(banner.score)), "les points gagnés se disent : \(label)")
    }

    func test_atLevel100_theBannerKeepsClimbing_towardLevel101() {
        let banner = GamePlayerBanner(game: GameWave2Fixture.atLevel100())
        XCTAssertEqual(banner.level, 100)
        XCTAssertEqual(banner.nextLevel, 101, "le niveau 100 n'est plus un sommet (#9688)")
        XCTAssertNil(banner.levelCap)
    }

    func test_atTheRankCap_theSentenceNamesTheRankThatOpensIt_insteadOfAPercentage() {
        let banner = GamePlayerBanner(game: GameFixture.game(score: GameLevels.threshold(of: 640)))
        XCTAssertEqual(banner.level, 499)
        XCTAssertNil(banner.nextLevel)
        XCTAssertEqual(banner.levelCap, 499)
        XCTAssertTrue(PlayerBannerCopy.accessibilityLabel(for: banner).contains(GameCopy.levelTopShort(cap: 499)))
        XCTAssertNil(PlayerBannerCopy.texts(for: banner).missing, "au plafond, plus rien ne manque")
    }

    func test_againstAnOlderServer_theBannerReadsTheLegacyFields() {
        let banner = GamePlayerBanner(game: GameFixture.game(score: GameLevels.threshold(of: 640), servesLadder: false))
        XCTAssertEqual(banner.level, 100)
        XCTAssertNil(banner.nextLevel)
        XCTAssertTrue(PlayerBannerCopy.accessibilityLabel(for: banner).contains(GameText.bannerTop))
    }

    func test_theShortTexts_carryTheFormattedFigures_andOnlyForWhatExists() {
        let banner = completeBanner()
        let texts = PlayerBannerCopy.texts(for: banner)
        XCTAssertTrue(texts.points.contains(GameCopy.formatCount(banner.score)))
        XCTAssertEqual(texts.meeshes, GameCopy.formatCount(banner.meeshes ?? -1))
        XCTAssertEqual(texts.flameDays, GameCopy.formatCount(banner.flame?.days ?? -1))
        XCTAssertNotNil(texts.place)
        let bare = PlayerBannerCopy.texts(for: newPlayerBanner())
        XCTAssertNil(bare.meeshes)
        XCTAssertNil(bare.place)
        XCTAssertNil(bare.flameDays)
    }

    func test_theOrdinalFollowsTheRulesOfEachLanguage() {
        XCTAssertEqual(GameOrdinal.category(of: 1, languageCode: "en"), .one)
        XCTAssertEqual(GameOrdinal.category(of: 2, languageCode: "en"), .two)
        XCTAssertEqual(GameOrdinal.category(of: 3, languageCode: "en"), .few)
        XCTAssertEqual(GameOrdinal.category(of: 4, languageCode: "en"), .other)
        for teen in [11, 12, 13] { XCTAssertEqual(GameOrdinal.category(of: teen, languageCode: "en"), .other, "\(teen)") }
        XCTAssertEqual(GameOrdinal.category(of: 21, languageCode: "en"), .one)
        XCTAssertEqual(GameOrdinal.category(of: 22, languageCode: "en"), .two)
        XCTAssertEqual(GameOrdinal.category(of: 1, languageCode: "fr"), .one)
        XCTAssertEqual(GameOrdinal.category(of: 2, languageCode: "fr"), .other)
        for language in ["es", "pt", "it", "de", "ar"] {
            XCTAssertEqual(GameOrdinal.category(of: 1, languageCode: language), .other, language)
        }
    }

    func test_thePlace_carriesItsNumber_andEnglishNeverReadsTwoTh() {
        for place in [1, 2, 3, 4, 12, 21] {
            XCTAssertTrue(GameText.bannerPlace(count: place).contains(GameCopy.formatCount(place)), "\(place)")
        }
        let english = (1...4).map { GameText.bannerPlace(count: $0, languageCode: "en") }
        XCTAssertEqual(Set(english).count, 4, "1st, 2nd, 3rd et 4th se distinguent : \(english)")
    }

    // MARK: - De quelle couleur

    func test_theSurfaceIsOpaqueAndTintedByTheTier_inBothThemes() {
        for isDark in [false, true] {
            let spark = PlayerBannerStyle.surface(tier: .etincelle, isDark: isDark)
            let radiance = PlayerBannerStyle.surface(tier: .rayon, isDark: isDark)
            XCTAssertNotEqual(spark, radiance, "le palier teinte l'aplat (\(isDark ? "sombre" : "clair"))")
            var alpha: CGFloat = 0
            UIColor(spark).getRed(nil, green: nil, blue: nil, alpha: &alpha)
            XCTAssertEqual(alpha, 1, accuracy: 0.001, "un aplat opaque : la bande du haut le reprend")
        }
        XCTAssertNotEqual(PlayerBannerStyle.surface(tier: .eclat, isDark: false), PlayerBannerStyle.surface(tier: .eclat, isDark: true))
    }

    func test_theBlend_goesFromTheBaseToTheTint() {
        let base = UIColor(red: 1, green: 1, blue: 1, alpha: 1)
        let tint = UIColor(red: 0, green: 0.5, blue: 1, alpha: 1)
        func rgb(_ color: UIColor) -> [CGFloat] {
            var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
            color.getRed(&r, green: &g, blue: &b, alpha: &a)
            return [r, g, b]
        }
        func assertEqual(_ actual: [CGFloat], _ expected: [CGFloat], _ message: String = "", line: UInt = #line) {
            XCTAssertEqual(actual.count, expected.count, line: line)
            for (a, e) in zip(actual, expected) { XCTAssertEqual(a, e, accuracy: 0.001, message, line: line) }
        }
        assertEqual(rgb(PlayerBannerStyle.blend(base, tint, share: 0)), [1, 1, 1])
        assertEqual(rgb(PlayerBannerStyle.blend(base, tint, share: 1)), [0, 0.5, 1])
        assertEqual(rgb(PlayerBannerStyle.blend(base, tint, share: 0.5)), [0.5, 0.75, 1])
        assertEqual(rgb(PlayerBannerStyle.blend(base, tint, share: 4)), [0, 0.5, 1], "une part hors de [0, 1] est bornée")
    }

    func test_theTopBandTakesTheBannerSurface_afterTheCallAndTheAudio() {
        let surface = Color(.sRGB, red: 0.9, green: 0.95, blue: 0.8, opacity: 1)
        XCTAssertEqual(TopChromeTint.resolve(callIsActive: false, audio: nil, banner: surface)?.bandColor, surface)
        XCTAssertEqual(TopChromeTint.resolve(callIsActive: true, audio: nil, banner: surface), .call, "l'appel prime")
        XCTAssertNil(TopChromeTint.resolve(callIsActive: false, audio: nil, banner: nil), "sans bannière ni barre : aucune bande")
    }

    // MARK: - Comment elle se nourrit

    private final class FakeSource: PlayerBannerSourcing, @unchecked Sendable {
        var cachedBlock: GameBlock?
        var fetchedBlock: GameBlock?
        private(set) var cachedCalls = 0
        private(set) var fetchCalls = 0

        func cached() async -> GameBlock? {
            cachedCalls += 1
            return cachedBlock
        }

        func fetch() async -> GameBlock? {
            fetchCalls += 1
            return fetchedBlock
        }
    }

    /// Ce que le serveur dit de « Jeu masqué » (`GET /me/game/privacy`) ; `nil` hors ligne ou sur un refus.
    @MainActor
    private final class FakeSettings: PlayerBannerSettingsReading {
        var hidden: Bool? = false
        private(set) var calls = 0

        func servedHidden() async -> Bool? {
            calls += 1
            return hidden
        }
    }

    private func store(_ source: FakeSource, settings: FakeSettings? = nil, interval: TimeInterval = 45,
                       clock: @escaping () -> Date = { Date() }) -> PlayerBannerStore {
        PlayerBannerStore(source: source, settings: settings ?? FakeSettings(), minimumInterval: interval, now: clock)
    }

    func test_theCacheIsPaintedFirst_thenTheNetworkCorrectsIt() async {
        let source = FakeSource()
        source.cachedBlock = GameFixture.game(score: 121_800)
        source.fetchedBlock = GameFixture.game(score: 14_000)
        let sut = store(source)
        XCTAssertNil(sut.banner, "avant toute lecture : rien, jamais un squelette")

        await sut.readCache()
        XCTAssertEqual(sut.banner?.score, 121_800, "le cache, même périmé, se peint tout de suite")
        XCTAssertEqual(source.fetchCalls, 0)

        await sut.revalidate()
        XCTAssertEqual(sut.banner?.score, 14_000)
    }

    func test_anEmptyCacheAndAnUnreachableServer_paintNothing() async {
        let sut = store(FakeSource())
        await sut.activate()
        XCTAssertNil(sut.banner)
    }

    func test_aFailedRevalidation_keepsWhatIsShown() async {
        let source = FakeSource()
        source.cachedBlock = GameFixture.game(score: 121_800)
        let sut = store(source)
        await sut.readCache()
        await sut.revalidate(force: true)
        XCTAssertEqual(sut.banner?.score, 121_800, "une coupure ne retire rien")
    }

    func test_revalidationIsThrottled_exceptWhenForced() async {
        let source = FakeSource()
        source.fetchedBlock = GameFixture.game()
        var now = Date(timeIntervalSince1970: 1_790_000_000)
        let sut = store(source, interval: 60, clock: { now })

        await sut.revalidate()
        await sut.revalidate()
        XCTAssertEqual(source.fetchCalls, 1, "deux appels dans la minute : une seule requête")

        await sut.revalidate(force: true)
        XCTAssertEqual(source.fetchCalls, 2, "une notification de palier force la relecture")

        now = now.addingTimeInterval(61)
        await sut.revalidate()
        XCTAssertEqual(source.fetchCalls, 3)
    }

    func test_whileTheGameIsHidden_theStoreReadsNothingAndAsksNothing() async {
        let source = FakeSource()
        source.cachedBlock = GameFixture.game()
        source.fetchedBlock = GameFixture.game()
        let sut = store(source)
        sut.setSuspended(true)
        await sut.activate()
        await sut.readCache()
        await sut.revalidate(force: true)
        XCTAssertEqual(source.cachedCalls, 0)
        XCTAssertEqual(source.fetchCalls, 0, "« Jeu masqué » : aucune requête")
        XCTAssertNil(sut.banner)

        sut.setSuspended(false)
        await sut.activate()
        XCTAssertNotNil(sut.banner)
    }

    /// Le web relit les réglages servis là où la bannière se monte (`useGameSettings`). Sans cette lecture, un jeu
    /// masqué depuis un AUTRE appareil — ou avant une réinstallation — gardait sa bannière et ses requêtes jusqu'à
    /// la première ouverture de Progression.
    func test_aGameHiddenElsewhere_isLearnedFromTheServer_andTheBannerLeavesWithoutAskingForTheGame() async {
        let source = FakeSource()
        source.cachedBlock = GameFixture.game()
        source.fetchedBlock = GameFixture.game()
        let settings = FakeSettings()
        settings.hidden = true
        let sut = store(source, settings: settings)

        await sut.activate()
        XCTAssertNil(sut.banner, "« Jeu masqué » servi par le compte : rien")
        XCTAssertEqual(source.fetchCalls, 0, "le jeu n'est pas demandé une fois le serveur entendu")

        await sut.revalidate(force: true)
        await sut.readCache()
        XCTAssertEqual(source.fetchCalls, 0)
        XCTAssertNil(sut.banner)
    }

    func test_anUnreadableSetting_keepsTheLastKnownState() async {
        let source = FakeSource()
        source.fetchedBlock = GameFixture.game(score: 14_000)
        let settings = FakeSettings()
        settings.hidden = nil
        let sut = store(source, settings: settings)
        await sut.activate()
        XCTAssertEqual(sut.banner?.score, 14_000, "hors ligne, la copie de l'appareil reste maîtresse")
    }

    func test_theServedSettingsAreReread_atMostEveryFiveMinutes() async {
        let source = FakeSource()
        source.fetchedBlock = GameFixture.game()
        let settings = FakeSettings()
        var now = Date(timeIntervalSince1970: 1_790_000_000)
        let sut = store(source, settings: settings, interval: 60, clock: { now })

        await sut.revalidate()
        now = now.addingTimeInterval(61)
        await sut.revalidate()
        XCTAssertEqual(source.fetchCalls, 2)
        XCTAssertEqual(settings.calls, 1, "le jeu se revalide, les réglages servis ne se relisent pas à chaque fois")

        now = now.addingTimeInterval(PlayerBannerStore.settingsInterval)
        await sut.revalidate()
        XCTAssertEqual(settings.calls, 2)
    }

    // MARK: - Où elle est montée

    private var iosRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    }

    private func source(_ relative: String) throws -> String {
        try String(contentsOf: iosRoot.appendingPathComponent(relative), encoding: .utf8)
    }

    func test_theSlotSitsInTheTopStack_afterTheCallPillAndTheMiniPlayer() throws {
        let layer = try source("Meeshy/Features/Main/Views/RootLayers/CallPresentationLayer.swift")
        let pill = try XCTUnwrap(layer.range(of: "FloatingCallPillView(callManager")?.lowerBound)
        let mini = try XCTUnwrap(layer.range(of: "MiniAudioPlayerBar(")?.lowerBound)
        let banner = try XCTUnwrap(layer.range(of: "PlayerBannerSlot(")?.lowerBound)
        XCTAssertLessThan(pill, mini)
        XCTAssertLessThan(mini, banner, "l'appel prime, puis l'audio, puis la bannière")
        XCTAssertTrue(layer.contains("audioBarContext == nil"), "la bannière cède quand l'audio AFFICHÉ est là")
        XCTAssertTrue(layer.contains("banner: bannerSurface"), "la bande de la barre d'état reprend l'aplat de la bannière")
    }

    func test_bothRootsTellTheLayerWhetherTheScreenHostsTheBanner() throws {
        for root in ["Meeshy/Features/Main/Views/RootLayers/RootViewLayers.swift",
                     "Meeshy/Features/Main/Views/RootLayers/iPadRootViewLayers.swift"] {
            let text = try source(root)
            XCTAssertTrue(text.contains("playerBannerHosted:"), "\(root) doit dire à la couche si l'écran porte la bannière")
            XCTAssertTrue(text.contains("router.openGame(at: .progressionConcept($0.concept))"),
                          "\(root) : chaque pièce ouvre SA fiche, au-dessus de Progression (#9564, #10846)")
        }
    }

    func test_theSlotWakesNeitherTheCacheNorTheNetwork_unlessTheScreenHostsTheBanner() throws {
        let host = try source("Meeshy/Features/Game/PlayerBannerHost.swift")
        XCTAssertTrue(host.contains("guard isHosted, !hidden else { return }"),
                      "un fil, Progression ou une visionneuse ne lisent ni le cache ni le réseau ; « Jeu masqué » non plus")
        XCTAssertTrue(host.contains("hosted: isHosted"), "le retour sur un écran principal relance la lecture")
    }

    /// Une source dont la lecture réseau attend qu'on la libère : le temps d'ouvrir un fil pendant qu'elle court.
    @MainActor
    private final class HeldSource: PlayerBannerSourcing {
        private let block: GameBlock
        private var waiting: CheckedContinuation<Void, Never>?
        private(set) var isFetching = false

        init(block: GameBlock) { self.block = block }

        func cached() async -> GameBlock? { block }

        func fetch() async -> GameBlock? {
            isFetching = true
            await withCheckedContinuation { waiting = $0 }
            return block
        }

        func release() {
            waiting?.resume()
            waiting = nil
        }
    }

    @MainActor
    private final class SlotScreen: ObservableObject {
        @Published var isHosted = true
        @Published var isFree = true
        var surface: Color?
    }

    private struct SlotHarness: View {
        @ObservedObject var screen: SlotScreen
        let store: PlayerBannerStore

        var body: some View {
            PlayerBannerSlot(isHosted: screen.isHosted, isFree: screen.isFree, topInset: 0, onSelect: { _ in },
                             onSurfaceChange: { screen.surface = $0 }, store: store)
        }
    }

    /// Le bandeau monté dans une fenêtre, sa lecture réseau en vol ; `leave` se joue pendant, la réponse arrive après.
    private func surfaceAfter(_ leave: (SlotScreen) -> Void) async throws -> Color? {
        let source = HeldSource(block: GameFixture.game(score: 121_800))
        let store = PlayerBannerStore(source: source, settings: FakeSettings())
        let screen = SlotScreen()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: SlotHarness(screen: screen, store: store))
        window.isHidden = false
        defer {
            source.release()
            window.rootViewController = nil
            window.isHidden = true
        }
        for _ in 0..<60 where !(source.isFetching && screen.surface != nil) { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertTrue(source.isFetching, "la revalidation est en vol")
        XCTAssertNotNil(screen.surface, "la bannière est à l'écran")

        leave(screen)
        for _ in 0..<60 where screen.surface != nil { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertNil(screen.surface, "elle part aussitôt")

        source.release()
        try await Task.sleep(for: .milliseconds(500))
        return screen.surface
    }

    func test_aThreadOpenedWhileTheNetworkAnswers_neverGetsTheBannerBack() async throws {
        let surface = try await surfaceAfter { $0.isHosted = false }
        XCTAssertNil(surface, "la réponse arrivée après coup ne repose pas la bannière sur le fil (#26270)")
    }

    func test_anAudioStartedWhileTheNetworkAnswers_keepsTheTopForItself() async throws {
        let surface = try await surfaceAfter { $0.isFree = false }
        XCTAssertNil(surface, "ni sur l'audio ou l'appel qui vient de prendre le haut")
    }

    func test_theSlotNeverReadsTheWindowInsetsItself() throws {
        let host = try source("Meeshy/Features/Game/PlayerBannerHost.swift")
        XCTAssertFalse(host.contains("DeviceLayout.safeAreaTop"), "lire l'encart de la fenêtre clé depuis l'intérieur fige la vue (#8772) : il est mesuré par préférence")
        XCTAssertTrue(host.contains("meeshyWithAnimation(PlayerBannerMotion.animation"), "la sortie s'anime par l'état AFFICHÉ, sous la racine du mouvement, pas par une .animation(value:)")
        XCTAssertFalse(host.contains(".animation(TopChromeBarMotion"), "une .animation(value:) n'anime pas une sortie (#9048)")
        XCTAssertFalse(host.contains(".animation(PlayerBannerMotion"), "idem pour la sortie lente : un changement d'état fait sous withAnimation")
    }

    /// #9536 : le fond du bandeau est la bannière de profil du joueur, en translucide.
    func test_theBarPutsTheProfileBannerUnderTheInformation() throws {
        let host = try source("Meeshy/Features/Game/PlayerBannerHost.swift")
        XCTAssertTrue(host.contains("backdrop: AuthManager.shared.currentUser?.banner"), "la bannière de profil de l'utilisateur est le fond")
    }

    // MARK: - À l'ouverture seulement, et seulement ce qui a du sens (#9536)

    /// Un joueur qui n'a rien fait : niveau 1, aucun point, aucune Meesh, aucune Gloire, aucune Flamme — et aucun acte servi
    /// (serveur antérieur à #17370 : le premier Rêve a ses propres témoins).
    private func emptyBlock() -> GameBlock {
        GameFixture.game(score: 0, glory: 0, held: 0, flameDays: 0, flameStatus: .none, missions: [])
    }

    func test_aNewPlayer_seesThePieceOfTheirFirstDream() async {
        let first = GameFixture.game(score: 25, glory: 0, held: 0, flameDays: 0, flameStatus: .none,
                                     missions: [GameFixture.mission(id: "m0")], rerollAvailable: false)
        let source = FakeSource()
        source.cachedBlock = first
        source.fetchedBlock = first
        let sut = store(source)
        await sut.activate()
        XCTAssertEqual(sut.banner?.dailyMission, GamePlayerBanner.DailyMission(done: 0, total: 1),
                       "le premier Rêve (#17370) a sa pièce, « 0 sur 1 », dès les premières étincelles")
    }

    func test_aPlayerWhoDidNothingYet_hasNoBannerAtAll() async {
        let source = FakeSource()
        source.cachedBlock = emptyBlock()
        source.fetchedBlock = emptyBlock()
        let sut = store(source)
        await sut.activate()
        XCTAssertNil(sut.banner, "toutes les données à zéro : aucun bandeau")
    }

    func test_aBannerThatLosesEverything_goesAway() async {
        let source = FakeSource()
        source.cachedBlock = GameFixture.game()
        let sut = store(source)
        await sut.readCache()
        XCTAssertNotNil(sut.banner)
        source.cachedBlock = emptyBlock()
        await sut.readCache()
        XCTAssertNil(sut.banner, "un jeu remis à zéro retire le bandeau")
    }

    func test_theOpeningHoldsTheBannerThirtySeconds_thenItLeavesAndTheNetworkIsLeftAlone() async {
        let source = FakeSource()
        source.fetchedBlock = GameFixture.game()
        var now = Date(timeIntervalSince1970: 1_790_000_000)
        let sut = store(source, interval: 1, clock: { now })
        XCTAssertTrue(sut.lingering, "à l'ouverture de l'app : le bandeau est tenu")
        XCTAssertEqual(sut.openingRemaining, 30, accuracy: 0.001)

        now = now.addingTimeInterval(29)
        sut.closeOpeningIfDue()
        XCTAssertTrue(sut.lingering, "29 s : il reste")

        now = now.addingTimeInterval(2)
        sut.closeOpeningIfDue()
        XCTAssertFalse(sut.lingering, "au-delà de 30 s : il s'en va")

        await sut.revalidate(force: true)
        XCTAssertEqual(source.fetchCalls, 0, "un bandeau qui ne paraîtra plus ne demande rien au réseau")
    }

    func test_aRealAbsenceReopensTheBanner_aShortOneDoesNot() async {
        let source = FakeSource()
        source.fetchedBlock = GameFixture.game()
        var now = Date(timeIntervalSince1970: 1_790_000_000)
        let sut = store(source, interval: 1, clock: { now })

        now = now.addingTimeInterval(40)
        sut.closeOpeningIfDue()
        XCTAssertFalse(sut.lingering)

        sut.appWentAway()
        now = now.addingTimeInterval(20)
        await sut.appCameBack()
        XCTAssertFalse(sut.lingering, "vingt secondes d'absence : pas une vraie absence")
        XCTAssertEqual(sut.openingGeneration, 0)

        sut.appWentAway()
        now = now.addingTimeInterval(GamePlayerBannerOpening.realAbsence + 1)
        await sut.appCameBack()
        XCTAssertTrue(sut.lingering, "une vraie absence rouvre le bandeau")
        XCTAssertEqual(sut.openingGeneration, 1, "et relance la minuterie de trente secondes")
        XCTAssertEqual(sut.openingRemaining, 30, accuracy: 0.001)
        XCTAssertEqual(source.fetchCalls, 1, "au retour, le jeu est relu en silence")
        XCTAssertNotNil(sut.banner)
    }

    /// Le sommeil de la minuterie ne compte pas le temps où l'appareil dort : sans cette relecture au retour, un
    /// bandeau ouvert depuis deux minutes restait encore le reliquat de ses trente secondes (#9536).
    func test_aShortAbsenceThatOutlivesTheOpening_closesTheBannerOnReturn_withoutWaitingForTheTimer() async {
        let source = FakeSource()
        source.fetchedBlock = GameFixture.game()
        var now = Date(timeIntervalSince1970: 1_790_000_000)
        let sut = store(source, interval: 1, clock: { now })

        now = now.addingTimeInterval(10)
        sut.appWentAway()
        now = now.addingTimeInterval(120)
        await sut.appCameBack()

        XCTAssertFalse(sut.lingering, "trente secondes sont passées depuis l'ouverture : le bandeau s'en va au retour")
        XCTAssertEqual(sut.openingGeneration, 0, "deux minutes ne sont pas une vraie absence : rien ne se rouvre")
        XCTAssertEqual(source.fetchCalls, 0, "et un bandeau qui ne paraîtra plus ne demande rien au réseau")
    }

    func test_aShortAbsenceInsideTheOpening_leavesTheBannerItsRemainingSeconds() async {
        let source = FakeSource()
        var now = Date(timeIntervalSince1970: 1_790_000_000)
        let sut = store(source, interval: 1, clock: { now })

        now = now.addingTimeInterval(5)
        sut.appWentAway()
        now = now.addingTimeInterval(10)
        await sut.appCameBack()

        XCTAssertTrue(sut.lingering, "quinze secondes après l'ouverture : il reste")
        XCTAssertEqual(sut.openingRemaining, 15, accuracy: 0.001)
    }

    // MARK: - Lisible sur la bannière de profil (#9536)

    func test_overTheProfileBanner_theSmallTextTakesTheInk_neverTheMutedTone() {
        let palette = PlayerBannerStyle.palette(tier: .eclat, isDark: false)
        XCTAssertEqual(PlayerBannerView.detailColor(palette: palette, overBackdrop: true), palette.ink,
                       "une image sous le texte lui prend son contraste : le petit texte passe à l'encre")
        XCTAssertEqual(PlayerBannerView.detailColor(palette: palette, overBackdrop: false), palette.muted,
                       "sur l'aplat seul, le ton discret reste")
    }

    // MARK: - L'Offrande, ouverte sur le bandeau (#18199)

    private func offeringStore(_ service: MockGameService, ids: [String] = ["id-1", "id-2", "id-3"]) -> (PlayerBannerStore, FakeSource) {
        let source = FakeSource()
        source.cachedBlock = GameFixture.game(chestStatus: .ready)
        var remaining = ids
        let sut = PlayerBannerStore(source: source, settings: FakeSettings(), minimumInterval: 45, now: { Date() },
                                    gameService: service, newRequestId: { remaining.isEmpty ? "id-x" : remaining.removeFirst() })
        return (sut, source)
    }

    func test_aReadyOffering_isAPieceOfTheBanner_rightAfterTheDream() async {
        let (sut, _) = offeringStore(MockGameService())
        await sut.readCache()
        let pieces = sut.banner?.pieces ?? []
        XCTAssertTrue(pieces.contains(.offering))
        XCTAssertEqual(pieces.firstIndex(of: .offering), pieces.firstIndex(of: .mission).map { $0 + 1 })
    }

    func test_openOffering_leavesTheBannerAtOnce_thenSaysTheServedReward() async {
        let service = MockGameService()
        let (sut, _) = offeringStore(service)
        await sut.readCache()
        let reward = DailyChest(points: 40, fragment: false, freeze: false)
        service.chestResult = .success(ChestClaimResponse(status: "claimed", reward: reward, score: 121_840))
        let probe = Probe<[GamePlayerBanner.Piece]>()
        service.duringChest = { probe.value = sut.banner?.pieces }

        await sut.openOffering()

        XCTAssertEqual(probe.value?.contains(.offering), false, "l'Offrande part AVANT la réponse")
        XCTAssertEqual(sut.offeringReward, 40)
        XCTAssertEqual(service.chestRequestIds, ["id-1"])
        sut.clearOfferingReward()
        XCTAssertNil(sut.offeringReward)
    }

    func test_aRefusedOffering_comesBack_andTheSameRequestIdIsReplayed() async {
        let service = MockGameService()
        let (sut, _) = offeringStore(service)
        await sut.readCache()
        service.chestResult = .failure(URLError(.notConnectedToInternet))

        await sut.openOffering()
        XCTAssertEqual(sut.banner?.pieces.contains(.offering), true, "un refus remet l'Offrande")
        XCTAssertNil(sut.offeringReward)

        service.chestResult = .success(ChestClaimResponse(status: "claimed", reward: DailyChest(points: 12, fragment: false, freeze: false), score: 121_812))
        await sut.openOffering()
        XCTAssertEqual(service.chestRequestIds, ["id-1", "id-1"], "un second toucher après une coupure rejoue la même demande")
    }

    func test_anOfferingThatIsNotReady_sendsNothing() async {
        let service = MockGameService()
        let source = FakeSource()
        source.cachedBlock = GameFixture.game(chestStatus: .claimed)
        let sut = PlayerBannerStore(source: source, settings: FakeSettings(), gameService: service)
        await sut.readCache()

        await sut.openOffering()

        XCTAssertTrue(service.chestRequestIds.isEmpty)
        XCTAssertEqual(sut.banner?.pieces.contains(.offering), false)
    }

    func test_theOfferingIsSaid_inTheBannerSentence_andByItsOwnButton() async {
        let (sut, _) = offeringStore(MockGameService())
        await sut.readCache()
        guard let banner = sut.banner else { return XCTFail("un bandeau était attendu") }
        XCTAssertTrue(PlayerBannerCopy.accessibilityLabel(for: banner).contains(PlayerBannerCopy.offeringReady))
        XCTAssertFalse(PlayerBannerCopy.pieceLabel(.offering, banner).isEmpty)
        XCTAssertEqual(PlayerBannerCopy.texts(for: banner, offeringReward: 40).offeringReward, "+40")
    }

    // MARK: - Le bandeau revient quand quelque chose change (#17366, retouche 3)

    private func day(done: Int, chest: GameBlock.Chest.Status = .locked, flame: FlameStatus = .lit) -> GameBlock {
        GameFixture.game(flameStatus: flame, missions: (1...3).map { GameFixture.mission(id: "m\($0)", completed: $0 <= done) },
                         chestStatus: chest)
    }

    /// Un magasin dont l'ouverture est déjà passée : le bandeau s'en est allé.
    private func afterTheOpening(_ source: FakeSource, clock: @escaping () -> Date) async -> PlayerBannerStore {
        let sut = store(source, clock: clock)
        await sut.readCache()
        return sut
    }

    func test_anActDoneAfterTheOpening_recallsTheBannerAFewSeconds_thenItLeavesOnItsOwn() async {
        let source = FakeSource()
        source.cachedBlock = day(done: 1)
        var now = Date(timeIntervalSince1970: 1_790_000_000)
        let sut = await afterTheOpening(source, clock: { now })
        now = now.addingTimeInterval(31)
        sut.closeOpeningIfDue()
        XCTAssertFalse(sut.lingering)
        let generation = sut.openingGeneration

        source.cachedBlock = day(done: 2)
        await sut.readCache()
        XCTAssertTrue(sut.lingering, "un acte réalisé fait revenir le bandeau")
        XCTAssertEqual(sut.openingRemaining, GameBannerRecall.seconds, accuracy: 0.001)
        XCTAssertGreaterThan(sut.openingGeneration, generation, "la minuterie de l'hôte repart")

        now = now.addingTimeInterval(GameBannerRecall.seconds - 1)
        sut.closeOpeningIfDue()
        XCTAssertTrue(sut.lingering, "quelques secondes : il reste")
        now = now.addingTimeInterval(2)
        sut.closeOpeningIfDue()
        XCTAssertFalse(sut.lingering, "puis il repart seul")
    }

    func test_theOfferingBecomingReady_andTheFlameAtRisk_recallTheBanner() async {
        let source = FakeSource()
        source.cachedBlock = day(done: 2)
        var now = Date(timeIntervalSince1970: 1_790_000_000)
        let sut = await afterTheOpening(source, clock: { now })
        now = now.addingTimeInterval(31)
        sut.closeOpeningIfDue()

        source.cachedBlock = day(done: 3, chest: .ready)
        await sut.readCache()
        XCTAssertTrue(sut.lingering, "l'Offrande prête fait revenir le bandeau")

        now = now.addingTimeInterval(GameBannerRecall.seconds + 1)
        sut.closeOpeningIfDue()
        XCTAssertFalse(sut.lingering)
        source.cachedBlock = day(done: 3, chest: .ready, flame: .atRisk)
        await sut.readCache()
        XCTAssertTrue(sut.lingering, "la Flamme à risque fait revenir le bandeau")
    }

    func test_duringTheOpening_aRecallShortensNothing() async {
        let source = FakeSource()
        source.cachedBlock = day(done: 1)
        let now = Date(timeIntervalSince1970: 1_790_000_000)
        let sut = await afterTheOpening(source, clock: { now })
        source.cachedBlock = day(done: 2)
        await sut.readCache()
        XCTAssertEqual(sut.openingRemaining, 30, accuracy: 0.001, "les trente secondes de l'ouverture restent")
    }

    func test_whatAlreadyShowedOrFallsBack_recallsNothing() async {
        let source = FakeSource()
        source.cachedBlock = day(done: 3, chest: .ready)
        var now = Date(timeIntervalSince1970: 1_790_000_000)
        let sut = await afterTheOpening(source, clock: { now })
        now = now.addingTimeInterval(31)
        sut.closeOpeningIfDue()
        await sut.readCache()
        XCTAssertFalse(sut.lingering, "le même bloc relu ne rappelle rien")
        source.cachedBlock = day(done: 0)
        await sut.readCache()
        XCTAssertFalse(sut.lingering, "un nouveau jour ne rappelle rien")
    }

    func test_pullingTheList_recallsTheBanner_unlessTheGameIsHidden() async {
        let source = FakeSource()
        source.cachedBlock = day(done: 1)
        var now = Date(timeIntervalSince1970: 1_790_000_000)
        let sut = await afterTheOpening(source, clock: { now })
        now = now.addingTimeInterval(31)
        sut.closeOpeningIfDue()
        sut.recall()
        XCTAssertTrue(sut.lingering, "tirer la liste rappelle le bandeau")

        now = now.addingTimeInterval(GameBannerRecall.seconds + 1)
        sut.closeOpeningIfDue()
        sut.setSuspended(true)
        sut.recall()
        XCTAssertFalse(sut.lingering, "« Jeu masqué » : rien ne le rappelle")
    }

    func test_aServedGameUpdate_isAdoptedWithoutARequest_andAnOlderRevisionIsIgnored() async {
        let source = FakeSource()
        source.cachedBlock = day(done: 1)
        var now = Date(timeIntervalSince1970: 1_790_000_000)
        let sut = await afterTheOpening(source, clock: { now })
        now = now.addingTimeInterval(31)
        sut.closeOpeningIfDue()

        sut.adoptServed(GameUpdatedEvent(gameRevision: 7, reason: "mission", game: day(done: 2)))
        XCTAssertTrue(sut.lingering, "un acte arrivé par game:updated rappelle le bandeau")
        XCTAssertEqual(source.fetchCalls, 0, "aucune requête ne part pour lui")

        now = now.addingTimeInterval(GameBannerRecall.seconds + 1)
        sut.closeOpeningIfDue()
        sut.adoptServed(GameUpdatedEvent(gameRevision: 6, reason: "mission", game: day(done: 1)))
        sut.adoptServed(GameUpdatedEvent(gameRevision: 6, reason: "mission", game: day(done: 3)))
        XCTAssertFalse(sut.lingering, "un état plus ancien ne se rejoue pas")
    }

    func test_missionsAdvanced_afterTheOpeningHasLeft_rereadsTheNetworkAndAdoptsTheServedGame() async {
        let source = FakeSource()
        source.cachedBlock = day(done: 1)
        source.fetchedBlock = day(done: 2)
        var now = Date(timeIntervalSince1970: 1_790_000_000)
        let sut = await afterTheOpening(source, clock: { now })
        now = now.addingTimeInterval(31)
        sut.closeOpeningIfDue()
        XCTAssertFalse(sut.lingering)

        await sut.missionsAdvanced()

        XCTAssertEqual(source.fetchCalls, 1, "un défi qui avance relit le jeu, même bandeau parti")
        XCTAssertEqual(sut.banner, GamePlayerBanner.make(game: day(done: 2)))
    }

    func test_missionsAdvanced_insideTheThrottleWindow_stillRereadsTheNetwork() async {
        let source = FakeSource()
        source.fetchedBlock = day(done: 1)
        let now = Date(timeIntervalSince1970: 1_790_000_000)
        let sut = store(source, interval: 600, clock: { now })
        await sut.revalidate()

        await sut.missionsAdvanced()

        XCTAssertEqual(source.fetchCalls, 2, "la cadence de la revalidation ne retient pas un défi qui a bougé")
    }

    func test_missionsAdvanced_whileTheGameIsHidden_asksNothing() async {
        let source = FakeSource()
        source.fetchedBlock = day(done: 1)
        let sut = store(source)
        sut.setSuspended(true)

        await sut.missionsAdvanced()

        XCTAssertEqual(source.fetchCalls, 0, "« Jeu masqué » : aucune requête")
        XCTAssertNil(sut.banner)
    }

    func test_theConversationListPull_asksTheBannerToComeBack() throws {
        let list = try source("Meeshy/Features/Main/ViewModels/ConversationListViewModel+Loading.swift")
        XCTAssertTrue(list.contains("post(name: .playerBannerRecallRequested"), "tirer la liste rappelle le bandeau")
        let host = try source("Meeshy/Features/Game/PlayerBannerHost.swift")
        XCTAssertTrue(host.contains("publisher(for: .playerBannerRecallRequested)"), "le magasin du bandeau l'entend")
        XCTAssertTrue(host.contains("publisher(for: .gameStateUpdated)"), "et suit l'état du jeu servi")
        XCTAssertTrue(host.contains("publisher(for: .gameMissionsUpdated)"), "et relit le jeu quand un défi avance, partout dans l'app")
    }
}
