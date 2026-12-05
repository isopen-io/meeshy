import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// « Dispo pour un appel » dans Moi et sur la fiche d'un Ami (#18743) : deux choix d'un toucher, « Plus dispo » une fois
/// posé, un toast à l'échec ; et, par personne, « Lui montrer quand je suis dispo pour un appel », coché par défaut,
/// posé tout de suite, rendu à l'échec, gardé et rejoué sur un 503.
@MainActor
final class CallAvailabilitySettingsViewModelsTests: XCTestCase {

    private let clock = Date(timeIntervalSince1970: 1_800_000_000)

    private final class MemoryCacheOwner: CallAvailabilityCacheOwnerStoring {
        var owner: String? = "me"
    }

    private func makeCenter(service: MockCallAvailabilityService) -> CallAvailabilityCenter {
        let clock = self.clock
        return CallAvailabilityCenter(
            store: CallAvailabilityStateStore(persistence: MemoryCallAvailabilityStatePersistence(), now: { clock }),
            feed: CallAvailabilityAnnouncementFeed(now: { clock }),
            service: service,
            viewerId: { "me" },
            displayName: { _ in nil },
            now: { clock },
            timeZone: { TimeZone(identifier: "Europe/Paris")! },
            updatedEvents: Empty().eraseToAnyPublisher(),
            clearedEvents: Empty().eraseToAnyPublisher(),
            connected: Empty().eraseToAnyPublisher(),
            cacheOwner: MemoryCacheOwner()
        )
    }

    private func makeSettings() -> (CallAvailabilitySettingsViewModel, MockCallAvailabilityService) {
        let service = MockCallAvailabilityService()
        service.acknowledgedWindow = CallAvailabilityWindow(since: clock, until: clock.addingTimeInterval(3_600))
        return (CallAvailabilitySettingsViewModel(center: makeCenter(service: service)), service)
    }

    // MARK: - Moi

    func test_load_readsMyStateFromTheServer_onEveryDevice() async {
        let (sut, service) = makeSettings()
        service.mineResult = .success(CallAvailabilityWindow(since: clock, until: clock.addingTimeInterval(900)))

        await sut.load()

        XCTAssertEqual(sut.window?.until, clock.addingTimeInterval(900))
    }

    func test_choose_posts_andShowsTheWindow() async {
        let (sut, service) = makeSettings()

        await sut.choose(.evening)

        XCTAssertEqual(service.setCalls, [.evening])
        XCTAssertEqual(sut.window, service.acknowledgedWindow)
        XCTAssertNil(sut.notice)
    }

    func test_choose_failure_rollsBack_withAToast() async {
        let (sut, service) = makeSettings()
        service.setResults = [.failed]

        await sut.choose(.hour)

        XCTAssertNil(sut.window)
        XCTAssertEqual(sut.notice, CallAvailabilityWording.setFailed)
    }

    func test_end_failure_keepsTheWindow_withAToast() async {
        let (sut, service) = makeSettings()
        await sut.choose(.hour)
        service.clearResults = [.failed]

        await sut.end()

        XCTAssertNotNil(sut.window)
        XCTAssertEqual(sut.notice, CallAvailabilityWording.endFailed)
    }

    func test_end_success_offersTheTwoChoicesAgain() async {
        let (sut, _) = makeSettings()
        await sut.choose(.hour)

        await sut.end()

        XCTAssertNil(sut.window)
        XCTAssertNil(sut.notice)
    }

    // MARK: - Par personne

    func test_person_load_readsTheServedSetting_sharedByDefault() async {
        let service = MockCallAvailabilityService()
        let sut = ProfileCallAvailabilityViewModel(userId: "peer", service: service)

        await sut.load()

        XCTAssertTrue(sut.isOn)
    }

    func test_person_setShared_isOptimistic_andSent() async {
        let service = MockCallAvailabilityService()
        let sut = ProfileCallAvailabilityViewModel(userId: "peer", service: service)
        await sut.load()

        await sut.setShared(false)

        XCTAssertFalse(sut.isOn)
        XCTAssertEqual(service.updatePersonSettingsCalls, [false])
    }

    func test_person_setShared_failure_rollsBack_withAToast() async {
        let service = MockCallAvailabilityService()
        service.updatePersonSettingsResults = [.failure(URLError(.notConnectedToInternet))]
        let sut = ProfileCallAvailabilityViewModel(userId: "peer", service: service)
        await sut.load()

        await sut.setShared(false)

        XCTAssertTrue(sut.isOn)
        XCTAssertEqual(sut.notice, CallAvailabilityWording.saveFailed)
    }

    func test_person_setShared_busy_keepsTheSwitch_andReplaysOnce() async {
        let service = MockCallAvailabilityService()
        service.updatePersonSettingsResults = [.failure(MeeshyError.server(statusCode: 503, message: "Réessayez"))]
        let sut = ProfileCallAvailabilityViewModel(userId: "peer", service: service)
        await sut.load()

        await sut.setShared(false)

        XCTAssertFalse(sut.isOn)
        XCTAssertEqual(service.updatePersonSettingsCalls, [false, false])
        XCTAssertNil(sut.notice)
    }
}
