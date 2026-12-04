import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// L'accord et le geste dans Moi, et le partage par personne sur la fiche d'un Sang (#18749). L'interrupteur n'est
/// jamais coché d'avance, l'accord porte sur la version LUE, une version périmée se relit, sous 15 ans il se retire ;
/// le geste sans accord ouvre l'accord puis prévient les Sangs dès qu'il est donné ; chaque échec se dit par un toast.
@MainActor
final class UnwellSettingsViewModelsTests: XCTestCase {

    private let current = "2026-12-01"
    private let clock = Date(timeIntervalSince1970: 1_800_000_000)

    private var consented: UnwellConsentSettings {
        UnwellConsentSettings(consentedAt: clock.addingTimeInterval(-86_400), consentVersion: current, currentVersion: current)
    }

    private final class MemoryCacheOwner: UnwellCacheOwnerStoring {
        var owner: String?
    }

    private func makeSUT(settings: UnwellConsentSettings? = nil) -> (sut: UnwellSettingsViewModel, service: MockUnwellService, center: UnwellCenter) {
        let clock = self.clock
        let service = MockUnwellService()
        if let settings { service.consentSettingsResult = .success(settings) }
        let center = UnwellCenter(
            store: UnwellStateStore(persistence: MemoryUnwellStatePersistence(), now: { clock }),
            feed: UnwellAnnouncementFeed(now: { clock }),
            service: service,
            viewerId: { "me" },
            displayName: { _ in nil },
            now: { clock },
            declaredEvents: Empty().eraseToAnyPublisher(),
            clearedEvents: Empty().eraseToAnyPublisher(),
            connected: Empty().eraseToAnyPublisher(),
            cacheOwner: MemoryCacheOwner()
        )
        return (UnwellSettingsViewModel(service: service, center: center), service, center)
    }

    // MARK: - L'accord

    func test_load_withoutConsent_isNeverPreChecked() async {
        let (sut, _, _) = makeSUT()

        await sut.load()

        XCTAssertFalse(sut.isConsented)
        XCTAssertFalse(sut.needsReconsent)
    }

    func test_toggleOn_opensTheConsentText_withoutSavingAnything() async {
        let (sut, service, _) = makeSUT()
        await sut.load()

        await sut.toggle(true)

        XCTAssertTrue(sut.isConsentSheetPresented)
        XCTAssertTrue(service.updateConsentCalls.isEmpty, "cocher ne vaut pas accord : seul « J'accepte » enregistre")
    }

    func test_accept_savesTheConsent_onTheVersionRead() async {
        let (sut, service, _) = makeSUT()
        await sut.load()
        await sut.toggle(true)

        await sut.accept()

        XCTAssertEqual(service.updateConsentCalls, [.consent(version: current)])
        XCTAssertTrue(sut.isConsented)
        XCTAssertFalse(sut.isConsentSheetPresented)
        XCTAssertEqual(service.declareCount, 0, "cocher l'interrupteur ne prévient personne")
    }

    func test_accept_whenMinor_retiresTheToggle_andSaysWhy() async {
        let (sut, service, _) = makeSUT()
        await sut.load()
        service.updateConsentResults = [.minor]

        await sut.accept()

        XCTAssertTrue(sut.isMinor)
        XCTAssertFalse(sut.isConsented)
        XCTAssertEqual(sut.notice, UnwellWording.consentMinor)
    }

    func test_accept_onAStaleVersion_reloads_andAsksToReread() async {
        let (sut, service, _) = makeSUT()
        await sut.load()
        service.updateConsentResults = [.staleVersion]

        await sut.accept()

        XCTAssertEqual(sut.notice, UnwellWording.consentStale)
        XCTAssertFalse(sut.isConsented)
    }

    func test_accept_failed_saysSo() async {
        let (sut, service, _) = makeSUT()
        await sut.load()
        service.updateConsentResults = [.failed]

        await sut.accept()

        XCTAssertEqual(sut.notice, UnwellWording.saveFailed)
        XCTAssertFalse(sut.isConsented)
    }

    func test_load_withConsentOnAnOlderText_needsReconsent() async {
        let (sut, _, _) = makeSUT(settings: UnwellConsentSettings(consentedAt: clock, consentVersion: "2026-01-01", currentVersion: current))

        await sut.load()

        XCTAssertTrue(sut.needsReconsent)
        XCTAssertFalse(sut.isConsented, "un accord sur un texte périmé ne vaut pas")
    }

    func test_toggleOn_whenMinor_doesNotOpenTheText() async {
        let (sut, service, _) = makeSUT()
        await sut.load()
        service.updateConsentResults = [.minor]
        await sut.accept()
        sut.notice = nil

        await sut.toggle(true)

        XCTAssertFalse(sut.isConsentSheetPresented)
        XCTAssertEqual(sut.notice, UnwellWording.consentMinor)
    }

    func test_cancelConsent_closesTheText_withoutSaving() async {
        let (sut, service, _) = makeSUT()
        await sut.load()
        await sut.toggle(true)

        sut.cancelConsent()

        XCTAssertFalse(sut.isConsentSheetPresented)
        XCTAssertTrue(service.updateConsentCalls.isEmpty)
    }

    // MARK: - Le retrait

    func test_toggleOff_withdraws_andForgetsMyDeclaration() async {
        let (sut, service, center) = makeSUT(settings: consented)
        await sut.load()
        _ = await center.declare()

        await sut.toggle(false)

        XCTAssertEqual(service.updateConsentCalls, [.withdraw])
        XCTAssertFalse(sut.isConsented)
        XCTAssertNil(center.ownDeclaration, "le signal en cours s'efface avec l'accord")
        XCTAssertEqual(service.clearCount, 0, "la passerelle a déjà levé : rien à relever")
    }

    func test_toggleOff_whenBusy_replaysTheWithdrawalOnce_andStaysOff() async {
        let (sut, service, center) = makeSUT(settings: consented)
        await sut.load()
        _ = await center.declare()
        service.updateConsentResults = [.busy]

        await sut.toggle(false)

        XCTAssertEqual(service.updateConsentCalls, [.withdraw, .withdraw])
        XCTAssertFalse(sut.isConsented)
        XCTAssertNil(center.ownDeclaration)
        XCTAssertNil(sut.notice)
    }

    func test_toggleOff_whenFailed_restoresTheConsent_andSaysSo() async {
        let (sut, service, _) = makeSUT(settings: consented)
        await sut.load()
        service.updateConsentResults = [.failed]

        await sut.toggle(false)

        XCTAssertTrue(sut.isConsented)
        XCTAssertEqual(sut.notice, UnwellWording.saveFailed)
    }

    // MARK: - Le geste

    func test_declare_withConsent_warnsTheBloodCircle_inOneTap() async {
        let (sut, service, _) = makeSUT(settings: consented)
        await sut.load()

        await sut.declare()

        XCTAssertEqual(service.declareCount, 1)
        XCTAssertNotNil(sut.declaration)
        XCTAssertFalse(sut.isWorking)
    }

    func test_declare_withoutConsent_opensTheConsent_thenDeclaresOnceAccepted() async {
        let (sut, service, _) = makeSUT()
        await sut.load()

        await sut.declare()

        XCTAssertTrue(sut.isConsentSheetPresented)
        XCTAssertEqual(service.declareCount, 0)

        await sut.accept()

        XCTAssertEqual(service.declareCount, 1, "l'intention de la personne n'est pas perdue en chemin")
        XCTAssertNotNil(sut.declaration)
    }

    func test_declareAfterCancel_doesNotDeclareOnALaterAcceptance() async {
        let (sut, service, _) = makeSUT()
        await sut.load()
        await sut.declare()
        sut.cancelConsent()

        await sut.toggle(true)
        await sut.accept()

        XCTAssertEqual(service.declareCount, 0, "un geste abandonné ne part pas plus tard")
    }

    func test_declare_whenTheServerAsksForConsent_reopensTheConsent() async {
        let (sut, service, _) = makeSUT(settings: consented)
        await sut.load()
        service.declareResults = [.consentRequired]

        await sut.declare()

        XCTAssertTrue(sut.isConsentSheetPresented)
        XCTAssertNil(sut.declaration)
    }

    func test_declare_failed_rollsBack_andSaysSo() async {
        let (sut, service, _) = makeSUT(settings: consented)
        await sut.load()
        service.declareResults = [.failed]

        await sut.declare()

        XCTAssertNil(sut.declaration)
        XCTAssertEqual(sut.notice, UnwellWording.declareFailed)
    }

    func test_feelBetter_cleared_removesTheDeclaration() async {
        let (sut, _, _) = makeSUT(settings: consented)
        await sut.load()
        await sut.declare()

        await sut.feelBetter()

        XCTAssertNil(sut.declaration)
        XCTAssertNil(sut.notice)
    }

    func test_feelBetter_failed_keepsTheDeclaration_andSaysSo() async {
        let (sut, service, _) = makeSUT(settings: consented)
        await sut.load()
        await sut.declare()
        service.clearResults = [.busy]

        await sut.feelBetter()

        XCTAssertNotNil(sut.declaration)
        XCTAssertEqual(sut.notice, UnwellWording.clearFailed)
    }

    // MARK: - Le partage par personne

    func test_person_withConsent_isOnByDefault() async {
        let service = MockUnwellService()
        service.consentSettingsResult = .success(consented)
        let sut = ProfileUnwellViewModel(userId: "peer", service: service)

        await sut.load()

        XCTAssertTrue(sut.isConsented)
        XCTAssertTrue(sut.isOn)
    }

    func test_person_withoutConsent_isOff_andCannotBeChanged() async {
        let service = MockUnwellService()
        let sut = ProfileUnwellViewModel(userId: "peer", service: service)
        await sut.load()

        await sut.setShared(true)

        XCTAssertFalse(sut.isOn, "sans accord global, personne n'est prévenu")
        XCTAssertTrue(service.updatePersonSettingsCalls.isEmpty)
    }

    func test_person_exclusion_isSaved() async {
        let service = MockUnwellService()
        service.consentSettingsResult = .success(consented)
        let sut = ProfileUnwellViewModel(userId: "peer", service: service)
        await sut.load()

        await sut.setShared(false)

        XCTAssertEqual(service.updatePersonSettingsCalls, [false])
        XCTAssertFalse(sut.isOn)
    }

    func test_person_exclusionFailed_rollsBack_andSaysSo() async {
        let service = MockUnwellService()
        service.consentSettingsResult = .success(consented)
        service.updatePersonSettingsResult = .failure(URLError(.notConnectedToInternet))
        let sut = ProfileUnwellViewModel(userId: "peer", service: service)
        await sut.load()

        await sut.setShared(false)

        XCTAssertTrue(sut.isOn)
        XCTAssertEqual(sut.notice, UnwellWording.saveFailed)
    }

    func test_person_exclusionBusy_keepsTheToggle_andReplaysOnce_silently() async {
        let service = MockUnwellService()
        service.consentSettingsResult = .success(consented)
        service.updatePersonSettingsResult = .failure(MeeshyError.server(statusCode: 503, message: "UNWELL_BUSY"))
        let sut = ProfileUnwellViewModel(userId: "peer", service: service)
        await sut.load()

        await sut.setShared(false)

        XCTAssertFalse(sut.isOn, "l'exclusion est déjà écrite : l'interrupteur ne revient pas en arrière")
        XCTAssertEqual(service.updatePersonSettingsCalls, [false, false])
        XCTAssertNil(sut.notice)
    }
}
