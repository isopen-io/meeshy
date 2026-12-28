import XCTest
import MeeshySDK
@testable import Meeshy

/// Les deux réglages du mode de déplacement (#18742) : la coupure GLOBALE dans Moi et l'accord PAR PERSONNE sur la fiche
/// d'un Sang — jamais pré-coché, désactivé tant que la coupure est active, posé tout de suite et rendu à l'échec.
@MainActor
final class MotionSettingsViewModelsTests: XCTestCase {

    private struct Offline: Error {}

    private func sharing(_ enabled: Bool?, peers: Set<String> = []) -> MotionSharingStore {
        MotionSharingStore(sharingEnabled: enabled, openedStorage: MemoryMotionOpenedPeers(peers))
    }

    // MARK: - La coupure globale

    func test_global_load_readsTheServedSwitch() async {
        let service = MockMotionService()
        service.emitterSettingsResult = .success(MotionEmitterSettings(sharingEnabled: false))
        let store = sharing(nil)
        let sut = MotionSharingSettingsViewModel(service: service, sharing: store)
        await sut.load()
        XCTAssertEqual(sut.sharingEnabled, false)
        XCTAssertEqual(store.sharingEnabled, false)
    }

    func test_global_setSharing_isPostedAtOnce_andSaved() async {
        let service = MockMotionService()
        let store = sharing(true)
        let sut = MotionSharingSettingsViewModel(service: service, sharing: store)
        await sut.setSharing(false)
        XCTAssertEqual(service.updateEmitterSettingsCalls, [false])
        XCTAssertEqual(store.sharingEnabled, false)
        XCTAssertNil(sut.notice)
    }

    func test_global_setSharing_failure_rollsBack_andSaysSo() async {
        let service = MockMotionService()
        service.updateEmitterSettingsResult = .failure(Offline())
        let store = sharing(true)
        let sut = MotionSharingSettingsViewModel(service: service, sharing: store)
        await sut.setSharing(false)
        XCTAssertEqual(store.sharingEnabled, true)
        XCTAssertEqual(sut.notice, MotionWording.saveFailed)
    }

    func test_global_beforeItIsRead_nothingIsWritten() async {
        let service = MockMotionService()
        let sut = MotionSharingSettingsViewModel(service: service, sharing: sharing(nil))
        await sut.setSharing(true)
        XCTAssertTrue(service.updateEmitterSettingsCalls.isEmpty)
    }

    // MARK: - L'accord par personne

    func test_person_load_isClosedByDefault_andNotesWhatIsServed() async {
        let service = MockMotionService()
        let store = sharing(true, peers: ["peer"])
        let sut = ProfileMotionViewModel(userId: "peer", service: service, sharing: store)
        await sut.load()
        XCTAssertEqual(sut.settings?.isShared, false)
        XCTAssertFalse(store.openedPeers.contains("peer"))
    }

    func test_person_load_readsTheGlobalSwitchWhenUnknown() async {
        let service = MockMotionService()
        let store = sharing(nil)
        let sut = ProfileMotionViewModel(userId: "peer", service: service, sharing: store)
        await sut.load()
        XCTAssertEqual(service.emitterSettingsCallCount, 1)
        XCTAssertTrue(sut.canShare)
    }

    /// La rangée demande son réglage avec les autres de la fiche (#26646) : attendre d'abord la coupure globale la laisserait
    /// partir seule, dans une requête de plus.
    func test_person_load_asksItsSettingWhileTheGlobalSwitchIsStillRead() async {
        let service = MockMotionService()
        let sut = ProfileMotionViewModel(userId: "peer", service: service, sharing: sharing(nil))
        let askedMeanwhile = Locked(0)
        service.emitterSettingsHook = { [unowned service] in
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

    func test_person_setShared_opensIt_andTheDeviceStartsCounting() async {
        let service = MockMotionService()
        let store = sharing(true)
        let sut = ProfileMotionViewModel(userId: "peer", service: service, sharing: store)
        await sut.setShared(true)
        XCTAssertEqual(service.updatePersonSettingsCalls, [true])
        XCTAssertEqual(sut.settings?.isShared, true)
        XCTAssertTrue(store.openedPeers.contains("peer"))
        XCTAssertTrue(store.collects)
    }

    func test_person_setShared_failure_rollsBack_andSaysSo() async {
        let service = MockMotionService()
        service.updatePersonSettingsResult = .failure(Offline())
        let store = sharing(true)
        let sut = ProfileMotionViewModel(userId: "peer", service: service, sharing: store)
        await sut.load()
        await sut.setShared(true)
        XCTAssertEqual(sut.settings?.isShared, false)
        XCTAssertEqual(sut.notice, MotionWording.saveFailed)
        XCTAssertFalse(store.openedPeers.contains("peer"))
    }

    func test_person_withTheGlobalSwitchCut_cannotOpen_butCanStillClose() async {
        let service = MockMotionService()
        let store = sharing(false, peers: ["peer"])
        let sut = ProfileMotionViewModel(userId: "peer", service: service, sharing: store)
        XCTAssertFalse(sut.canShare)
        await sut.setShared(true)
        XCTAssertTrue(service.updatePersonSettingsCalls.isEmpty)
        await sut.setShared(false)
        XCTAssertEqual(service.updatePersonSettingsCalls, [false])
        XCTAssertFalse(store.openedPeers.contains("peer"))
    }

    func test_person_followsTheGlobalSwitch_live() {
        let store = sharing(false)
        let sut = ProfileMotionViewModel(userId: "peer", service: MockMotionService(), sharing: store)
        XCTAssertFalse(sut.canShare)
        store.setSharing(true)
        XCTAssertTrue(sut.canShare)
    }
}
