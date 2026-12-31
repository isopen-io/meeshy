import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// MES PAS DU JOUR sur iOS (#18750), les deux rôles : le SANG tient l'état servi (jamais le mien), l'efface à
/// `activity:cleared` et se rattrape à chaque socket accrochée ; l'ÉMETTEUR ne lit le podomètre et n'envoie que sous un
/// accord valide ET une autorisation accordée, au premier plan, et ne demande l'autorisation qu'à l'activation de
/// l'accord — rien de tout cela ne survit à un changement de compte.
@MainActor
final class DailyActivityCenterTests: XCTestCase {

    private let clock = Date(timeIntervalSince1970: 1_800_000_000)
    private let zone = TimeZone(identifier: "Europe/Paris")!

    @MainActor
    private final class Session {
        var viewer: String?
        var foreground = true
        var elapsed: TimeInterval = 0
        init(viewer: String?) { self.viewer = viewer }
    }

    private final class MemoryCacheOwner: DailyActivityCacheOwnerStoring {
        var owner: String?
        init(_ owner: String?) { self.owner = owner }
    }

    private struct Rig {
        let sut: DailyActivityCenter
        let store: DailyActivityStateStore
        let service: MockDailyActivityService
        let pedometer: MockDailyActivityPedometer
        let session: Session
        let connected: PassthroughSubject<Bool, Never>
        let becameActive: PassthroughSubject<Void, Never>
    }

    private func makeSUT(viewer: String? = "me", cached: [DailyActivityState] = [], cacheOwner: String? = "me",
                         pedometer: MockDailyActivityPedometer = MockDailyActivityPedometer()) -> Rig {
        let clock = self.clock
        let zone = self.zone
        let store = DailyActivityStateStore(persistence: MemoryDailyActivityStatePersistence(cached), now: { clock })
        let service = MockDailyActivityService()
        let session = Session(viewer: viewer)
        let connected = PassthroughSubject<Bool, Never>()
        let becameActive = PassthroughSubject<Void, Never>()
        let sut = DailyActivityCenter(
            store: store, service: service, pedometer: pedometer,
            viewerId: { session.viewer },
            now: { clock.addingTimeInterval(session.elapsed) },
            timeZone: { zone },
            isForeground: { session.foreground },
            updatedEvents: Empty().eraseToAnyPublisher(),
            clearedEvents: Empty().eraseToAnyPublisher(),
            connected: connected.eraseToAnyPublisher(),
            becameActive: becameActive.eraseToAnyPublisher(),
            ticks: Empty().eraseToAnyPublisher(),
            cacheOwner: MemoryCacheOwner(cacheOwner)
        )
        return Rig(sut: sut, store: store, service: service, pedometer: pedometer, session: session,
                   connected: connected, becameActive: becameActive)
    }

    private func state(_ userId: String = "peer", steps: Int = 6_400) -> DailyActivityState {
        DailyActivityState(userId: userId, day: "2027-01-15", steps: steps, distanceMeters: 4_200,
                           updatedAt: clock.addingTimeInterval(-600), expiresAt: clock.addingTimeInterval(18 * 3_600))
    }

    private var consented: DailyActivityConsentSettings {
        DailyActivityConsentSettings(consentedAt: clock, consentVersion: "2026-12-04", currentVersion: "2026-12-04")
    }

    private var withdrawn: DailyActivityConsentSettings {
        DailyActivityConsentSettings(consentedAt: nil, consentVersion: nil, currentVersion: "2026-12-04")
    }

    private func expectedReport(_ reading: DailyActivityReading = DailyActivityReading(steps: 6_432, distanceMeters: 4_210)) -> DailyActivityReport {
        DailyActivityReportPolicy.report(of: reading, at: clock, in: zone)
    }

    /// L'accord servi par la passerelle, relu comme à l'ouverture d'une session.
    private func consent(_ rig: Rig) async {
        rig.service.consentSettingsResult = .success(consented)
        await rig.sut.refreshConsent()
    }

    // MARK: - Le Sang

    func test_receiveUpdated_ofASang_holdsTheState() async {
        let rig = makeSUT()

        await rig.sut.receive(DailyActivityUpdated(userId: "peer", state: state()))

        XCTAssertEqual(rig.store.state(for: "peer"), state())
    }

    func test_receiveUpdated_aboutTheViewer_isNeverStoredAsSomeoneElses() async {
        let rig = makeSUT()

        await rig.sut.receive(DailyActivityUpdated(userId: "me", state: state("me")))

        XCTAssertNil(rig.store.state(for: "me"))
    }

    func test_receiveCleared_removesTheState() async {
        let rig = makeSUT(cached: [state()])

        await rig.sut.receive(DailyActivityCleared(userId: "peer"))

        XCTAssertNil(rig.store.state(for: "peer"))
    }

    func test_catchUp_reconcilesWithTheSnapshot_withoutTheViewersOwnState() async {
        let rig = makeSUT(cached: [state("gone")])
        rig.service.snapshotResult = .success([state("peer", steps: 9_000), state("me")])

        await rig.sut.catchUp()

        XCTAssertNil(rig.store.state(for: "gone"))
        XCTAssertEqual(rig.store.state(for: "peer")?.steps, 9_000)
        XCTAssertNil(rig.store.state(for: "me"))
    }

    func test_catchUp_whenTheSnapshotFails_keepsTheCache() async {
        let rig = makeSUT(cached: [state()])
        rig.service.snapshotResult = .failure(URLError(.notConnectedToInternet))

        await rig.sut.catchUp()

        XCTAssertEqual(rig.store.state(for: "peer"), state())
    }

    func test_socketConnected_catchesUp_throughTheLane() async {
        let rig = makeSUT()
        rig.service.snapshotResult = .success([state()])

        rig.connected.send(true)
        await rig.sut.settle()

        XCTAssertEqual(rig.service.snapshotCount, 1)
        XCTAssertEqual(rig.store.state(for: "peer"), state())
    }

    // MARK: - L'émetteur

    func test_remind_withoutConsent_readsNothing_andSendsNothing() async {
        let rig = makeSUT()

        await rig.sut.remind()

        XCTAssertTrue(rig.pedometer.readings.isEmpty)
        XCTAssertTrue(rig.service.reportCalls.isEmpty)
    }

    func test_remind_withConsent_butNoAuthorization_readsNothing() async {
        let rig = makeSUT(pedometer: MockDailyActivityPedometer(isAuthorized: false))
        await consent(rig)

        await rig.sut.remind()

        XCTAssertTrue(rig.pedometer.readings.isEmpty)
        XCTAssertTrue(rig.service.reportCalls.isEmpty)
        XCTAssertEqual(rig.pedometer.requestCount, 0, "l'autorisation ne se demande jamais hors de l'activation de l'accord")
    }

    func test_remind_withConsentAndAuthorization_readsSinceLocalMidnight_andSendsTheRoundedDay() async {
        let rig = makeSUT()
        await consent(rig)

        await rig.sut.remind()

        XCTAssertEqual(rig.pedometer.readings.first?.start, DailyActivityDay.startOfDay(of: clock, in: zone))
        XCTAssertEqual(rig.pedometer.readings.first?.end, clock)
        XCTAssertEqual(rig.service.reportCalls, [expectedReport()])
    }

    func test_remind_inTheBackground_readsNothing() async {
        let rig = makeSUT()
        await consent(rig)
        rig.session.foreground = false

        await rig.sut.remind()

        XCTAssertTrue(rig.pedometer.readings.isEmpty)
        XCTAssertTrue(rig.service.reportCalls.isEmpty)
    }

    func test_remind_twiceWithTheSameValue_sendsOnce() async {
        let rig = makeSUT()
        await consent(rig)

        await rig.sut.remind()
        await rig.sut.remind()

        XCTAssertEqual(rig.service.reportCalls.count, 1)
    }

    func test_remind_failed_isRetriedAtTheNextReading() async {
        let rig = makeSUT()
        await consent(rig)
        rig.service.reportResults = [.failed]

        await rig.sut.remind()
        await rig.sut.remind()

        XCTAssertEqual(rig.service.reportCalls.count, 2, "un envoi échoué ne compte pas comme parti")
    }

    func test_remind_consentRequired_rereadsTheConsent() async {
        let rig = makeSUT()
        await consent(rig)
        rig.service.reportResults = [.consentRequired]
        rig.service.consentSettingsResult = .success(withdrawn)
        let readsBefore = rig.service.consentSettingsCount

        await rig.sut.remind()

        XCTAssertEqual(rig.service.consentSettingsCount, readsBefore + 1)
        XCTAssertEqual(rig.sut.consent?.isConsented, false)
    }

    func test_becameActive_remindsThroughTheLane() async {
        let rig = makeSUT()
        await consent(rig)

        rig.becameActive.send(())
        await rig.sut.settle()

        XCTAssertEqual(rig.service.reportCalls, [expectedReport()])
    }

    func test_consentChanged_granted_asksAuthorizationOnce_thenSendsTheDay() async {
        let rig = makeSUT(pedometer: MockDailyActivityPedometer(isAuthorized: false))

        rig.sut.consentChanged(consented)
        await rig.sut.settle()

        XCTAssertEqual(rig.pedometer.requestCount, 1)
        XCTAssertEqual(rig.service.reportCalls, [expectedReport()])
    }

    func test_consentChanged_grantedButAuthorizationRefused_sendsNothing() async {
        let rig = makeSUT(pedometer: MockDailyActivityPedometer(isAuthorized: false, grantsOnRequest: false))

        rig.sut.consentChanged(consented)
        await rig.sut.settle()

        XCTAssertEqual(rig.pedometer.requestCount, 1)
        XCTAssertTrue(rig.service.reportCalls.isEmpty)
    }

    func test_consentChanged_alreadyConsented_doesNotAskAgain() async {
        let rig = makeSUT()
        await consent(rig)

        rig.sut.consentChanged(consented)
        await rig.sut.settle()

        XCTAssertEqual(rig.pedometer.requestCount, 0)
    }

    func test_consentChanged_withdrawn_stopsReading_andForgetsWhatWasSent() async {
        let rig = makeSUT()
        await consent(rig)
        await rig.sut.remind()

        rig.sut.consentChanged(withdrawn)
        await rig.sut.settle()
        await rig.sut.remind()

        XCTAssertNil(rig.sut.reporter.ledger)
        XCTAssertEqual(rig.service.reportCalls.count, 1, "rien ne part plus après le retrait")
        XCTAssertEqual(rig.pedometer.readings.count, 1)
    }

    // MARK: - Le compte

    /// #26646 — la session et sa première socket : un seul accord lu ; la borne passée, il se relit.
    func test_signInThenTheFirstSocket_readTheConsentOnce_andALaterSocketReadsItAgain() async {
        let rig = makeSUT(viewer: nil)
        rig.service.consentSettingsResult = .success(consented)
        rig.session.viewer = "me"
        rig.sut.accountChanged(to: "me")
        rig.connected.send(true)
        await rig.sut.settle()
        XCTAssertEqual(rig.service.consentSettingsCount, 1)

        rig.connected.send(false)
        rig.session.elapsed = OwnConsentFreshness.window
        rig.connected.send(true)
        await rig.sut.settle()
        XCTAssertEqual(rig.service.consentSettingsCount, 2)
    }

    func test_accountChanged_toAnotherAccount_forgetsEverything() async {
        let rig = makeSUT()
        rig.sut.accountChanged(to: "me")
        await rig.sut.settle()
        await consent(rig)
        await rig.sut.receive(DailyActivityUpdated(userId: "peer", state: state()))
        await rig.sut.remind()

        rig.session.viewer = "other"
        rig.service.consentSettingsResult = .success(withdrawn)
        rig.sut.accountChanged(to: "other")

        XCTAssertTrue(rig.store.states.isEmpty)
        XCTAssertNil(rig.sut.reporter.ledger)
        XCTAssertNil(rig.sut.consent)
    }

    func test_accountChanged_atLaunch_byTheCacheOwner_keepsTheCache() {
        let rig = makeSUT(cached: [state()], cacheOwner: "me")

        rig.sut.accountChanged(to: "me")

        XCTAssertEqual(rig.store.state(for: "peer"), state())
    }

    func test_accountChanged_atLaunch_byAnotherAccount_dropsTheCache() {
        let rig = makeSUT(cached: [state()], cacheOwner: "other")

        rig.sut.accountChanged(to: "me")

        XCTAssertTrue(rig.store.states.isEmpty)
    }

    func test_accountChanged_toLoggedOut_dropsTheCache() {
        let rig = makeSUT(cached: [state()])
        rig.sut.accountChanged(to: "me")

        rig.session.viewer = nil
        rig.sut.accountChanged(to: nil)

        XCTAssertTrue(rig.store.states.isEmpty)
    }

    func test_accountChanged_toASession_rereadsTheConsent() async {
        let rig = makeSUT()
        rig.service.consentSettingsResult = .success(consented)

        rig.sut.accountChanged(to: "me")
        await rig.sut.settle()

        XCTAssertEqual(rig.sut.consent, consented)
    }
}
