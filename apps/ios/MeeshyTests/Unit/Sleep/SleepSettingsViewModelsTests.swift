import XCTest
import MeeshySDK
@testable import Meeshy

/// « Partager mon sommeil » dans Moi et sur la fiche d'une personne (#18740) : jamais coché par défaut, posé tout de
/// suite, rendu à l'échec avec la phrase qui dit pourquoi ; le partage par personne ne s'ouvre que derrière l'accord.
@MainActor
final class SleepSettingsViewModelsTests: XCTestCase {

    private let clock = Date(timeIntervalSince1970: 1_800_000_000)

    @MainActor
    private final class ManualRecorder {
        var calls: [SleepStateValue] = []
        var outcome: SleepReportOutcome = .recorded
        nonisolated deinit {}
    }

    @MainActor
    private final class Seen {
        var isConsented: Bool?
        nonisolated deinit {}
    }

    private func makeConsentSUT(
        settings: SleepConsentSettings? = MockSleepService.unconsented
    ) -> (SleepConsentSettingsViewModel, MockSleepService, SleepConsentStore, ManualRecorder) {
        let service = MockSleepService()
        let consent = SleepConsentStore(settings: settings)
        let recorder = ManualRecorder()
        let clock = self.clock
        let sut = SleepConsentSettingsViewModel(
            service: service, consent: consent,
            reportManual: { state in
                recorder.calls.append(state)
                return recorder.outcome
            },
            now: { clock }
        )
        return (sut, service, consent, recorder)
    }

    // MARK: - L'accord global

    func test_init_unreadConsent_showsNoToggle_andIsNeverConsented() {
        let (sut, _, _, _) = makeConsentSUT(settings: nil)
        XCTAssertNil(sut.settings)
        XCTAssertFalse(sut.isConsented)
    }

    func test_load_aFreshAccount_isUncheckedByDefault() async {
        let (sut, _, _, _) = makeConsentSUT(settings: nil)
        await sut.load()
        XCTAssertNotNil(sut.settings)
        XCTAssertFalse(sut.isConsented)
    }

    func test_setConsent_on_isShownAtOnce_andSentOnTheVersionRead() async {
        let (sut, service, consent, _) = makeConsentSUT()
        let seen = Seen()
        service.updateConsentHook = { seen.isConsented = consent.isConsented }
        await sut.setConsent(true)
        XCTAssertEqual(seen.isConsented, true)
        XCTAssertEqual(service.updateConsentCalls, [.consent(version: MockSleepService.version)])
        XCTAssertTrue(sut.isConsented)
        XCTAssertTrue(consent.isConsented)
    }

    func test_setConsent_aMinor_isRolledBack_withTheAgeSentence() async {
        let (sut, service, _, _) = makeConsentSUT()
        service.updateConsentResult = .minor
        await sut.setConsent(true)
        XCTAssertFalse(sut.isConsented)
        XCTAssertEqual(sut.notice, SleepWording.consentMinor)
    }

    func test_setConsent_aStaleText_isRolledBack_andReread() async {
        let (sut, service, _, _) = makeConsentSUT()
        service.updateConsentResult = .staleVersion
        await sut.setConsent(true)
        XCTAssertFalse(sut.isConsented)
        XCTAssertEqual(sut.notice, SleepWording.consentStale)
        XCTAssertEqual(service.consentSettingsCallCount, 1)
    }

    func test_setConsent_aFailure_isRolledBack_withAToast() async {
        let (sut, service, _, _) = makeConsentSUT(settings: MockSleepService.consented)
        service.updateConsentResult = .failed
        await sut.setConsent(false)
        XCTAssertTrue(sut.isConsented)
        XCTAssertEqual(sut.notice, SleepWording.saveFailed)
    }

    func test_setConsent_off_withdraws_andForgetsTheManualChoice() async {
        let (sut, service, _, _) = makeConsentSUT(settings: MockSleepService.consented)
        await sut.report(.asleep)
        await sut.setConsent(false)
        XCTAssertEqual(service.updateConsentCalls, [.withdraw])
        XCTAssertFalse(sut.isConsented)
        XCTAssertNil(sut.manualState)
    }

    func test_setConsent_withoutReadSettings_sendsNothing() async {
        let (sut, service, _, _) = makeConsentSUT(settings: nil)
        await sut.setConsent(true)
        XCTAssertTrue(service.updateConsentCalls.isEmpty)
    }

    // MARK: - La correction à la main

    func test_report_withoutConsent_sendsNothing() async {
        let (sut, _, _, recorder) = makeConsentSUT()
        await sut.report(.asleep)
        XCTAssertTrue(recorder.calls.isEmpty)
        XCTAssertNil(sut.manualState)
    }

    func test_report_isShownAtOnce_andKeptWhenRecorded() async {
        let (sut, _, _, recorder) = makeConsentSUT(settings: MockSleepService.consented)
        await sut.report(.awake)
        XCTAssertEqual(recorder.calls, [.awake])
        XCTAssertEqual(sut.manualState, .awake)
        XCTAssertNil(sut.notice)
    }

    func test_report_aRejection_isRolledBack_withAToast() async {
        let (sut, _, _, recorder) = makeConsentSUT(settings: MockSleepService.consented)
        recorder.outcome = .failed
        await sut.report(.asleep)
        XCTAssertNil(sut.manualState)
        XCTAssertEqual(sut.notice, SleepWording.sendFailed)
    }

    func test_report_aConsentRefusal_saysToTurnItOn_andRereads() async {
        let (sut, service, _, recorder) = makeConsentSUT(settings: MockSleepService.consented)
        recorder.outcome = .consentRequired
        await sut.report(.asleep)
        XCTAssertNil(sut.manualState)
        XCTAssertEqual(sut.notice, SleepWording.consentRequired)
        XCTAssertEqual(service.consentSettingsCallCount, 1)
    }

    // MARK: - Le partage par personne

    private func makePersonSUT(consented: Bool?) -> (ProfileSleepViewModel, MockSleepService, SleepConsentStore) {
        let service = MockSleepService()
        let settings: SleepConsentSettings? = consented.map { $0 ? MockSleepService.consented : MockSleepService.unconsented }
        let consent = SleepConsentStore(settings: settings)
        return (ProfileSleepViewModel(userId: "peer", service: service, consent: consent), service, consent)
    }

    func test_person_withoutGlobalConsent_cannotBeOpened() async {
        let (sut, service, _) = makePersonSUT(consented: false)
        await sut.load()
        XCTAssertFalse(sut.canShare)
        await sut.setShared(true)
        XCTAssertTrue(service.updatePersonSettingsCalls.isEmpty)
        XCTAssertEqual(sut.settings?.isShared, false)
    }

    func test_person_isClosedByDefault_andOpensAtOnce_behindTheConsent() async {
        let (sut, service, _) = makePersonSUT(consented: true)
        await sut.load()
        XCTAssertEqual(sut.settings?.isShared, false)
        await sut.setShared(true)
        XCTAssertEqual(service.updatePersonSettingsCalls, [true])
        XCTAssertEqual(sut.settings?.isShared, true)
    }

    func test_person_aFailure_isRolledBack_withAToast() async {
        let (sut, service, _) = makePersonSUT(consented: true)
        await sut.load()
        service.updatePersonSettingsResult = .failure(URLError(.notConnectedToInternet))
        await sut.setShared(true)
        XCTAssertEqual(sut.settings?.isShared, false)
        XCTAssertEqual(sut.notice, SleepWording.saveFailed)
    }

    func test_person_closingStaysPossible_evenWithoutTheConsent() async {
        let (sut, service, _) = makePersonSUT(consented: false)
        await sut.setShared(false)
        XCTAssertEqual(service.updatePersonSettingsCalls, [false])
    }

    func test_person_readsAnUnknownConsent_once_thenFollowsIt() async {
        let (sut, service, consent) = makePersonSUT(consented: nil)
        service.consentSettingsResult = .success(MockSleepService.consented)
        await sut.load()
        XCTAssertEqual(service.consentSettingsCallCount, 1)
        XCTAssertTrue(sut.canShare)
        consent.set(MockSleepService.consented.withdrawn)
        XCTAssertFalse(sut.canShare)
        await sut.load()
        XCTAssertEqual(service.consentSettingsCallCount, 1)
    }

    /// La rangée demande son réglage avec les autres de la fiche (#26646) : attendre d'abord l'accord la laisserait partir
    /// seule, dans une requête de plus.
    func test_person_load_asksItsSettingWhileTheConsentIsStillRead() async {
        let (sut, service, _) = makePersonSUT(consented: nil)
        service.consentSettingsResult = .success(MockSleepService.consented)
        let askedMeanwhile = Locked(0)
        service.consentSettingsHook = { [unowned service] in
            let deadline = Date().addingTimeInterval(5)
            while service.personSettingsCallCount == 0, Date() < deadline { await Task.yield() }
            askedMeanwhile.mutate { $0 = service.personSettingsCallCount }
        }

        await sut.load()

        XCTAssertEqual(askedMeanwhile.read { $0 }, 1)
        XCTAssertEqual(service.personSettingsCallCount, 1)
        XCTAssertTrue(sut.canShare)
        XCTAssertEqual(sut.settings?.isShared, false)
    }
}
