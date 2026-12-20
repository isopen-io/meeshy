import XCTest
import MeeshySDK
@testable import Meeshy

/// Un géocodeur qui répond `found`, après `delay`, et compte qui l'a sollicité.
private final class CountingLocator: LiveDestinationLocating, @unchecked Sendable {
    private let lock = NSLock()
    private var calls = 0
    let found: StickerLiveTarget?
    let delay: Duration

    init(found: StickerLiveTarget?, delay: Duration = .zero) {
        self.found = found
        self.delay = delay
    }

    var count: Int { lock.withLock { calls } }

    func target(of place: String) async -> StickerLiveTarget? {
        lock.withLock { calls += 1 }
        guard delay > .zero else { return found }
        do { try await Task.sleep(for: delay) } catch { return nil }
        return found
    }
}

/// Un géocodeur SOURD à l'annulation : il répond quand il veut, comme un appel du système qui ne la relaie pas.
private struct DeafLocator: LiveDestinationLocating {
    func target(of place: String) async -> StickerLiveTarget? {
        await withCheckedContinuation { continuation in
            DispatchQueue.global().asyncAfter(deadline: .now() + 2) { continuation.resume(returning: nil) }
        }
    }
}

@MainActor
final class LiveSenderStatesTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private let lea = "6a0ad86a6e21a483b4443d12"

    private func session(latitude: Double = 45.7578, minutesLeft: Double = 30, updatedMinutesAgo: Double = 0,
                         device: LiveDeviceState? = LiveDeviceState(battery: 45, charging: true, network: .wifi))
        -> ActiveLiveLocation {
        ActiveLiveLocation(userId: lea, username: "lea", latitude: latitude, longitude: 4.832,
                           expiresAt: now.addingTimeInterval(minutesLeft * 60),
                           startedAt: now.addingTimeInterval(-3_600),
                           lastUpdated: now.addingTimeInterval(-updatedMinutesAgo * 60), device: device)
    }

    func test_state_liveSession_servesPositionAndPhone() {
        let store = LiveSenderStates()
        store.update([session()], isEndToEnd: false)
        let state = store.state(of: lea, at: now)
        XCTAssertEqual(state?.latitude, 45.7578)
        XCTAssertEqual(state?.device?.batteryText, "45 % ⚡")
    }

    // MARK: La carte en direct du fil (#24831)

    func test_lastPoint_liveSession_servesWhereAndWhen() {
        let store = LiveSenderStates()
        store.update([session(updatedMinutesAgo: 1)], isEndToEnd: false)
        XCTAssertEqual(store.lastPoint(of: lea, at: now),
                       LiveSenderPoint(latitude: 45.7578, longitude: 4.832, updatedAt: now.addingTimeInterval(-60)))
    }

    func test_lastPoint_staleSession_servesNothing() {
        let store = LiveSenderStates()
        store.update([session(updatedMinutesAgo: 6)], isEndToEnd: false)
        XCTAssertNil(store.lastPoint(of: lea, at: now))
    }

    private func phase(minutesAgo: Double = 5, isMe: Bool = false, myShareMinutesLeft: Double? = nil,
                       point: LiveSenderPoint? = nil) -> BubbleLiveLocationPhase {
        BubbleLiveLocationPhase.of(live: SharedPlaceLive(durationMinutes: 15),
                                   sentAt: now.addingTimeInterval(-minutesAgo * 60), now: now, isMe: isMe,
                                   myShareExpiresAt: myShareMinutesLeft.map { now.addingTimeInterval($0 * 60) },
                                   lastPoint: point)
    }

    func test_phase_peerWithAFreshPoint_isLiveUntilTheWindowEnds() {
        let point = LiveSenderPoint(latitude: 1, longitude: 2, updatedAt: now.addingTimeInterval(-30))
        XCTAssertEqual(phase(point: point), .live(until: now.addingTimeInterval(600), updatedAt: point.updatedAt))
    }

    func test_phase_peerWithoutAFreshPoint_isWaiting() {
        XCTAssertEqual(phase(), .waiting(until: now.addingTimeInterval(600)))
    }

    func test_phase_pastTheWindow_isEnded_evenWithAPoint() {
        let point = LiveSenderPoint(latitude: 1, longitude: 2, updatedAt: now)
        XCTAssertEqual(phase(minutesAgo: 16, point: point), .ended)
    }

    func test_phase_myCard_isEndedOnceMyShareStops() {
        XCTAssertEqual(phase(isMe: true, myShareMinutesLeft: nil), .ended)
        XCTAssertEqual(phase(isMe: true, myShareMinutesLeft: 3), .live(until: now.addingTimeInterval(180), updatedAt: nil))
    }

    func test_shownPlace_followsTheFreshPoint_whileLive_andKeepsTheCardOnceEnded() {
        let card = SharedPlace(latitude: 10, longitude: 20, live: SharedPlaceLive(durationMinutes: 15))
        let point = LiveSenderPoint(latitude: 11, longitude: 21, updatedAt: now)
        let following = BubbleLiveLocationPhase.shownPlace(card, phase: .live(until: now, updatedAt: now), lastPoint: point)
        XCTAssertEqual(following.latitude, 11)
        XCTAssertEqual(following.live, card.live)
        XCTAssertEqual(BubbleLiveLocationPhase.shownPlace(card, phase: .ended, lastPoint: point), card)
    }

    func test_footnote_staticCard_saysWhenItWasSent_andNoRemainingTime() {
        let sentAt = now.addingTimeInterval(-3600)
        let footnote = BubbleLocationFootnote.of(phase: nil, sentAt: sentAt, now: now)
        XCTAssertEqual(footnote, BubbleLocationFootnote(updatedAt: sentAt, remainingMinutes: nil, isEnded: false))
    }

    func test_footnote_livePeer_saysItsLastPointAndTheMinutesLeft_roundedUp() {
        let updatedAt = now.addingTimeInterval(-30)
        let footnote = BubbleLocationFootnote.of(phase: .live(until: now.addingTimeInterval(22.5 * 60), updatedAt: updatedAt),
                                                 sentAt: now.addingTimeInterval(-300), now: now)
        XCTAssertEqual(footnote, BubbleLocationFootnote(updatedAt: updatedAt, remainingMinutes: 23, isEnded: false))
    }

    func test_footnote_aPointFromTheFuture_neverSaysALaterTimeThanNow() {
        let footnote = BubbleLocationFootnote.of(phase: .live(until: now.addingTimeInterval(600), updatedAt: now.addingTimeInterval(90)),
                                                 sentAt: now, now: now)
        XCTAssertEqual(footnote.updatedAt, now)
    }

    func test_footnote_myOwnLiveCard_hasNoUpdateTime_butStillTheMinutesLeft() {
        let footnote = BubbleLocationFootnote.of(phase: .live(until: now.addingTimeInterval(20), updatedAt: nil),
                                                 sentAt: now.addingTimeInterval(-60), now: now)
        XCTAssertNil(footnote.updatedAt)
        XCTAssertEqual(footnote.remainingMinutes, 1)
    }

    func test_footnote_waiting_keepsTheSendTime_andTheMinutesLeft() {
        let sentAt = now.addingTimeInterval(-120)
        let footnote = BubbleLocationFootnote.of(phase: .waiting(until: now.addingTimeInterval(600)), sentAt: sentAt, now: now)
        XCTAssertEqual(footnote, BubbleLocationFootnote(updatedAt: sentAt, remainingMinutes: 10, isEnded: false))
    }

    func test_footnote_ended_hasNoRemainingTime() {
        let sentAt = now.addingTimeInterval(-3600)
        XCTAssertEqual(BubbleLocationFootnote.of(phase: .ended, sentAt: sentAt, now: now),
                       BubbleLocationFootnote(updatedAt: sentAt, remainingMinutes: nil, isEnded: true))
    }

    func test_footnote_text_endsWithTheRemainingTime_whileLive_andSaysEndedOnceOver() {
        let locale = Locale(identifier: "fr_FR")
        let live = BubbleLocationFootnote(updatedAt: now, remainingMinutes: 12, isEnded: false).text(locale: locale)
        let ended = BubbleLocationFootnote(updatedAt: now, remainingMinutes: nil, isEnded: true).text(locale: locale)
        let bare = BubbleLocationFootnote(updatedAt: now, remainingMinutes: nil, isEnded: false).text(locale: locale)
        XCTAssertTrue(live.hasPrefix(bare + " · "), live)
        XCTAssertTrue(ended.hasPrefix(bare + " · "), ended)
        XCTAssertNotEqual(live, ended)
        XCTAssertFalse(bare.contains(" · "))
    }

    func test_state_encrypted_servesNothing() {
        let store = LiveSenderStates()
        store.update([session()], isEndToEnd: true)
        XCTAssertNil(store.state(of: lea, at: now))
    }

    func test_state_expiresWithTheSession_withoutAnyEvent() {
        let store = LiveSenderStates()
        store.update([session(minutesLeft: 2)], isEndToEnd: false)
        XCTAssertNotNil(store.state(of: lea, at: now))
        XCTAssertNil(store.state(of: lea, at: now.addingTimeInterval(3 * 60)))
    }

    func test_state_staleReading_isNotFollowed_likeThePeersPill() {
        let store = LiveSenderStates()
        store.update([session(updatedMinutesAgo: 4)], isEndToEnd: false)
        XCTAssertNotNil(store.state(of: lea, at: now))
        store.update([session(updatedMinutesAgo: LiveLocationPeers.staleAfter / 60 + 1)], isEndToEnd: false)
        XCTAssertNil(store.state(of: lea, at: now))
    }

    func test_state_sessionStops_removesIt() {
        let store = LiveSenderStates()
        store.update([session()], isEndToEnd: false)
        store.update([], isEndToEnd: false)
        XCTAssertNil(store.state(of: lea, at: now))
    }

    func test_follows_onlyTheMarkedFollowedDatum() {
        XCTAssertTrue(LiveSenderStates.follows(.route, slots: ["vivant": "distance", "lieu": "Lyon"]))
        XCTAssertTrue(LiveSenderStates.follows(.pile, slots: ["vivant": "batterie"]))
        XCTAssertFalse(LiveSenderStates.follows(.epingle, slots: ["vivant": "date", "lieu": "Tour Eiffel"]))
        XCTAssertFalse(LiveSenderStates.follows(.route, slots: ["lieu": "Lyon"]))
        XCTAssertFalse(LiveSenderStates.follows(.neon, slots: ["vivant": "heure"]))
    }

    func test_key_changesWhenThePhoneOrTheReadingChanges() {
        let before = LiveSenderStatesHost.key([session()], isEndToEnd: false)
        let phone = LiveSenderStatesHost.key([session(device: LiveDeviceState(battery: 40, network: .cellular))],
                                             isEndToEnd: false)
        XCTAssertNotEqual(before, phone)
        XCTAssertNotEqual(before, LiveSenderStatesHost.key([session(updatedMinutesAgo: 1)], isEndToEnd: false))
        XCTAssertNotEqual(before, LiveSenderStatesHost.key([session()], isEndToEnd: true))
    }

    // MARK: - La destination d'une route en direct

    private let lyon = StickerLiveTarget(latitude: 45.764, longitude: 4.8357)!
    private let liveRoute = ["vivant": "distance", "lieu": "Lyon"]

    func test_aimed_liveRoute_carriesItsDestination() async {
        let slots = await LiveRouteTarget.aimed(.route, slots: liveRoute, isEndToEnd: false,
                                                locator: CountingLocator(found: lyon))
        XCTAssertEqual(StickerLiveTarget.of(slots), lyon)
        XCTAssertEqual(slots["lieu"], "Lyon")
    }

    func test_aimed_encrypted_neverAsksTheGeocoder() async {
        let locator = CountingLocator(found: lyon)
        let slots = await LiveRouteTarget.aimed(.route, slots: liveRoute, isEndToEnd: true, locator: locator)
        XCTAssertEqual(locator.count, 0)
        XCTAssertEqual(slots, liveRoute)
    }

    func test_aimed_frozenOrPlaceless_leavesSlotsAlone() async {
        let locator = CountingLocator(found: lyon)
        let frozen = await LiveRouteTarget.aimed(.route, slots: ["lieu": "Lyon"], isEndToEnd: false, locator: locator)
        XCTAssertNil(StickerLiveTarget.of(frozen))
        let placeless = await LiveRouteTarget.aimed(.route, slots: ["vivant": "distance"], isEndToEnd: false,
                                                    locator: locator)
        XCTAssertNil(StickerLiveTarget.of(placeless))
        XCTAssertEqual(locator.count, 0)
    }

    func test_aimed_slowGeocoder_sendsWithoutDestination() async {
        let slots = await LiveRouteTarget.aimed(.route, slots: liveRoute, isEndToEnd: false,
                                                locator: CountingLocator(found: lyon, delay: .seconds(5)),
                                                patience: .milliseconds(50))
        XCTAssertNil(StickerLiveTarget.of(slots))
    }

    func test_aimed_geocoderDeafToCancellation_stillReturnsWithinPatience() async {
        let start = ContinuousClock.now
        let slots = await LiveRouteTarget.aimed(.route, slots: liveRoute, isEndToEnd: false,
                                                locator: DeafLocator(), patience: .milliseconds(50))
        XCTAssertLessThan(ContinuousClock.now - start, .milliseconds(1_000))
        XCTAssertNil(StickerLiveTarget.of(slots))
    }
}
