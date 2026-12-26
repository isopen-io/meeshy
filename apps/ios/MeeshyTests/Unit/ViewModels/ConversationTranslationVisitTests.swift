import XCTest
@testable import Meeshy
import MeeshySDK

/// Une visite du fil et son offre de tout traduire (#26427) : le compte des suites, la mémoire, l'horloge, l'écriture.
/// Les transitions elles-mêmes se prouvent sur la loi (`ConversationTranslationOfferVectorTests`).
@MainActor
final class ConversationTranslationVisitTests: XCTestCase {

    @MainActor
    private final class Bench {
        nonisolated deinit {}
        var settings = TranslationDisplayStore.Settings()
        var wasShown = false
        var writes: [UserStateMutation] = []
        var isKept = true
        var now = Date(timeIntervalSince1970: 1_000)
        var waited: [TimeInterval] = []
        /// La confirmation attend son échéance, ou la passe aussitôt.
        var expires = false

        func open(onScreen: Bool = true) -> ConversationTranslationVisit {
            let visit = ConversationTranslationVisit(.init(
                settings: { self.settings }, wasShown: { self.wasShown }, remember: { self.wasShown = true },
                write: { self.writes.append($0); return self.isKept },
                now: { self.now },
                wait: { duration in
                    self.waited.append(duration)
                    if !self.expires { try await Task.sleep(for: .seconds(3_600)) }
                }
            ))
            visit.placeIs(onScreen: onScreen)
            return visit
        }
    }

    private func waitUntil(_ condition: @MainActor () -> Bool) async {
        for _ in 0..<200 where !condition() { try? await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(condition())
    }

    private func offered(_ bench: Bench) -> ConversationTranslationVisit {
        let visit = bench.open()
        visit.translated(["a"], engine: .meeshy)
        visit.translated(["b"], engine: .meeshy)
        return visit
    }

    // MARK: - Le compte des suites

    func test_secondSuite_offers_andTheConversationRemembersIt() {
        let bench = Bench()
        let visit = bench.open()

        visit.translated(["a1", "a2"], engine: .meeshy)
        XCTAssertEqual(visit.offer, .none)
        XCTAssertFalse(bench.wasShown)

        visit.translated(["b1"], engine: .meeshy)
        XCTAssertEqual(visit.offer, .offer)
        XCTAssertTrue(bench.wasShown)
    }

    func test_sameSuite_evenGrownByHistory_countsOnce() {
        let visit = Bench().open()
        visit.translated(["a2", "a3"], engine: .meeshy)
        visit.translated(["a1", "a2", "a3"], engine: .meeshy)
        visit.translated(["a1"], engine: .meeshy)
        XCTAssertEqual(visit.offer, .none)
    }

    func test_engineRefusal_doesNotUseTheOfferUp() {
        let bench = Bench()
        let visit = bench.open()
        visit.translated(["a"], engine: .meeshy)
        visit.translated(["b"], engine: .none(.encrypted))
        XCTAssertEqual(visit.offer, .none)
        XCTAssertFalse(bench.wasShown)

        visit.translated(["b"], engine: .device(asksDownload: false, keepsResult: false))
        XCTAssertEqual(visit.offer, .offer)
    }

    /// Barre repliée, fil en lecture seule, sélection en cours : rien ne la montrerait.
    func test_hiddenBand_doesNotUseTheOfferUp() {
        let bench = Bench()
        let visit = bench.open(onScreen: false)
        visit.translated(["a"], engine: .meeshy)
        visit.translated(["b"], engine: .meeshy)
        XCTAssertEqual(visit.offer, .none)
        XCTAssertFalse(bench.wasShown)

        visit.placeIs(onScreen: true)
        visit.translated(["c"], engine: .meeshy)
        XCTAssertEqual(visit.offer, .offer)
    }

    func test_newVisit_countsFromZero_andAnOfferAlreadyShownNeverReturns() {
        let bench = Bench()
        let visit = bench.open()
        visit.translated(["a"], engine: .meeshy)
        visit.leave()
        visit.translated(["b"], engine: .meeshy)
        XCTAssertEqual(visit.offer, .none)

        bench.wasShown = true
        visit.translated(["c"], engine: .meeshy)
        XCTAssertEqual(visit.offer, .none)
    }

    func test_translatingAccount_orRuledConversation_isOfferedNothing() {
        for settings in [
            TranslationDisplayStore.Settings(account: .translated),
            TranslationDisplayStore.Settings(conversation: .original),
        ] {
            let bench = Bench()
            bench.settings = settings
            XCTAssertEqual(offered(bench).offer, .none)
        }
    }

    // MARK: - Activer, Annuler, et l'échéance

    func test_activate_writesTheConversationSetting_andConfirmsFiveSeconds() async {
        let bench = Bench()
        let visit = offered(bench)

        visit.tell(.activate)

        XCTAssertEqual(visit.offer, .confirmation(until: bench.now.addingTimeInterval(5)))
        await waitUntil { bench.writes == [.setTranslationDisplay("translated")] }
        await waitUntil { bench.waited == [5] }
    }

    func test_deadline_removesTheConfirmation_andKeepsTheSetting() async {
        let bench = Bench()
        bench.expires = true
        let visit = offered(bench)

        visit.tell(.activate)

        await waitUntil { visit.offer == .none }
        await waitUntil { bench.writes == [.setTranslationDisplay("translated")] }
    }

    func test_undo_returnsToTheGeneralSetting() async {
        let bench = Bench()
        let visit = offered(bench)
        visit.tell(.activate)
        bench.now += 2

        visit.tell(.undo)

        XCTAssertEqual(visit.offer, .none)
        await waitUntil { bench.writes == [.setTranslationDisplay("translated"), .setTranslationDisplay("inherit")] }
    }

    /// Le second toucher d'un double toucher sur « Activer » tombe sur « Annuler », qui vient de prendre sa place.
    func test_doubleTapOnActivate_doesNotUndoIt() async {
        let bench = Bench()
        let visit = offered(bench)
        visit.tell(.activate)
        bench.now += 0.2

        visit.tell(.undo)

        XCTAssertNotEqual(visit.offer, .none)
        await waitUntil { !bench.writes.isEmpty }
        XCTAssertEqual(bench.writes, [.setTranslationDisplay("translated")])
    }

    func test_refusedWrite_takesTheConfirmationAway() async {
        let bench = Bench()
        bench.isKept = false
        let visit = offered(bench)
        visit.tell(.activate)
        await waitUntil { visit.offer == .none }
    }

    func test_settingRuledElsewhere_removesTheOffer_butNotTheConfirmation() {
        let bench = Bench()
        let visit = offered(bench)
        bench.settings = .init(conversation: .original)
        visit.settingsChanged()
        XCTAssertEqual(visit.offer, .none)

        let other = Bench()
        let confirmed = offered(other)
        confirmed.tell(.activate)
        other.settings = .init(conversation: .translated)
        confirmed.settingsChanged()
        XCTAssertNotEqual(confirmed.offer, .none)
    }

    // MARK: - Une fois, sans insister

    func test_typingSendingClosingOrLeaving_removesIt_forGood() {
        let retreats: [(ConversationTranslationVisit) -> Void] = [
            { $0.tell(.typed) }, { $0.tell(.sent) }, { $0.tell(.closed) }, { $0.leave() },
        ]
        for retreat in retreats {
            let visit = offered(Bench())
            retreat(visit)
            XCTAssertEqual(visit.offer, .none)
            visit.translated(["c"], engine: .meeshy)
            visit.translated(["d"], engine: .meeshy)
            XCTAssertEqual(visit.offer, .none)
        }
    }

    func test_offerAndConfirmation_areEachAnnouncedOnce() {
        let bench = Bench()
        let visit = bench.open()
        XCTAssertFalse(visit.takesAnnouncement())
        visit.translated(["a"], engine: .meeshy)
        visit.translated(["b"], engine: .meeshy)
        XCTAssertTrue(visit.takesAnnouncement())
        XCTAssertFalse(visit.takesAnnouncement())
        visit.tell(.activate)
        XCTAssertTrue(visit.takesAnnouncement())
        XCTAssertFalse(visit.takesAnnouncement())
    }

    // MARK: - La mémoire

    private func makeDefaults() throws -> UserDefaults {
        let name = "meeshy.tests.translation-offer.\(UUID().uuidString)"
        addTeardownBlock { UserDefaults.standard.removePersistentDomain(forName: name) }
        return try XCTUnwrap(UserDefaults(suiteName: name))
    }

    func test_memory_isKeptPerConversationAndPerAccount_andSurvivesARelaunch() throws {
        let defaults = try makeDefaults()
        ConversationTranslationOfferMemory(defaults: defaults).remember("c1", for: "alice")

        let relaunched = ConversationTranslationOfferMemory(defaults: defaults)
        XCTAssertTrue(relaunched.wasShown("c1", to: "alice"))
        XCTAssertFalse(relaunched.wasShown("c2", to: "alice"))
        XCTAssertFalse(relaunched.wasShown("c1", to: "bob"))
    }

    func test_memory_isBounded_andForgetsTheOldest() throws {
        let memory = ConversationTranslationOfferMemory(defaults: try makeDefaults())
        (0...ConversationTranslationOfferMemory.capacity).forEach { memory.remember("c\($0)", for: "alice") }
        XCTAssertFalse(memory.wasShown("c0", to: "alice"))
        XCTAssertTrue(memory.wasShown("c\(ConversationTranslationOfferMemory.capacity)", to: "alice"))
    }

    /// Comme les autres mémoires locales de l'app : la déconnexion n'en laisse rien sur l'appareil.
    func test_memory_leavesWithTheSession() throws {
        let defaults = try makeDefaults()
        let memory = ConversationTranslationOfferMemory(defaults: defaults)
        memory.remember("c1", for: "alice")
        memory.remember("c2", for: "bob")
        defaults.set(["c1"], forKey: ConversationComposerFoldMemory.storageKey)

        ConversationTranslationOfferMemory.purgeAll(in: defaults)

        XCTAssertFalse(memory.wasShown("c1", to: "alice"))
        XCTAssertFalse(memory.wasShown("c2", to: "bob"))
        XCTAssertEqual(defaults.stringArray(forKey: ConversationComposerFoldMemory.storageKey), ["c1"])
    }
}
