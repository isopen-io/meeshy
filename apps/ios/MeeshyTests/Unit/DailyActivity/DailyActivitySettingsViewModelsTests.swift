import XCTest
import MeeshySDK
@testable import Meeshy

/// L'accord dans Moi et le partage par personne sur la fiche d'un Sang (#18750). L'interrupteur n'est jamais coché
/// d'avance, l'accord porte sur la version LUE et se remet au centre (qui seul demande l'autorisation « Mouvements et
/// forme »), une version périmée se relit, sous 15 ans il se grise ; la rangée par personne est posée tout de suite et
/// rendue à l'échec, avec un toast.
@MainActor
final class DailyActivitySettingsViewModelsTests: XCTestCase {

    private let current = "2026-12-04"
    private let clock = Date(timeIntervalSince1970: 1_800_000_000)

    private var consented: DailyActivityConsentSettings {
        DailyActivityConsentSettings(consentedAt: clock.addingTimeInterval(-86_400), consentVersion: current, currentVersion: current)
    }

    @MainActor
    private final class ConsentSink {
        var received: [DailyActivityConsentSettings] = []
    }

    private func makeSUT(settings: DailyActivityConsentSettings? = nil)
        -> (sut: DailyActivitySettingsViewModel, service: MockDailyActivityService, sink: ConsentSink) {
        let service = MockDailyActivityService()
        if let settings { service.consentSettingsResult = .success(settings) }
        let sink = ConsentSink()
        let sut = DailyActivitySettingsViewModel(service: service, consentChanged: { sink.received.append($0) })
        return (sut, service, sink)
    }

    // MARK: - L'accord

    func test_load_withoutConsent_isNeverPreChecked() async {
        let (sut, _, _) = makeSUT()

        await sut.load()

        XCTAssertFalse(sut.isConsented)
        XCTAssertFalse(sut.isConsentSheetPresented)
    }

    func test_toggleOn_opensTheConsentText_withoutSavingAnything() async {
        let (sut, service, sink) = makeSUT()
        await sut.load()

        await sut.toggle(true)

        XCTAssertTrue(sut.isConsentSheetPresented)
        XCTAssertTrue(service.updateConsentCalls.isEmpty)
        XCTAssertTrue(sink.received.isEmpty)
    }

    func test_accept_savesTheConsent_onTheVersionRead_andHandsItToTheCenter() async {
        let (sut, service, sink) = makeSUT()
        await sut.load()
        await sut.toggle(true)

        await sut.accept()

        XCTAssertEqual(service.updateConsentCalls, [.consent(version: current)])
        XCTAssertTrue(sut.isConsented)
        XCTAssertFalse(sut.isConsentSheetPresented)
        XCTAssertEqual(sink.received.map(\.isConsented), [true])
    }

    func test_accept_whenMinor_greysTheToggle_andSaysWhy() async {
        let (sut, service, sink) = makeSUT()
        service.updateConsentResults = [.minor]
        await sut.load()

        await sut.accept()

        XCTAssertTrue(sut.isMinor)
        XCTAssertFalse(sut.isConsented)
        XCTAssertEqual(sut.notice, DailyActivityWording.consentMinor)
        XCTAssertTrue(sink.received.isEmpty)
    }

    func test_toggleOn_whenMinor_doesNotOpenTheText() async {
        let (sut, service, _) = makeSUT()
        service.updateConsentResults = [.minor]
        await sut.load()
        await sut.accept()
        sut.notice = nil

        await sut.toggle(true)

        XCTAssertFalse(sut.isConsentSheetPresented)
        XCTAssertEqual(sut.notice, DailyActivityWording.consentMinor)
    }

    func test_accept_onAStaleVersion_reloads_andAsksToReread() async {
        let (sut, service, _) = makeSUT()
        service.updateConsentResults = [.staleVersion]
        await sut.load()
        let readsBefore = service.consentSettingsCount

        await sut.accept()

        XCTAssertEqual(service.consentSettingsCount, readsBefore + 1)
        XCTAssertEqual(sut.notice, DailyActivityWording.consentStale)
    }

    func test_accept_failed_saysSo() async {
        let (sut, service, sink) = makeSUT()
        service.updateConsentResults = [.failed]
        await sut.load()

        await sut.accept()

        XCTAssertFalse(sut.isConsented)
        XCTAssertEqual(sut.notice, DailyActivityWording.saveFailed)
        XCTAssertTrue(sink.received.isEmpty)
    }

    func test_load_withConsentOnAnOlderText_needsReconsent() async {
        let (sut, _, _) = makeSUT(settings: DailyActivityConsentSettings(consentedAt: clock, consentVersion: "2026-01-01",
                                                                       currentVersion: current))

        await sut.load()

        XCTAssertTrue(sut.needsReconsent)
        XCTAssertFalse(sut.isConsented)
    }

    func test_cancelConsent_closesTheText_withoutSaving() async {
        let (sut, service, _) = makeSUT()
        await sut.load()
        await sut.toggle(true)

        sut.cancelConsent()

        XCTAssertFalse(sut.isConsentSheetPresented)
        XCTAssertTrue(service.updateConsentCalls.isEmpty)
    }

    func test_toggleOff_withdraws_andHandsTheWithdrawalToTheCenter() async {
        let (sut, service, sink) = makeSUT(settings: consented)
        await sut.load()

        await sut.toggle(false)

        XCTAssertEqual(service.updateConsentCalls, [.withdraw])
        XCTAssertFalse(sut.isConsented)
        XCTAssertEqual(sink.received.map(\.isConsented), [false])
    }

    func test_toggleOff_whenBusy_stopsCollectingAtOnce_andReplaysTheWithdrawalOnce() async {
        let (sut, service, sink) = makeSUT(settings: consented)
        service.updateConsentResults = [.busy]
        await sut.load()

        await sut.toggle(false)

        XCTAssertEqual(service.updateConsentCalls, [.withdraw, .withdraw])
        XCTAssertFalse(sut.isConsented)
        XCTAssertEqual(sink.received.first?.isConsented, false, "l'accord est déjà effacé côté serveur : la collecte s'arrête")
        XCTAssertNil(sut.notice)
    }

    func test_toggleOff_whenFailed_restoresTheConsent_andSaysSo() async {
        let (sut, service, sink) = makeSUT(settings: consented)
        service.updateConsentResults = [.failed]
        await sut.load()

        await sut.toggle(false)

        XCTAssertTrue(sut.isConsented)
        XCTAssertEqual(sut.notice, DailyActivityWording.saveFailed)
        XCTAssertTrue(sink.received.isEmpty)
    }

    // MARK: - Par personne

    private func makeRow(consent: DailyActivityConsentSettings, shared: Bool = true)
        -> (sut: ProfileDailyActivityViewModel, service: MockDailyActivityService) {
        let service = MockDailyActivityService()
        service.consentSettingsResult = .success(consent)
        service.personSettingsResult = .success(DailyActivityPersonSettings(userId: "peer", isShared: shared))
        return (ProfileDailyActivityViewModel(userId: "peer", service: service), service)
    }

    func test_personRow_underConsent_isOnByDefault() async {
        let (sut, _) = makeRow(consent: consented)

        await sut.load()

        XCTAssertTrue(sut.isConsented)
        XCTAssertTrue(sut.isOn)
    }

    func test_personRow_withoutConsent_isOff_andChangesNothing() async {
        let (sut, service) = makeRow(consent: DailyActivityConsentSettings(consentedAt: nil, consentVersion: nil, currentVersion: current))
        await sut.load()

        await sut.setShared(false)

        XCTAssertFalse(sut.isOn)
        XCTAssertTrue(service.updatePersonSettingsCalls.isEmpty)
    }

    func test_personRow_setShared_isSaved() async {
        let (sut, service) = makeRow(consent: consented)
        await sut.load()

        await sut.setShared(false)

        XCTAssertEqual(service.updatePersonSettingsCalls, [false])
        XCTAssertFalse(sut.isOn)
    }

    func test_personRow_setShared_failed_rollsBack_andSaysSo() async {
        let (sut, service) = makeRow(consent: consented)
        service.updatePersonSettingsResult = .failure(URLError(.notConnectedToInternet))
        await sut.load()

        await sut.setShared(false)

        XCTAssertTrue(sut.isOn)
        XCTAssertEqual(sut.notice, DailyActivityWording.saveFailed)
    }

    func test_personRow_setShared_busy_keepsTheToggle_andReplaysOnce_silently() async {
        let (sut, service) = makeRow(consent: consented)
        service.updatePersonSettingsResult = .failure(MeeshyError.server(statusCode: 503, message: "ACTIVITY_BUSY"))
        await sut.load()

        await sut.setShared(false)

        XCTAssertFalse(sut.isOn, "l'exclusion est déjà écrite : l'interrupteur ne revient pas en arrière")
        XCTAssertEqual(service.updatePersonSettingsCalls, [false, false])
        XCTAssertNil(sut.notice)
    }
}
