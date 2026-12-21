import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// Le téléphone injoignable sur iOS (#18737) : l'état servi tient le glyphe et le détail, l'annonce passe en toast bref qui
/// ouvre le profil (#21977), le push app ouverte devient le même toast, et le téléphone répond aux sondes.
@MainActor
final class PhoneReachabilityCenterTests: XCTestCase {

    private let since = Date()

    private struct Rig {
        let sut: PhoneReachabilityCenter
        let store: PhoneReachabilityStateStore
        let announcer: PhoneReachabilityAnnouncerSpy
        let service: MockPhoneReachabilityService
    }

    private func makeSUT(viewer: String = "me", names: [String: String] = ["peer": "Awa"]) -> Rig {
        let store = PhoneReachabilityStateStore(persistence: MemoryPhoneReachabilityStatePersistence())
        let announcer = PhoneReachabilityAnnouncerSpy()
        let service = MockPhoneReachabilityService()
        let sut = PhoneReachabilityCenter(
            store: store, announcer: announcer, service: service,
            viewerId: { viewer },
            displayName: { names[$0] },
            unreachableEvents: Empty().eraseToAnyPublisher(),
            reachableEvents: Empty().eraseToAnyPublisher(),
            connected: Empty().eraseToAnyPublisher()
        )
        return Rig(sut: sut, store: store, announcer: announcer, service: service)
    }

    private func state(_ userId: String = "peer", cause: PhoneUnreachableCause = .network) -> PhoneReachabilityState {
        PhoneReachabilityState(userId: userId, unreachableSince: since, cause: cause)
    }

    private func unreachable(_ userId: String = "peer", announced: Bool) -> PhoneReachabilityChanged {
        PhoneReachabilityChanged(
            userId: userId, state: state(userId),
            announcement: announced ? PhoneReachabilityAnnouncement(kind: .unreachable, at: since) : nil
        )
    }

    func test_receiveUnreachable_withoutAnnouncement_holdsTheState_andAnnouncesNothing() async {
        let rig = makeSUT()
        await rig.sut.receive(unreachable(announced: false))
        XCTAssertEqual(rig.store.state(for: "peer")?.cause, .network)
        XCTAssertTrue(rig.announcer.toasts.isEmpty)
    }

    func test_receiveUnreachable_withAnnouncement_toastsAShortSentence_thatOpensThePersonsProfile() async {
        let rig = makeSUT()
        await rig.sut.receive(unreachable(announced: true))
        XCTAssertEqual(rig.announcer.toasts, [PhoneReachabilityToast(
            userId: "peer", kind: .unreachable,
            message: PhoneReachabilityWording.toastMessage(kind: .unreachable, name: "Awa")
        )])
    }

    func test_receiveUnreachable_unknownName_saysSomeoneClose() async {
        let rig = makeSUT(names: [:])
        await rig.sut.receive(unreachable(announced: true))
        XCTAssertEqual(rig.announcer.toasts.first?.message, PhoneReachabilityWording.toastMessage(kind: .unreachable, name: nil))
        XCTAssertEqual(rig.announcer.toasts.first?.userId, "peer")
    }

    func test_myOwnPhone_isNeverShownToMe() async {
        let rig = makeSUT(viewer: "me")
        await rig.sut.receive(unreachable("me", announced: true))
        XCTAssertNil(rig.store.state(for: "me"))
        XCTAssertTrue(rig.announcer.toasts.isEmpty)
    }

    func test_receiveReachable_erasesTheState_andAnnouncesOnlyWhenServed() async {
        let rig = makeSUT()
        await rig.sut.receive(unreachable(announced: false))
        await rig.sut.receive(PhoneReachabilityCleared(userId: "peer"))
        XCTAssertNil(rig.store.state(for: "peer"))
        XCTAssertTrue(rig.announcer.toasts.isEmpty)

        await rig.sut.receive(PhoneReachabilityCleared(userId: "peer", announcement: PhoneReachabilityAnnouncement(kind: .reachable, at: since)))
        XCTAssertEqual(rig.announcer.toasts.map(\.kind), [.reachable])
        XCTAssertEqual(rig.announcer.toasts.first?.message, PhoneReachabilityWording.toastMessage(kind: .reachable, name: "Awa"))
    }

    func test_catchUp_theSnapshotIsTheTruth_withoutMyOwnState() async {
        let rig = makeSUT()
        rig.service.snapshotResult = .success([state("other"), state("me")])
        await rig.sut.receive(unreachable(announced: false))
        await rig.sut.catchUp()
        XCTAssertNil(rig.store.state(for: "peer"))
        XCTAssertNotNil(rig.store.state(for: "other"))
        XCTAssertNil(rig.store.state(for: "me"))
    }

    func test_catchUp_failure_keepsTheCache() async {
        let rig = makeSUT()
        rig.service.snapshotResult = .failure(URLError(.notConnectedToInternet))
        await rig.sut.receive(unreachable(announced: false))
        await rig.sut.catchUp()
        XCTAssertNotNil(rig.store.state(for: "peer"))
    }

    func test_answerProbe_saysAliveToTheGateway() async {
        let rig = makeSUT()
        let outcome = await rig.sut.answerProbe()
        XCTAssertEqual(outcome, .tracked)
        XCTAssertEqual(rig.service.aliveCallCount, 1)
    }

    func test_accountChanged_logout_forgetsEverything() async {
        let rig = makeSUT()
        await rig.sut.receive(unreachable(announced: false))
        rig.sut.accountChanged(to: nil)
        XCTAssertTrue(rig.store.states.isEmpty)
    }

    func test_pushAppOpen_becomesTheSameShortToast() async {
        let rig = makeSUT()
        let push = PhoneReachabilityPushContent(
            userInfo: ["type": "device_unreachable", "metadata": ["userId": "peer", "reachabilityKind": "unreachable"]],
            title: "Téléphone de Awa", body: "Injoignable depuis 14:10"
        )
        XCTAssertNotNil(push)
        if let push { await rig.sut.announce(push: push) }
        XCTAssertEqual(rig.announcer.toasts, [PhoneReachabilityToast(
            userId: "peer", kind: .unreachable,
            message: PhoneReachabilityWording.toastMessage(kind: .unreachable, name: "Awa")
        )])
    }

    func test_pushAppOpen_withoutAKnownKind_keepsTheServedTitle_andOpensNothingWithoutAPerson() async {
        let rig = makeSUT()
        let push = PhoneReachabilityPushContent(userInfo: ["type": "device_unreachable"], title: "Téléphone de Awa", body: "Injoignable")
        XCTAssertNotNil(push)
        if let push { await rig.sut.announce(push: push) }
        XCTAssertEqual(rig.announcer.toasts, [PhoneReachabilityToast(userId: nil, kind: nil, message: "Téléphone de Awa")])
    }

    func test_pushContent_ignoresEveryOtherType_andTheProbeIsRecognised() {
        XCTAssertNil(PhoneReachabilityPushContent(userInfo: ["type": "device_battery"], title: "t", body: "b"))
        XCTAssertTrue(PhoneReachabilityCenter.handlesProbePush(["type": "device_probe", "requestedAt": "2026-11-15T10:00:00.000Z"]))
        XCTAssertFalse(PhoneReachabilityCenter.handlesProbePush(["type": "battery_pull"]))
        XCTAssertFalse(PhoneReachabilityCenter.handlesProbePush(["type": "device_unreachable"]))
    }
}

@MainActor
private final class PhoneReachabilityAnnouncerSpy: PhoneReachabilityAnnouncing {
    nonisolated deinit {}

    private(set) var toasts: [PhoneReachabilityToast] = []

    func announce(_ toast: PhoneReachabilityToast) {
        toasts.append(toast)
    }
}

/// Les mots : l'heure dans le fuseau du lecteur, le jour quand ce n'est pas aujourd'hui, la cause probable.
@MainActor
final class PhoneReachabilityWordingTests: XCTestCase {

    private var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Paris") ?? .current
        return calendar
    }

    private func date(_ day: Int, _ hour: Int, _ minute: Int) -> Date {
        calendar.date(from: DateComponents(year: 2026, month: 11, day: day, hour: hour, minute: minute)) ?? Date()
    }

    func test_sinceTime_today_saysOnlyTheReaderLocalTime() {
        let text = PhoneReachabilityWording.sinceTime(date(15, 14, 10), now: date(15, 18, 0), calendar: calendar,
                                                     locale: Locale(identifier: "fr_FR"))
        XCTAssertEqual(text, "14:10")
    }

    func test_template_notToday_addsTheDay_andTheDatePastAWeek() {
        XCTAssertEqual(PhoneReachabilityWording.template(for: date(15, 14, 10), now: date(15, 23, 0), calendar: calendar), "jm")
        XCTAssertEqual(PhoneReachabilityWording.template(for: date(14, 23, 50), now: date(15, 0, 10), calendar: calendar), "EEEEjm")
        XCTAssertEqual(PhoneReachabilityWording.template(for: date(1, 9, 0), now: date(15, 9, 0), calendar: calendar), "dMMMjm")
    }

    func test_toastMessage_namesThePerson_fallsBackToSomeoneClose_andStaysShort() {
        let kinds: [PhoneReachabilityAnnouncementKind] = [.unreachable, .reachable]
        kinds.forEach { kind in
            let named = PhoneReachabilityWording.toastMessage(kind: kind, name: "Awa")
            let someone = PhoneReachabilityWording.toastMessage(kind: kind, name: nil)
            XCTAssertTrue(named.contains("Awa"))
            XCTAssertFalse(someone.contains("%"))
            XCTAssertNotEqual(named, someone)
            XCTAssertEqual(PhoneReachabilityWording.toastMessage(kind: kind, name: ""), someone)
            XCTAssertLessThanOrEqual(named.count, 40, "un toast se lit d'un coup d'œil")
        }
        XCTAssertNotEqual(PhoneReachabilityWording.toastMessage(kind: .unreachable, name: "Awa"),
                          PhoneReachabilityWording.toastMessage(kind: .reachable, name: "Awa"))
    }

    func test_cause_saysBatteryOrNetwork_andNothingForAnUnknownCause() {
        XCTAssertNotNil(PhoneReachabilityWording.cause(.battery))
        XCTAssertNotNil(PhoneReachabilityWording.cause(.network))
        XCTAssertNotEqual(PhoneReachabilityWording.cause(.battery), PhoneReachabilityWording.cause(.network))
        XCTAssertNil(PhoneReachabilityWording.cause(.unknown))
    }
}
