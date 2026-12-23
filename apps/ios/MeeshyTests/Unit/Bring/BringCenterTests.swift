import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// Le Bring sur iOS (#13936) : un Bring sonne UNE fois, cesse d'un geste chez tous, cesse seul à `expiresAt`, et un
/// Bring déjà arrêté ne resonne jamais — même quand son push arrive après son arrêt.
@MainActor
final class BringCenterTests: XCTestCase {

    private struct Rig {
        let sut: BringCenter
        let service: MockBringService
        let ringer: FakeBringRinger
        let clock: Clock
        let rings: PassthroughSubject<BringRing, Never>
        let stops: PassthroughSubject<BringStopped, Never>
        let alarm: MockBringAlarmScheduler
        let portraits: FakeBringPortraits
        let notices: FakeBringNotices
    }

    final class Clock: @unchecked Sendable {
        var now = Date(timeIntervalSince1970: 1_800_000_000)
    }

    private func makeRig(people: [CirclePerson] = [], appIsActive: Bool = true, alarmsOn: Bool = false,
                         portraits: FakeBringPortraits = FakeBringPortraits()) -> Rig {
        let service = MockBringService()
        let ringer = FakeBringRinger()
        let clock = Clock()
        let rings = PassthroughSubject<BringRing, Never>()
        let stops = PassthroughSubject<BringStopped, Never>()
        let alarm = MockBringAlarmScheduler()
        let notices = FakeBringNotices()
        let sut = BringCenter(
            service: service,
            people: FakeCirclePeople(people),
            portraits: portraits,
            notices: notices,
            ringer: ringer,
            ringEvents: rings.eraseToAnyPublisher(),
            stoppedEvents: stops.eraseToAnyPublisher(),
            alarms: alarmsOn ? BringAlarmCoordinator(scheduler: alarm, enabled: true) : .inert,
            isAppActive: { appIsActive },
            now: { clock.now }
        )
        return Rig(sut: sut, service: service, ringer: ringer, clock: clock, rings: rings, stops: stops, alarm: alarm,
                   portraits: portraits, notices: notices)
    }

    private func ring(_ id: String = "b1", from: String = "alice", in seconds: TimeInterval = 120, clock: Clock) -> BringRing {
        let formatter = ISO8601DateFormatter()
        return BringRing(
            bringId: id, fromUserId: from, toUserId: "me",
            sentAt: formatter.string(from: clock.now),
            expiresAt: formatter.string(from: clock.now.addingTimeInterval(seconds))
        )
    }

    private func settle() async {
        for _ in 0..<5 { await Task.yield() }
        try? await Task.sleep(nanoseconds: 50_000_000)
    }

    func test_aRing_showsTheScreenAndRings() {
        let rig = makeRig()

        rig.sut.receive(ring(clock: rig.clock), name: "Alice")

        XCTAssertEqual(rig.sut.incoming?.id, "b1")
        XCTAssertEqual(rig.sut.incoming?.name, "Alice")
        XCTAssertTrue(rig.ringer.isRinging)
    }

    func test_theSameBringFromSocketAndPush_ringsOnce() {
        let rig = makeRig()
        let bring = ring(clock: rig.clock)

        rig.sut.receive(bring)
        rig.sut.receive(push: BringRing(push: [
            "type": "bring", "bringId": "b1", "fromUserId": "alice",
            "sentAt": bring.sentAt, "expiresAt": bring.expiresAt,
        ]), stopped: nil, name: "Alice", avatarURL: "")

        XCTAssertEqual(rig.ringer.starts, 1)
    }

    func test_stop_isOneGesture_optimistic_andPropagated() async {
        let rig = makeRig()
        rig.sut.receive(ring(clock: rig.clock))

        rig.sut.stop(bringId: "b1")

        XCTAssertNil(rig.sut.incoming)
        XCTAssertFalse(rig.ringer.isRinging)
        await settle()
        XCTAssertEqual(rig.service.stopped, ["b1"])
    }

    func test_aStoppedBring_neverRingsAgain_evenWhenItsPushArrivesLate() {
        let rig = makeRig()
        let bring = ring(clock: rig.clock)
        rig.sut.receive(bring)
        rig.sut.didStop("b1")

        rig.sut.receive(bring)

        XCTAssertNil(rig.sut.incoming)
        XCTAssertEqual(rig.ringer.starts, 1)
    }

    func test_aStopReceivedBeforeItsRing_onTheSocket_neverRings() async {
        let rig = makeRig()

        rig.stops.send(BringStopped(bringId: "b1", fromUserId: "alice", toUserId: "me", reason: .sender))
        rig.rings.send(ring(clock: rig.clock))
        await settle()

        XCTAssertNil(rig.sut.incoming)
        XCTAssertEqual(rig.ringer.starts, 0)
    }

    func test_aStoppedPushBeforeItsRingPush_neverRings_norPostsAnAlarm() async {
        let rig = makeRig(appIsActive: false, alarmsOn: true)
        let stopped = BringStopped(bringId: "b1", fromUserId: "alice", toUserId: "me", reason: .sender)

        rig.sut.receive(push: nil, stopped: stopped, name: nil, avatarURL: nil)
        rig.sut.receive(push: ring(clock: rig.clock), stopped: nil, name: "Alice", avatarURL: nil)
        await settle()

        XCTAssertNil(rig.sut.incoming)
        XCTAssertEqual(rig.ringer.starts, 0)
        let scheduled = await rig.alarm.scheduled
        XCTAssertTrue(scheduled.isEmpty)
    }

    func test_bringStoppedOnTheSocket_stopsTheRinging() async {
        let rig = makeRig()
        rig.sut.receive(ring(clock: rig.clock))

        rig.stops.send(BringStopped(bringId: "b1", fromUserId: "alice", toUserId: "me", reason: .sender))
        await settle()

        XCTAssertNil(rig.sut.incoming)
        XCTAssertFalse(rig.ringer.isRinging)
    }

    func test_bringRingOnTheSocket_reachesTheCenter() async {
        let rig = makeRig()

        rig.rings.send(ring(clock: rig.clock))
        await settle()

        XCTAssertEqual(rig.sut.incoming?.id, "b1")
    }

    func test_theRinging_stopsAlone_atExpiresAt_withoutAnyEvent() {
        let rig = makeRig()
        rig.sut.receive(ring(in: 120, clock: rig.clock))

        rig.clock.now = rig.clock.now.addingTimeInterval(121)
        rig.sut.expireDue()

        XCTAssertNil(rig.sut.incoming)
        XCTAssertFalse(rig.ringer.isRinging)
    }

    func test_anAlreadyExpiredBring_doesNotRing() {
        let rig = makeRig()

        rig.sut.receive(ring(in: -1, clock: rig.clock))

        XCTAssertNil(rig.sut.incoming)
        XCTAssertEqual(rig.ringer.starts, 0)
    }

    func test_withoutAServedName_theCachesNameThePerson() async {
        let rig = makeRig(people: [CirclePerson(id: "alice", name: "Alice Martin", username: "alice", avatarURL: nil)])

        rig.sut.receive(ring(clock: rig.clock))
        await settle()

        XCTAssertEqual(rig.sut.incoming?.name, "Alice Martin")
    }

    func test_outgoing_isKeptUntilCancelled_andCancelStopsIt() async {
        let rig = makeRig()
        let sent = BringSent(bringId: "b9", toUserId: "bob", sentAt: "", expiresAt: ISO8601DateFormatter().string(from: rig.clock.now.addingTimeInterval(120)), perDay: 1, remainingToday: 0)

        rig.sut.didSend(sent)
        XCTAssertEqual(rig.sut.outgoing["bob"], sent)

        rig.sut.cancelOutgoing(to: "bob")
        XCTAssertNil(rig.sut.outgoing["bob"])
        await settle()
        XCTAssertEqual(rig.service.stopped, ["b9"])
    }

    func test_outgoing_endsWhenTheRecipientStopsIt() {
        let rig = makeRig()
        let sent = BringSent(bringId: "b9", toUserId: "bob", sentAt: "", expiresAt: ISO8601DateFormatter().string(from: rig.clock.now.addingTimeInterval(120)), perDay: 1, remainingToday: 0)
        rig.sut.didSend(sent)

        rig.sut.didStop("b9")

        XCTAssertNil(rig.sut.outgoing["bob"])
    }

    func test_handlesPush_onlyTheTwoBringTypes() {
        XCTAssertTrue(BringCenter.handlesPush(["type": "bring"]))
        XCTAssertTrue(BringCenter.handlesPush(["type": "bring_stopped"]))
        XCTAssertFalse(BringCenter.handlesPush(["type": "new_message"]))
        XCTAssertFalse(BringCenter.handlesPush([:]))
    }

    // MARK: - L'alarme système (#17442)

    func test_inTheBackground_aRing_postsTheSystemAlarm() async {
        let rig = makeRig(appIsActive: false, alarmsOn: true)

        rig.sut.receive(ring(clock: rig.clock), name: "Alice")
        await settle()

        let scheduled = await rig.alarm.scheduled
        XCTAssertEqual(scheduled.map(\.bringId), ["b1"])
        XCTAssertTrue(scheduled.first?.title.contains("Alice") ?? false)
    }

    func test_inTheForeground_theAppRingsItself_andRemovesAnAlarmTheExtensionPosted() async {
        let rig = makeRig(appIsActive: true, alarmsOn: true)

        rig.sut.receive(ring(clock: rig.clock), name: "Alice")
        await settle()

        let scheduled = await rig.alarm.scheduled
        let cancelled = await rig.alarm.cancelled
        let asked = await rig.alarm.authorizationRequests
        XCTAssertTrue(scheduled.isEmpty)
        XCTAssertEqual(cancelled, ["b1"])
        XCTAssertEqual(asked, 0)
        XCTAssertTrue(rig.ringer.isRinging)
    }

    func test_stoppingTheBring_cancelsItsAlarm_andStopsItOnTheServer() async {
        let rig = makeRig(appIsActive: false, alarmsOn: true)
        rig.sut.receive(ring(clock: rig.clock), name: "Alice")

        rig.sut.stop(bringId: "b1")
        await settle()

        let cancelled = await rig.alarm.cancelled
        XCTAssertTrue(cancelled.contains("b1"))
        XCTAssertNil(rig.sut.incoming)
        XCTAssertEqual(rig.service.stopped, ["b1"])
    }

    func test_aStoppedPush_cancelsAnAlarmEvenWithoutAScreen() async {
        let rig = makeRig(appIsActive: false, alarmsOn: true)

        rig.sut.didStop("b9")
        await settle()

        let cancelled = await rig.alarm.cancelled
        XCTAssertEqual(cancelled, ["b9"])
    }

    // MARK: - Arrêter, ou répondre (#26042)

    func test_stop_silencesAtOnce_andSendsNoReply() async {
        let rig = makeRig()
        rig.sut.receive(ring(clock: rig.clock), name: "Alice")

        rig.sut.stop(bringId: "b1")

        XCTAssertNil(rig.sut.incoming)
        XCTAssertFalse(rig.ringer.isRinging)
        await settle()
        XCTAssertEqual(rig.service.stopped, ["b1"])
        XCTAssertEqual(rig.service.replies, [nil])
    }

    func test_eachReply_silencesAtOnce_andSendsItsOwn() async {
        for reply in BringStopReply.allCases {
            let rig = makeRig()
            rig.sut.receive(ring(clock: rig.clock), name: "Alice")

            rig.sut.answer(reply, to: "b1")

            XCTAssertNil(rig.sut.incoming, reply.rawValue)
            XCTAssertFalse(rig.ringer.isRinging, reply.rawValue)
            await settle()
            XCTAssertEqual(rig.service.stopped, ["b1"], reply.rawValue)
            XCTAssertEqual(rig.service.replies, [reply])
            XCTAssertTrue(rig.notices.notSent.isEmpty, reply.rawValue)
        }
    }

    func test_aSecondTouch_sendsNothingMore() async {
        let rig = makeRig()
        rig.sut.receive(ring(clock: rig.clock), name: "Alice")

        rig.sut.answer(.coming, to: "b1")
        rig.sut.answer(.yep, to: "b1")
        await settle()

        XCTAssertEqual(rig.service.replies, [.coming])
    }

    /// Le menu était ouvert quand la sonnerie a expiré : un toucher tardif ne répond plus rien.
    func test_aReplyChosenAfterExpiry_sendsNothing() async {
        let rig = makeRig()
        rig.sut.receive(ring(clock: rig.clock), name: "Alice")
        rig.clock.now = rig.clock.now.addingTimeInterval(3600)
        rig.sut.expireDue()

        rig.sut.answer(.ok, to: "b1")
        await settle()

        XCTAssertTrue(rig.service.stopped.isEmpty)
    }

    /// Un nouveau Bring a pris l'écran : la réponse destinée au premier ne part pas vers le second.
    func test_aReplyToAReplacedBring_neverAnswersTheNewOne() async {
        let rig = makeRig()
        rig.sut.receive(ring("b1", clock: rig.clock), name: "Alice")
        rig.sut.receive(ring("b2", from: "bob", clock: rig.clock), name: "Bob")

        rig.sut.answer(.ok, to: "b1")
        await settle()

        XCTAssertEqual(rig.sut.incoming?.id, "b2")
        XCTAssertTrue(rig.service.stopped.isEmpty)
    }

    func test_theBannerActions_stopWithOrWithoutAReply() async {
        for reply in [nil, BringStopReply.ok, .operational] {
            let rig = makeRig()
            rig.sut.receive(ring(clock: rig.clock), name: "Alice")

            await rig.sut.stopAndWait(bringId: "b1", reply: reply)

            XCTAssertNil(rig.sut.incoming)
            XCTAssertFalse(rig.ringer.isRinging)
            XCTAssertEqual(rig.service.stopped, ["b1"])
            XCTAssertEqual(rig.service.replies, [reply])
        }
    }

    /// Ni l'échéance ni l'annulation par l'expéditeur ne répondent : je n'ai rien touché.
    func test_expiry_andTheSendersCancel_neverAnswerForMe() async {
        let expired = makeRig()
        expired.sut.receive(ring(clock: expired.clock), name: "Alice")
        expired.clock.now = expired.clock.now.addingTimeInterval(3600)
        expired.sut.expireDue()
        let cancelled = makeRig()
        cancelled.sut.receive(ring(clock: cancelled.clock), name: "Alice")
        cancelled.stops.send(BringStopped(bringId: "b1", fromUserId: "alice", toUserId: "me", reason: .sender))
        await settle()

        for rig in [expired, cancelled] {
            XCTAssertNil(rig.sut.incoming)
            XCTAssertTrue(rig.service.stopped.isEmpty)
            XCTAssertTrue(rig.service.replies.isEmpty)
        }
    }

    func test_aReply_whenItDoesNotLeave_saysSoAfterwards_withoutRingingAgain() async {
        let rig = makeRig()
        rig.service.stopError = URLError(.notConnectedToInternet)
        let bring = ring(clock: rig.clock)
        rig.sut.receive(bring, name: "Alice")

        rig.sut.answer(.coming, to: "b1")
        await settle()

        XCTAssertEqual(rig.notices.notSent, [.coming])
        XCTAssertNil(rig.sut.incoming)
        XCTAssertFalse(rig.ringer.isRinging)
        rig.sut.receive(bring, name: "Alice")
        XCTAssertEqual(rig.ringer.starts, 1, "un envoi raté ne refait pas sonner le Bring")
    }

    func test_aReply_retriedFromTheNotice_sendsTheSameOne() async {
        let rig = makeRig()
        rig.service.stopError = URLError(.timedOut)
        rig.sut.receive(ring(clock: rig.clock), name: "Alice")
        rig.sut.answer(.coming, to: "b1")
        await settle()
        rig.service.stopError = nil

        rig.notices.retry?()
        await settle()

        XCTAssertEqual(rig.service.replies, [.coming, .coming])
        XCTAssertEqual(rig.notices.notSent, [.coming], "la reprise est partie : rien de plus à dire")
    }

    func test_stop_whenItDoesNotLeave_staysSilent() async {
        let rig = makeRig()
        rig.service.stopError = URLError(.timedOut)
        rig.sut.receive(ring(clock: rig.clock), name: "Alice")

        rig.sut.stop(bringId: "b1")
        await settle()

        XCTAssertTrue(rig.notices.notSent.isEmpty)
    }

    // MARK: - Chez la personne qui fait sonner

    /// La réponse arrive deux fois : par `bring:stopped` et par la notification `wellbeing_answered` (« Bob va bien »).
    /// Une seule se voit, la notification ; le Bring envoyé, lui, cesse d'être en cours.
    func test_outgoing_answeredImOk_endsTheBring_andLeavesTheWordsToTheNotification() async {
        let rig = makeRig()
        rig.sut.didSend(BringSent(bringId: "b9", toUserId: "bob", sentAt: "",
                                  expiresAt: ISO8601DateFormatter().string(from: rig.clock.now.addingTimeInterval(120)),
                                  perDay: 1, remainingToday: 0))

        rig.stops.send(BringStopped(bringId: "b9", fromUserId: "me", toUserId: "bob", reason: .recipient, reply: .ok))
        await settle()

        XCTAssertNil(rig.sut.outgoing["bob"])
        XCTAssertTrue(rig.notices.notSent.isEmpty)
    }

    /// App ouverte, socket vivante : la bannière native se tait, le toast in-app de la notification prend le relais.
    /// Socket tombée : la bannière native paraît. Jamais zéro, jamais deux.
    func test_wellbeingAnswered_isShownInTheForeground_exactlyOnce() {
        let prefs = UserNotificationPreferences.defaults
        XCTAssertFalse(NotificationPresentationResolver.options(
            socketConnected: true, prefs: prefs, rawType: "wellbeing_answered", conversationType: nil).contains(.banner))
        XCTAssertTrue(NotificationPresentationResolver.options(
            socketConnected: false, prefs: prefs, rawType: "wellbeing_answered", conversationType: nil).contains(.banner))
    }

    // MARK: - La bannière de la personne

    func test_aRing_takesTheBannerTheCachesKnow_withoutTheNetwork() async {
        let rig = makeRig(portraits: FakeBringPortraits(known: BringPortrait(name: "Alice Martin", avatarURL: "a.jpg", bannerURL: "b.jpg")))

        rig.sut.receive(ring(clock: rig.clock), name: "Alice")
        await settle()

        XCTAssertEqual(rig.sut.incoming?.bannerURL, "b.jpg")
        XCTAssertEqual(rig.sut.incoming?.name, "Alice", "le nom servi par le push reste")
        XCTAssertEqual(rig.portraits.fetches, 0)
    }

    func test_aRing_withoutAKnownBanner_fetchesTheProfileOnce() async {
        let rig = makeRig(portraits: FakeBringPortraits(known: BringPortrait(name: "Alice", avatarURL: "a.jpg", bannerURL: nil),
                                                        fetched: BringPortrait(name: "Alice", avatarURL: "a.jpg", bannerURL: "b.jpg")))

        rig.sut.receive(ring(clock: rig.clock))
        await settle()

        XCTAssertEqual(rig.sut.incoming?.bannerURL, "b.jpg")
        XCTAssertEqual(rig.sut.incoming?.avatarURL, "a.jpg")
        XCTAssertEqual(rig.portraits.fetches, 1)
    }

    func test_aPortraitThatArrivesAfterTheStop_doesNotBringTheScreenBack() async {
        let rig = makeRig(portraits: FakeBringPortraits(fetched: BringPortrait(name: "Alice", avatarURL: nil, bannerURL: "b.jpg")))
        rig.sut.receive(ring(clock: rig.clock))
        rig.sut.answer(.ok, to: "b1")
        await settle()

        XCTAssertNil(rig.sut.incoming)
    }

    // MARK: - L'écran verrouillé ne nomme personne quand la passerelle a tu le nom

    func test_inTheBackground_aHiddenSender_staysHiddenOnTheSystemAlarm_evenWhenTheCachesKnowThem() async {
        let rig = makeRig(people: [CirclePerson(id: "alice", name: "Alice Martin", username: "alice", avatarURL: nil)],
                          appIsActive: false, alarmsOn: true,
                          portraits: FakeBringPortraits(known: BringPortrait(name: "Alice Martin", avatarURL: "a.jpg", bannerURL: "b.jpg")))

        rig.sut.receive(push: ring(clock: rig.clock), stopped: nil, name: "", avatarURL: "")
        await settle()

        let scheduled = await rig.alarm.scheduled
        XCTAssertEqual(scheduled.map(\.title), [BringAlarmWording.title(name: nil)])
    }
}
