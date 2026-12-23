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
        let session: Session
    }

    /// Le compte actif du téléphone, et ses bascules.
    @MainActor
    final class Session {
        var account: String? = "me"
        let changes = PassthroughSubject<String?, Never>()

        nonisolated deinit {}

        func open(_ account: String?) {
            self.account = account
            changes.send(account)
        }
    }

    final class Clock: @unchecked Sendable {
        var now = Date(timeIntervalSince1970: 1_800_000_000)
    }

    private func makeRig(people: [CirclePerson] = [], appIsActive: Bool = true, alarmsOn: Bool = false,
                         portraits: FakeBringPortraits = FakeBringPortraits(), words: BringWordsSending? = nil) -> Rig {
        let service = MockBringService()
        let ringer = FakeBringRinger()
        let clock = Clock()
        let rings = PassthroughSubject<BringRing, Never>()
        let stops = PassthroughSubject<BringStopped, Never>()
        let alarm = MockBringAlarmScheduler()
        let notices = FakeBringNotices()
        let session = Session()
        let sut = BringCenter(
            service: service,
            people: FakeCirclePeople(people),
            portraits: portraits,
            notices: notices,
            words: words,
            ringer: ringer,
            ringEvents: rings.eraseToAnyPublisher(),
            stoppedEvents: stops.eraseToAnyPublisher(),
            alarms: alarmsOn ? BringAlarmCoordinator(scheduler: alarm, enabled: true) : .inert,
            account: { session.account },
            accounts: session.changes.eraseToAnyPublisher(),
            isAppActive: { appIsActive },
            now: { clock.now }
        )
        return Rig(sut: sut, service: service, ringer: ringer, clock: clock, rings: rings, stops: stops, alarm: alarm,
                   portraits: portraits, notices: notices, session: session)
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

            await rig.sut.stopAndWait(BringBannerAnswer(bringId: "b1", reply: reply, fromUserId: "alice", toUserId: "me"))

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

        XCTAssertEqual(rig.notices.notSent, [BringPhrases.text(.coming)])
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
        XCTAssertEqual(rig.notices.notSent, [BringPhrases.text(.coming)], "la reprise est partie : rien de plus à dire")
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

    // MARK: - Répondre sans quitter l'écran (#26050)

    /// Ouvrir les réponses coupe le son ici, sans rien annoncer ; les fermer ne le rallume pas et n'arrête rien.
    func test_openingTheReplies_silencesThisPhoneOnly() async {
        let rig = makeRig()
        rig.sut.receive(ring(clock: rig.clock), name: "Alice")

        rig.sut.openReplies(to: "b1")
        XCTAssertFalse(rig.ringer.isRinging)
        rig.sut.closeReplies(to: "b1")
        await settle()

        XCTAssertEqual(rig.sut.incoming?.id, "b1")
        XCTAssertFalse(rig.ringer.isRinging)
        XCTAssertTrue(rig.service.stopped.isEmpty)
    }

    /// L'échéance passe pendant que j'écris : le panneau reste ; le fermer quitte l'écran.
    func test_expiryWhileReplying_keepsTheScreen_untilItIsClosed() {
        let rig = makeRig()
        rig.sut.receive(ring(clock: rig.clock), name: "Alice")
        rig.sut.openReplies(to: "b1")
        rig.clock.now = rig.clock.now.addingTimeInterval(3600)

        rig.sut.expireDue()
        XCTAssertEqual(rig.sut.incoming?.id, "b1")
        XCTAssertTrue(rig.sut.isOver)

        rig.sut.closeReplies(to: "b1")
        XCTAssertNil(rig.sut.incoming)
        XCTAssertFalse(rig.sut.isOver)
    }

    func test_writing_stopsTheBringOnce_withoutAReply_andKeepsTheScreen() async {
        let rig = makeRig()
        rig.sut.receive(ring(clock: rig.clock), name: "Alice")
        rig.sut.openReplies(to: "b1")

        rig.sut.stopToWrite(to: "b1")
        rig.sut.stopToWrite(to: "b1")
        await settle()

        XCTAssertEqual(rig.service.replies, [nil])
        XCTAssertEqual(rig.sut.incoming?.id, "b1")
    }

    func test_reply_inAClearConversation_leavesWithTheStop() async {
        let words = FakeBringWords(sealed: false)
        let rig = makeRig(words: words)
        rig.sut.receive(ring(clock: rig.clock), name: "Alice")

        rig.sut.answer(.coming, to: "b1")
        await settle()

        XCTAssertEqual(rig.service.replies, [.coming])
        XCTAssertTrue(words.sent.isEmpty, "le serveur l'inscrit lui-même : jamais deux fois")
    }

    /// Chiffrée, ou pas encore connue : le serveur n'apprend pas la phrase, elle suit comme un message.
    func test_reply_inASealedOrUnknownConversation_stopsWithoutIt_thenSendsIt() async {
        for sealed in [true, nil] as [Bool?] {
            let words = FakeBringWords(sealed: sealed)
            let rig = makeRig(words: words)
            rig.sut.receive(ring(clock: rig.clock), name: "Alice")

            rig.sut.answer(.coming, to: "b1")
            await settle()

            XCTAssertEqual(rig.service.replies, [nil])
            XCTAssertEqual(words.sent.map(\.text), [BringPhrases.text(.coming)])
            XCTAssertEqual(words.sent.first?.link, .reply(to: "b1"))
        }
    }

    func test_reply_thatCannotBeSealed_stillStops_andIsOfferedAgain() async {
        let words = FakeBringWords(sealed: true)
        words.error = EndToEndSendRefusal.sessionUnavailable
        let rig = makeRig(words: words)
        rig.sut.receive(ring(clock: rig.clock), name: "Alice")

        rig.sut.answer(.coming, to: "b1")
        await settle()
        XCTAssertEqual(rig.service.replies, [nil], "la phrase n'est jamais dite au serveur")
        XCTAssertEqual(rig.notices.notSent, [BringPhrases.text(.coming)])

        words.error = nil
        rig.notices.retry?()
        await settle()
        XCTAssertEqual(Set(words.sent.map(\.clientMessageId)).count, 1)
        XCTAssertEqual(rig.service.replies, [nil], "la reprise n'arrête pas une seconde fois")
    }

    /// La sonnerie a expiré, le panneau était encore ouvert : la phrase part comme un message.
    func test_reply_chosenOnceOver_leavesAsAMessage() async {
        let words = FakeBringWords(sealed: false)
        let rig = makeRig(words: words)
        rig.sut.receive(ring(clock: rig.clock), name: "Alice")
        rig.sut.openReplies(to: "b1")
        rig.clock.now = rig.clock.now.addingTimeInterval(3600)
        rig.sut.expireDue()

        rig.sut.answer(.ok, to: "b1")
        await settle()

        XCTAssertNil(rig.sut.incoming)
        XCTAssertTrue(rig.service.stopped.isEmpty)
        XCTAssertEqual(words.sent.map(\.text), [BringPhrases.text(.ok)])
    }

    func test_theMessageOfMyBring_isInscribedByTheApp_whenTheServerCannotReadIt() async {
        let words = FakeBringWords(sealed: true)
        let rig = makeRig(words: words)
        rig.sut.inscribe(.callMe, of: BringSent(bringId: "b9", toUserId: "bob", sentAt: "", expiresAt: "", perDay: 1, remainingToday: 0), by: "me")
        await settle()

        XCTAssertEqual(words.sentIfSealed.map(\.text), [BringPhrases.text(BringMessage.callMe)])
        XCTAssertEqual(words.sentIfSealed.first?.link, .sent("b9"))
        XCTAssertTrue(words.sent.isEmpty)
    }

    // MARK: - Plusieurs comptes sur le téléphone (#26050)

    private func banner(_ reply: BringStopReply? = .coming, to recipient: String? = "me") -> BringBannerAnswer {
        BringBannerAnswer(bringId: "b1", reply: reply, fromUserId: "alice", toUserId: recipient)
    }

    func test_anotherAccountsBanner_neitherStopsNorWrites() async {
        for sealed in [true, false, nil] as [Bool?] {
            let words = FakeBringWords(sealed: sealed)
            let rig = makeRig(words: words)

            await rig.sut.stopAndWait(banner(to: "autre"))

            XCTAssertTrue(rig.service.stopped.isEmpty)
            XCTAssertTrue(words.sent.isEmpty)
        }
    }

    func test_anotherAccountsRing_neverTakesThisScreen() {
        let rig = makeRig()
        let mine = ring(clock: rig.clock)
        rig.sut.receive(BringRing(bringId: "b2", fromUserId: "alice", toUserId: "autre", sentAt: mine.sentAt, expiresAt: mine.expiresAt))

        XCTAssertNil(rig.sut.incoming)
        XCTAssertFalse(rig.ringer.isRinging)
        let push: [AnyHashable: Any] = ["type": "bring", "bringId": "b2", "recipientUserId": "autre"]
        XCTAssertTrue(BringCenter.ringsAnotherAccount(push, activeUserId: "me"))
        XCTAssertFalse(BringCenter.ringsAnotherAccount(push, activeUserId: "autre"))
    }

    /// Un 404 sur un Bring qui ne nommait pas ce compte : inconnu, ou celui d'un autre.
    func test_aFinalRefusal_isFollowedByNoMessage() async {
        let refusals: [(Error, String?)] = [
            (MeeshyError.server(statusCode: 404, message: "Bring not found"), nil),
            (MeeshyError.forbidden(reason: nil, body: nil), "me"),
            (MeeshyError.server(statusCode: 400, message: ""), "me"),
        ]
        for (refusal, recipient) in refusals {
            let words = FakeBringWords(sealed: true)
            let rig = makeRig(words: words)
            rig.service.stopError = refusal

            await rig.sut.stopAndWait(banner(to: recipient))

            XCTAssertTrue(words.sent.isEmpty)
            XCTAssertEqual(rig.notices.notSent, [BringPhrases.text(.coming)], "l'échec se dit")
        }
    }

    /// Le même 404 sur un Bring qui nommait ce compte : il est fini, la réponse suit comme un message.
    func test_aBringOfMineAlreadyOver_stillLetsTheReplyFollow() async {
        let words = FakeBringWords(sealed: true)
        let rig = makeRig(words: words)
        rig.service.stopError = MeeshyError.server(statusCode: 404, message: "Bring not found")

        await rig.sut.stopAndWait(banner())

        XCTAssertEqual(words.sent.map(\.text), [BringPhrases.text(.coming)])
    }

    func test_aNetworkFailure_letsTheReplyFollow() async {
        let failures: [Error] = [URLError(.notConnectedToInternet), MeeshyError.network(.noConnection),
                                 MeeshyError.server(statusCode: 503, message: "")]
        for failure in failures {
            let words = FakeBringWords(sealed: true)
            let rig = makeRig(words: words)
            rig.service.stopError = failure

            await rig.sut.stopAndWait(banner())

            XCTAssertEqual(words.sent.map(\.text), [BringPhrases.text(.coming)])
        }
    }

    func test_accountChangedBeforeRetry_nothingLeaves() async {
        for sealed in [true, false] {
            let words = FakeBringWords(sealed: sealed)
            words.error = EndToEndSendRefusal.sessionUnavailable
            let rig = makeRig(words: words)
            rig.service.stopError = sealed ? nil : URLError(.timedOut)
            await rig.sut.stopAndWait(banner())
            let (stops, sent) = (rig.service.stopped.count, words.sent.count)
            XCTAssertNotNil(rig.notices.retry)

            rig.session.open("autre")
            rig.notices.retry?()
            await settle()

            XCTAssertEqual(rig.service.stopped.count, stops)
            XCTAssertEqual(words.sent.count, sent)
            XCTAssertEqual(rig.notices.withdrawals, 1)
        }
    }

    func test_accountChangedWhileTheStopLeaves_thePhraseStays() async {
        let words = FakeBringWords(sealed: true)
        let rig = makeRig(words: words)
        let session = rig.session
        rig.service.onStop = { await session.open("autre") }

        await rig.sut.stopAndWait(banner())

        XCTAssertEqual(rig.service.stopped, ["b1"])
        XCTAssertTrue(words.sent.isEmpty)
    }

    func test_accountChanged_clearsTheRingAndWhatIsOutgoing() {
        let rig = makeRig()
        rig.sut.receive(ring(clock: rig.clock), name: "Alice")
        rig.sut.didSend(BringSent(bringId: "b9", toUserId: "bob", sentAt: "", expiresAt: "", perDay: 1, remainingToday: 0))
        rig.sut.openReplies(to: "b1")

        rig.session.open("autre")

        XCTAssertNil(rig.sut.incoming)
        XCTAssertFalse(rig.sut.isReplying)
        XCTAssertTrue(rig.sut.outgoing.isEmpty)
        XCTAssertTrue(rig.service.stopped.isEmpty)
    }

    func test_theMessageOfMyBring_isNeverInscribedByAnotherAccount() async {
        let words = FakeBringWords(sealed: true)
        let rig = makeRig(words: words)
        rig.session.open("autre")

        rig.sut.inscribe(.callMe, of: BringSent(bringId: "b9", toUserId: "bob", sentAt: "", expiresAt: "", perDay: 1, remainingToday: 0), by: "me")
        await settle()

        XCTAssertTrue(words.sentIfSealed.isEmpty)
    }

    // MARK: - Un second Bring pendant qu'on écrit au premier

    /// Alice m'a fait sonner, je lui écris ; puis Bob me fait sonner.
    private func writing(_ text: String = "J’arrive", over: Bool = false) -> Rig {
        let rig = makeRig(words: FakeBringWords(sealed: false))
        rig.sut.receive(ring(clock: rig.clock), name: "Alice")
        rig.sut.openReplies(to: "b1")
        rig.sut.replyModel(for: ring(clock: rig.clock)).composer.text = text
        if over { rig.sut.didStop("b1") }
        rig.sut.receive(ring("b2", from: "bob", clock: rig.clock), name: "Bob")
        return rig
    }

    private func draft(_ rig: Rig) -> String {
        rig.sut.replyModel(for: ring(clock: rig.clock)).composer.text
    }

    func test_aSecondBringWhileWriting_isAnnouncedAndRings_withoutTakingTheScreen() {
        let rig = writing()

        XCTAssertEqual(rig.sut.incoming?.id, "b1")
        XCTAssertTrue(rig.sut.isReplying)
        XCTAssertEqual(rig.sut.announced?.name, "Bob")
        XCTAssertTrue(rig.ringer.isRinging)
        XCTAssertEqual(draft(rig), "J’arrive")
    }

    func test_theSecondBring_isStoppedAtOnce_withoutTouchingWhatIsWritten() async {
        let rig = writing()

        rig.sut.stop(bringId: "b2")
        await settle()

        XCTAssertEqual(rig.service.stopped, ["b2"])
        XCTAssertNil(rig.sut.announced)
        XCTAssertFalse(rig.ringer.isRinging)
        XCTAssertEqual(rig.sut.incoming?.id, "b1")
        XCTAssertTrue(rig.sut.isReplying)
        XCTAssertEqual(draft(rig), "J’arrive")
    }

    func test_theSecondBring_stoppedFromItsBanner_leavesTheReplyOpen() async {
        let rig = writing()

        await rig.sut.stopAndWait(BringBannerAnswer(bringId: "b2", reply: nil, fromUserId: "bob", toUserId: "me"))

        XCTAssertNil(rig.sut.announced)
        XCTAssertTrue(rig.sut.isReplying)
        XCTAssertEqual(rig.sut.incoming?.id, "b1")
    }

    func test_theSecondBring_opensOnceTheMessageHasLeft_stillRinging() async {
        let rig = writing()

        await rig.sut.replyModel(for: ring(clock: rig.clock)).send(text: "J’arrive")
        await settle()

        XCTAssertEqual(rig.sut.incoming?.id, "b2")
        XCTAssertFalse(rig.sut.isReplying)
        XCTAssertFalse(rig.sut.isOver)
        XCTAssertTrue(rig.ringer.isRinging)
        XCTAssertEqual(rig.service.stopped, ["b1"])
        XCTAssertTrue(rig.sut.waiting.isEmpty)
    }

    func test_aReadyReply_opensTheSecondBring() async {
        let rig = writing("")

        rig.sut.answer(.ok, to: "b1")

        XCTAssertEqual(rig.sut.incoming?.id, "b2")
        XCTAssertTrue(rig.ringer.isRinging)
    }

    /// Fermer laisse passer le second ; le brouillon du premier, encore en cours ou terminé, revient ensuite.
    func test_closing_opensTheSecondBring_thenGivesTheDraftBack() {
        for over in [false, true] {
            let rig = writing(over: over)

            rig.sut.closeReplies(to: "b1")
            XCTAssertEqual(rig.sut.incoming?.id, "b2")
            XCTAssertFalse(rig.sut.isReplying)
            XCTAssertTrue(rig.ringer.isRinging)

            rig.sut.stop(bringId: "b2")
            XCTAssertEqual(rig.sut.incoming?.id, "b1")
            XCTAssertEqual(rig.sut.isReplying, over, "un Bring terminé ne garde que son brouillon")
            XCTAssertFalse(rig.ringer.isRinging)
            XCTAssertEqual(draft(rig), "J’arrive")
        }
    }

    /// Le premier se termine pendant que je réponds au second : ce que je lui écrivais m'attend.
    func test_theDraft_survivesItsBringEndingBehindTheSecond() {
        let rig = writing()
        rig.sut.closeReplies(to: "b1")

        rig.sut.didStop("b1")
        rig.sut.stop(bringId: "b2")

        XCTAssertEqual(rig.sut.incoming?.id, "b1")
        XCTAssertTrue(rig.sut.isReplying)
        XCTAssertTrue(rig.sut.isOver)
        XCTAssertEqual(draft(rig), "J’arrive")
        rig.sut.closeReplies(to: "b1")
        XCTAssertNil(rig.sut.incoming)
    }

    /// Le panneau refermé sur un brouillon, puis un second Bring : il prend l'écran, le brouillon revient après.
    func test_aDraftBehindClosedReplies_survivesTheSecondBring() {
        let rig = makeRig(words: FakeBringWords(sealed: false))
        rig.sut.receive(ring(clock: rig.clock), name: "Alice")
        rig.sut.openReplies(to: "b1")
        rig.sut.replyModel(for: ring(clock: rig.clock)).composer.text = "J’arrive"
        rig.sut.closeReplies(to: "b1")

        rig.sut.receive(ring("b2", from: "bob", clock: rig.clock), name: "Bob")
        XCTAssertEqual(rig.sut.incoming?.id, "b2")
        XCTAssertNil(rig.sut.announced)

        rig.sut.stop(bringId: "b2")
        XCTAssertEqual(rig.sut.incoming?.id, "b1")
        XCTAssertEqual(draft(rig), "J’arrive")
    }

    func test_theSecondBring_endsAlone_atItsDeadlineOrByItsSender() {
        for expires in [true, false] {
            let rig = writing()
            if expires {
                rig.clock.now = rig.clock.now.addingTimeInterval(3600)
                rig.sut.expireDue()
            } else {
                rig.sut.didStop("b2")
            }

            XCTAssertNil(rig.sut.announced)
            XCTAssertFalse(rig.ringer.isRinging)
            XCTAssertEqual(rig.sut.incoming?.id, "b1")
            XCTAssertTrue(rig.sut.isReplying)
        }
    }

    func test_aThirdBring_isAnnouncedAfterTheSecond_andTheSoundGoesOn() {
        let rig = writing()
        rig.sut.receive(ring("b3", from: "chloe", clock: rig.clock), name: "Chloé")
        rig.sut.receive(ring("b2", from: "bob", clock: rig.clock), name: "Bob")
        XCTAssertEqual(rig.sut.waiting.map(\.id), ["b2", "b3"])

        rig.sut.stop(bringId: "b2")

        XCTAssertEqual(rig.sut.announced?.id, "b3")
        XCTAssertTrue(rig.ringer.isRinging)
    }

    func test_accountChanged_clearsWhatWaits_andItsDraft() {
        let rig = writing()

        rig.session.open("autre")

        XCTAssertNil(rig.sut.incoming)
        XCTAssertTrue(rig.sut.waiting.isEmpty)
        XCTAssertTrue(rig.sut.drafts.isEmpty)
        XCTAssertFalse(rig.ringer.isRinging)
    }
}
