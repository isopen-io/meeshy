import XCTest
import MeeshySDK
@testable import Meeshy

/// #25336 — la pastille porte seule les signaux d'état, chaque famille se règle,
/// la frappe par destination.
@MainActor
final class SyncPillCategoryTests: XCTestCase {

    nonisolated deinit {}

    // MARK: - Fabriques

    private func typing(_ conversationId: String) -> SyncPillEntry {
        SyncPillEntry(id: "typing.\(conversationId)", label: "@ana", iconName: nil, dotStyle: .brand,
                      source: .conversation(id: conversationId, messageId: nil))
    }

    private func entry(_ id: String, _ category: SyncPillCategory, dot: SyncPillDotStyle = .brand) -> SyncPillEntry {
        SyncPillEntry(id: id, label: id, iconName: nil, dotStyle: dot, source: nil, category: category)
    }

    private func prefs(_ change: (inout SyncPillPreferences) -> Void = { _ in }) -> SyncPillPreferences {
        var value = SyncPillPreferences.defaults
        change(&value)
        return value
    }

    private func ids(_ entries: [SyncPillEntry]) -> [String] { entries.map(\.id) }

    // MARK: - Familles déduites

    func test_inferredCategory_readsTheShapeOfTheEntry() {
        XCTAssertEqual(typing("c1").category, .typing)
        XCTAssertEqual(SyncPillEntry(id: "status.offline", label: "", iconName: nil, dotStyle: .warning, source: nil).category, .connection)
        XCTAssertEqual(SyncPillEntry(id: "ofqm_1", label: "", iconName: nil, dotStyle: .brand, source: nil).category, .outbox)
        XCTAssertEqual(SyncPillEntry(id: "ofqm_2", label: "", iconName: nil, dotStyle: .error, source: nil).category, .outboxFailure)
    }

    // MARK: - Destination de la frappe

    func test_typingDestination_mapsEachConversationType() {
        XCTAssertEqual(SyncPillTypingDestination.of(.direct), .direct)
        XCTAssertEqual(SyncPillTypingDestination.of(.bot), .direct)
        XCTAssertEqual(SyncPillTypingDestination.of(.group), .group)
        for type: MeeshyConversation.ConversationType in [.public, .global, .community, .channel, .broadcast] {
            XCTAssertEqual(SyncPillTypingDestination.of(type), .community, "\(type)")
        }
        XCTAssertEqual(SyncPillTypingDestination.of(nil), .group, "une conversation inconnue se tait par défaut")
    }

    func test_defaults_announceTypingOnlyInTheInbox() {
        let entries = [typing("dm"), typing("grp"), typing("com")]
        let visible = SyncPillFilter.visible(entries, preferences: .defaults,
                                             typingDestinations: ["dm": .direct, "grp": .group, "com": .community])
        XCTAssertEqual(ids(visible), ["typing.dm"])
    }

    func test_typingInGroupsEnabled_showsGroupTyping() {
        let visible = SyncPillFilter.visible([typing("grp")], preferences: prefs { $0.typingInGroups = true },
                                             typingDestinations: ["grp": .group])
        XCTAssertEqual(ids(visible), ["typing.grp"])
    }

    func test_typingEverywhereOff_silencesEvenTheInbox() {
        let off = prefs { $0.typingInDirect = false }
        XCTAssertTrue(SyncPillFilter.visible([typing("dm")], preferences: off, typingDestinations: ["dm": .direct]).isEmpty)
        XCTAssertFalse(off.shows(.typing))
    }

    // MARK: - Familles réglables, familles toujours visibles

    func test_silencedFamilies_disappear() {
        let all = prefs {
            $0.showsConnection = false; $0.showsOutbox = false; $0.showsCloseOnes = false; $0.showsGame = false
        }
        let entries = [entry("status.offline", .connection), entry("ofqm_1", .outbox),
                       entry("battery", .closeOnes), entry("act", .game)]
        XCTAssertTrue(SyncPillFilter.visible(entries, preferences: all, typingDestinations: [:]).isEmpty)
    }

    func test_failuresAndSafetyAlerts_cannotBeSilenced() {
        let silent = prefs {
            $0.showsConnection = false; $0.showsOutbox = false; $0.showsCloseOnes = false; $0.showsGame = false
            $0.typingInDirect = false
        }
        let entries = [entry("ofqm_dead", .outboxFailure, dot: .error), entry("fall", .safety, dot: .error)]
        XCTAssertEqual(Set(ids(SyncPillFilter.visible(entries, preferences: silent, typingDestinations: [:]))),
                       ["ofqm_dead", "fall"])
        XCTAssertFalse(SyncPillCategory.outboxFailure.isSilenceable)
        XCTAssertFalse(SyncPillCategory.safety.isSilenceable)
    }

    func test_safetyAlert_leadsTheRotation_othersKeepTheirOrder() {
        let entries = [entry("status.offline", .connection), entry("ofqm_1", .outbox), entry("fall", .safety, dot: .error),
                       entry("battery", .closeOnes)]
        XCTAssertEqual(ids(SyncPillFilter.visible(entries, preferences: .defaults, typingDestinations: [:])),
                       ["fall", "status.offline", "ofqm_1", "battery"])
    }

    // MARK: - Taille : une seule au repos, la grande pour la frappe

    func test_metrics_announcementsStayCompact_typingGrows() {
        let announcement = SyncPillAnnouncement(category: .closeOnes, label: "Ana a peu de batterie").entry
        let act = SyncPillAnnouncement(category: .game, label: "Acte II · 3 sur 5").entry
        XCTAssertEqual(SyncPillMetrics.for(entries: [announcement, act]), .compact)
        XCTAssertEqual(SyncPillMetrics.for(entries: [announcement, typing("dm")]), .typing)
    }

    // MARK: - Réglages : persistance et compatibilité

    func test_preferencesStore_persistsAndReloads() {
        let defaults = UserDefaults(suiteName: "SyncPillCategoryTests.\(UUID().uuidString)")!
        let store = SyncPillPreferencesStore(defaults: defaults)
        XCTAssertEqual(store.preferences, .defaults)
        store.update { $0.typingInGroups = true; $0.showsGame = false }
        let reloaded = SyncPillPreferencesStore(defaults: defaults)
        XCTAssertTrue(reloaded.preferences.typingInGroups)
        XCTAssertFalse(reloaded.preferences.showsGame)
    }

    func test_preferences_missingFieldTakesItsDefault_unreadablePayloadGivesDefaults() throws {
        let partial = try JSONDecoder().decode(SyncPillPreferences.self, from: Data(#"{"showsGame":false}"#.utf8))
        XCTAssertFalse(partial.showsGame)
        XCTAssertTrue(partial.typingInDirect)
        XCTAssertFalse(partial.typingInGroups)

        let defaults = UserDefaults(suiteName: "SyncPillCategoryTests.\(UUID().uuidString)")!
        defaults.set(Data("pas du json".utf8), forKey: SyncPillPreferencesStore.storageKey)
        XCTAssertEqual(SyncPillPreferencesStore.load(from: defaults), .defaults)
    }
}

/// #25336 — les annonces passagères : entrée, remplacement, ouverture, sortie.
@MainActor
final class SyncPillAnnouncementsTests: XCTestCase {

    nonisolated deinit {}

    @MainActor
    private final class Recorder {
        var values: [String] = []
        nonisolated deinit {}
    }

    private func makeSUT(preferences: SyncPillPreferences = .defaults)
        -> (sut: SyncPillAnnouncements, spoken: () -> [String]) {
        let spoken = Recorder()
        let sut = SyncPillAnnouncements(preferences: { preferences },
                                        speak: { spoken.values.append($0) },
                                        sleep: { _ in await Task.yield(); return false })
        return (sut, { spoken.values })
    }

    func test_post_entersTheRotation_andIsSpokenOnce() {
        let (sut, spoken) = makeSUT()
        sut.post(SyncPillAnnouncement(id: "a", category: .closeOnes, label: "Ana dort"), open: nil)
        XCTAssertEqual(sut.current.map(\.id), ["a"])
        XCTAssertEqual(spoken(), ["Ana dort"])
    }

    func test_post_ofASilencedFamily_isDropped() {
        var muted = SyncPillPreferences.defaults
        muted.showsCloseOnes = false
        let (sut, spoken) = makeSUT(preferences: muted)
        sut.post(SyncPillAnnouncement(id: "a", category: .closeOnes, label: "Ana dort"), open: nil)
        XCTAssertTrue(sut.current.isEmpty)
        XCTAssertTrue(spoken().isEmpty)
    }

    func test_post_ofASafetyAlert_passesEvenWhenCloseOnesAreMuted() {
        var muted = SyncPillPreferences.defaults
        muted.showsCloseOnes = false
        let (sut, _) = makeSUT(preferences: muted)
        sut.post(SyncPillAnnouncement(id: "fall", category: .safety, label: "Ana est tombée"), open: nil)
        XCTAssertEqual(sut.current.map(\.id), ["fall"])
    }

    func test_post_sameId_replacesThePreviousOne() {
        let (sut, _) = makeSUT()
        sut.post(SyncPillAnnouncement(id: "a", category: .closeOnes, label: "20 %"), open: nil)
        sut.post(SyncPillAnnouncement(id: "a", category: .closeOnes, label: "10 %"), open: nil)
        XCTAssertEqual(sut.current.map(\.label), ["10 %"])
    }

    func test_open_runsTheDestination_andLeavesTheRotation() {
        let (sut, _) = makeSUT()
        let opened = Recorder()
        sut.post(SyncPillAnnouncement(id: "a", category: .closeOnes, label: "Ana"), open: { opened.values.append("a") })
        XCTAssertEqual(sut.current.first?.entry.tapOutcome, .openAnnouncement(id: "a"))
        XCTAssertTrue(sut.open(id: "a"))
        XCTAssertEqual(opened.values, ["a"])
        XCTAssertTrue(sut.current.isEmpty)
    }

    func test_open_withoutDestination_returnsFalse_andStays() {
        let (sut, _) = makeSUT()
        sut.post(SyncPillAnnouncement(id: "act", category: .game, label: "Acte II"), open: nil)
        XCTAssertFalse(sut.open(id: "act"))
        XCTAssertEqual(sut.current.count, 1)
    }

    func test_expiry_removesTheAnnouncement() async {
        let sut = SyncPillAnnouncements(preferences: { .defaults }, speak: { _ in }, sleep: { _ in true })
        sut.post(SyncPillAnnouncement(id: "a", category: .closeOnes, label: "Ana"), open: nil)
        let expectation = expectation(description: "sortie")
        Task { @MainActor in
            while !sut.current.isEmpty { await Task.yield() }
            expectation.fulfill()
        }
        await fulfillment(of: [expectation], timeout: 2)
    }

    func test_lifetime_alertsStayLonger() {
        XCTAssertGreaterThan(SyncPillAnnouncement(category: .safety, label: "").lifetime,
                             SyncPillAnnouncement(category: .closeOnes, label: "").lifetime)
    }

    // MARK: - Les annonceurs écrivent dans la pastille

    func test_closeOneAnnouncer_mapsAlertsToSafety_andInfoToCloseOnes() {
        let alert = LiveCloseOneAnnouncer.announcement(for: CloseOneToast(userId: "u1", label: "Chute", destination: .map, isAlert: true))
        XCTAssertEqual(alert.category, .safety)
        XCTAssertEqual(alert.dotStyle, .error)
        let info = LiveCloseOneAnnouncer.announcement(for: CloseOneToast(userId: "u1", label: "Batterie", destination: .profile))
        XCTAssertEqual(info.category, .closeOnes)
        XCTAssertEqual(info.label, "Batterie")
        XCTAssertNotEqual(alert.id, info.id, "une alerte ne remplace pas une information du même proche")
    }

    func test_closeOneAnnouncer_postsIntoThePill_withItsDestination() {
        let (pill, _) = makeSUT()
        let opened = Recorder()
        let opener = CloseOneToastOpener(openProfile: { opened.values.append($0) }, openMap: { _ in }, openConversation: { _ in })
        LiveCloseOneAnnouncer(opener: opener, pill: pill)
            .announce(CloseOneToast(userId: "u1", label: "Batterie", destination: .profile))
        XCTAssertEqual(pill.current.map(\.label), ["Batterie"])
        XCTAssertTrue(pill.open(id: pill.current[0].id))
        XCTAssertEqual(opened.values, ["u1"])
    }

    func test_phoneReachabilityAnnouncer_postsIntoThePill_asCloseOnes() {
        let (pill, _) = makeSUT()
        LivePhoneReachabilityAnnouncer(pill: pill)
            .announce(PhoneReachabilityToast(userId: "u1", kind: .reachable, message: "Ana est de nouveau joignable"))
        XCTAssertEqual(pill.current.first?.category, .closeOnes)
        XCTAssertEqual(pill.current.first?.dotStyle, .success)
    }

    func test_actAdvance_isAGameAnnouncement() {
        let advance = GameActAdvance(difficulty: .medium, progress: 3, target: 5)
        let announcement = ConversationActAdvancePill.announcement(for: advance)
        XCTAssertEqual(announcement.category, .game)
        XCTAssertEqual(announcement.label, ConversationActAdvancePill.label(for: advance))
    }
}
