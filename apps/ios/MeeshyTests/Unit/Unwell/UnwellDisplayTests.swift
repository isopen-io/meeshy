import UserNotifications
import XCTest
import MeeshySDK
@testable import Meeshy

/// Ce qui se montre de « je ne me sens pas bien » (#18749) et ce qu'un push en fait : rien sans état ni passé
/// `expiresAt`, l'heure de début au format du lecteur, l'annonce qui nomme sans jamais montrer d'identifiant ; un push
/// `circle_signal` ou sa levée se lit sans personne d'autre que celle qu'il nomme, et son toucher ouvre la conversation
/// directe — chargée, sinon connue de la passerelle —, la fiche à défaut. Les attendus ne dépendent pas de la langue du
/// poste : ils lisent l'heure dans la phrase, jamais la phrase entière.
@MainActor
final class UnwellDisplayTests: XCTestCase {

    private let since = Date(timeIntervalSince1970: 1_800_000_000)
    private let paris = TimeZone(identifier: "Europe/Paris")!
    private let french = Locale(identifier: "fr_FR")

    private func state(expiresIn: TimeInterval = UnwellContract.stateTtl) -> UnwellState {
        UnwellState(userId: "peer", since: since, expiresAt: since.addingTimeInterval(expiresIn))
    }

    private func after(_ minutes: Double) -> Date { since.addingTimeInterval(minutes * 60) }

    // MARK: - L'état d'un Sang

    func test_visible_nothingWithoutAState_orPastItsExpiry() {
        XCTAssertNil(UnwellDisplay.visible(nil, at: since))
        XCTAssertNil(UnwellDisplay.visible(state(expiresIn: 60), at: after(2)))
        XCTAssertEqual(UnwellDisplay.visible(state(), at: after(30)), state())
    }

    func test_headline_carriesTheStartClock_inTheReadersFormat() {
        let clock = UnwellDisplay.clock(since, now: after(30), locale: french, timeZone: paris)

        let headline = UnwellWording.headline(state(), now: after(30), locale: french, timeZone: paris)

        XCTAssertTrue(headline.contains(clock), "« … depuis \(clock) », reçu « \(headline) »")
        XCTAssertFalse(headline.contains("%@"))
    }

    func test_clock_isTheMotionRule_soTheThreeStatesReadAlike() {
        XCTAssertEqual(UnwellDisplay.clock(since, now: after(26 * 60), locale: french, timeZone: paris),
                       MotionDisplay.clock(since, now: after(26 * 60), locale: french, timeZone: paris))
    }

    func test_ownSince_carriesTheStartClock() {
        let clock = UnwellDisplay.clock(since, now: after(5), locale: french, timeZone: paris)

        let line = UnwellWording.ownSince(since, now: after(5), locale: french, timeZone: paris)

        XCTAssertTrue(line.contains(clock))
    }

    func test_pillLabel_namesThePerson() {
        XCTAssertTrue(UnwellWording.pillLabel(name: "Awa").contains("Awa"))
    }

    func test_pillLabel_withoutAName_saysSomeoneClose_andDiffersFromTheNamedOne() {
        let anonymous = UnwellWording.pillLabel(name: nil)

        XCTAssertFalse(anonymous.isEmpty)
        XCTAssertEqual(UnwellWording.pillLabel(name: ""), anonymous)
        XCTAssertFalse(anonymous.contains("%@"))
    }

    func test_ownDeclaration_isOpen_untilItsExpiry() {
        let declaration = UnwellOwnDeclaration(since: since, expiresAt: after(60))

        XCTAssertTrue(declaration.isOpen(at: after(59)))
        XCTAssertFalse(declaration.isOpen(at: after(60)))
    }

    // MARK: - La SyncPill

    func test_feedEntry_isAWarning_withoutActivityDots_keyedByPerson() {
        let entry = UnwellAnnouncementFeed.entry(for: UnwellPillAnnouncement(userId: "peer", label: "Awa", expiresAt: since))

        XCTAssertEqual(entry.id, "unwell.peer")
        XCTAssertEqual(entry.label, "Awa")
        XCTAssertFalse(entry.showsActivityDots)
    }

    func test_feed_post_replacesThePersonsPreviousAnnouncement() {
        let feed = UnwellAnnouncementFeed(now: { [since] in since })

        feed.post(userId: "peer", label: "a")
        feed.post(userId: "peer", label: "b")

        XCTAssertEqual(feed.current.map(\.label), ["b"])
    }

    func test_feed_expireDue_dropsWhatHasPassedItsLifetime() {
        var instant = since
        let feed = UnwellAnnouncementFeed(now: { instant })
        feed.post(userId: "peer", label: "a")

        instant = since.addingTimeInterval(UnwellAnnouncementFeed.lifetime + 1)
        feed.expireDue()

        XCTAssertTrue(feed.current.isEmpty, "une annonce passe, elle ne devient jamais un état")
    }

    // MARK: - Le push

    func test_circleSignalPush_readsTheSignal_andItsClearing() {
        XCTAssertEqual(CircleSignalPush(userInfo: ["type": "circle_signal", "userId": "peer"])?.kind, .declared)
        XCTAssertEqual(CircleSignalPush(userInfo: ["type": "circle_signal_cleared", "userId": "peer"])?.kind, .cleared)
        XCTAssertEqual(CircleSignalPush(userInfo: ["type": "circle_signal", "userId": "peer"])?.userId, "peer")
    }

    func test_circleSignalPush_ignoresOtherPushes_andPushesWithoutAPerson() {
        XCTAssertNil(CircleSignalPush(userInfo: ["type": "fall_detected", "userId": "peer"]))
        XCTAssertNil(CircleSignalPush(userInfo: ["type": "circle_signal"]))
        XCTAssertNil(CircleSignalPush(userInfo: ["type": "circle_signal", "userId": ""]))
    }

    func test_category_hasNoAction_andANeutralHiddenPreview() {
        let category = CircleSignalNotificationCategory.category(bundle: .main)

        XCTAssertEqual(category.identifier, UnwellContract.circleSignalCategory)
        XCTAssertTrue(category.actions.isEmpty)
        XCTAssertFalse(category.hiddenPreviewsBodyPlaceholder.isEmpty)
    }

    func test_tapUserId_readsBothKinds_only() {
        XCTAssertEqual(CircleSignalPushTap.userId(of: NotificationPayload(userInfo: ["type": "circle_signal", "userId": "peer"])), "peer")
        XCTAssertEqual(CircleSignalPushTap.userId(of: NotificationPayload(userInfo: ["type": "circle_signal_cleared", "userId": "peer"])), "peer")
        XCTAssertNil(CircleSignalPushTap.userId(of: NotificationPayload(userInfo: ["type": "message", "userId": "peer"])))
        XCTAssertNil(CircleSignalPushTap.userId(of: NotificationPayload(userInfo: ["type": "circle_signal"])))
    }

    private enum Opened: Equatable {
        case conversation(String)
        case profile(String)
    }

    private func open(loaded: MeeshyConversation?, existing: MeeshyConversation?) async -> (Opened?, Int) {
        var opened: Opened?
        var existingCalls = 0
        await CircleSignalPushTap.open(
            userId: "peer",
            loaded: { _ in loaded },
            existing: { _ in
                existingCalls += 1
                return existing
            },
            openConversation: { opened = .conversation($0.id) },
            openProfile: { opened = .profile($0) }
        )
        return (opened, existingCalls)
    }

    func test_tapOpen_prefersTheLoadedDirectConversation_withoutAskingTheServer() async {
        let (opened, existingCalls) = await open(loaded: MeeshyConversation(id: "loaded", identifier: "loaded", type: .direct),
                                                 existing: MeeshyConversation(id: "served", identifier: "served", type: .direct))

        XCTAssertEqual(opened, .conversation("loaded"))
        XCTAssertEqual(existingCalls, 0)
    }

    func test_tapOpen_otherwiseOpensTheDirectConversationTheServerKnows() async {
        let (opened, _) = await open(loaded: nil, existing: MeeshyConversation(id: "served", identifier: "served", type: .direct))

        XCTAssertEqual(opened, .conversation("served"))
    }

    func test_tapOpen_withoutAnyConversation_opensTheProfile_neverCreatesOne() async {
        let (opened, _) = await open(loaded: nil, existing: nil)

        XCTAssertEqual(opened, .profile("peer"), "jamais une conversation créée d'office, jamais un toucher muet")
    }
}
