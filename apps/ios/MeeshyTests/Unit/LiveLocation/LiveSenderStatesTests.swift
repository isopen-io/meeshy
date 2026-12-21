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

    func test_footnote_staticCard_hasNoFooter() {
        XCTAssertNil(BubbleLocationFootnote.of(phase: nil, isMe: true, endsAt: now, now: now))
        XCTAssertNil(BubbleLocationFootnote.of(phase: nil, isMe: false, endsAt: now, now: now))
    }

    func test_footnote_someoneElsesRunningShare_hasNoFooter() {
        let until = now.addingTimeInterval(600)
        XCTAssertNil(BubbleLocationFootnote.of(phase: .live(until: until, updatedAt: now.addingTimeInterval(-30)),
                                               isMe: false, endsAt: until, now: now))
        XCTAssertNil(BubbleLocationFootnote.of(phase: .waiting(until: until), isMe: false, endsAt: until, now: now))
    }

    func test_footnote_myRunningShare_saysTheMinutesLeft_roundedUp() {
        let until = now.addingTimeInterval(22.5 * 60)
        XCTAssertEqual(BubbleLocationFootnote.of(phase: .live(until: until, updatedAt: nil), isMe: true, endsAt: until,
                                                 now: now),
                       .remaining(minutes: 23))
        XCTAssertEqual(BubbleLocationFootnote.of(phase: .live(until: now.addingTimeInterval(20), updatedAt: nil),
                                                 isMe: true, endsAt: until, now: now),
                       .remaining(minutes: 1))
    }

    func test_footnote_endedShare_saysWhenItEnded_neverWhenItWasSent() {
        let endsAt = now.addingTimeInterval(-600)
        XCTAssertEqual(BubbleLocationFootnote.of(phase: .ended, isMe: false, endsAt: endsAt, now: now), .endedAt(endsAt))
        XCTAssertEqual(BubbleLocationFootnote.of(phase: .ended, isMe: true, endsAt: endsAt, now: now), .endedAt(endsAt))
    }

    func test_footnote_myShareStoppedBeforeItsTerm_neverAnnouncesAFutureEnd() {
        let endsAt = now.addingTimeInterval(1_800)
        XCTAssertEqual(BubbleLocationFootnote.of(phase: .ended, isMe: true, endsAt: endsAt, now: now), .ended)
    }

    func test_footnote_text_dropsTheUpdateTime_andDatesTheEnd() {
        let endsAt = now.addingTimeInterval(-3_600)
        let calendar = Calendar(identifier: .gregorian)
        let ended = BubbleLocationFootnote.endedAt(endsAt).text(now: now, calendar: calendar)
        XCTAssertTrue(ended.contains(LocationDayTime.text(endsAt, now: now, calendar: calendar)), ended)
        let remaining = BubbleLocationFootnote.remaining(minutes: 12).text(now: now)
        XCTAssertTrue(remaining.contains(BubbleLocationFootnoteCopy.duration(minutes: 12, locale: .current)), remaining)
        XCTAssertFalse(remaining.contains(" · "), remaining)
        XCTAssertNotEqual(BubbleLocationFootnote.ended.text(now: now), ended)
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
