import Combine
import CoreLocation
import XCTest
import MeeshySDK
@testable import Meeshy

/// MOI SUR LA CARTE, MÊME QUAND ELLE EST VIDE (directive porteur 2026-12-06, #22199) : mon épingle porte ma batterie
/// lue sur l'appareil, même si personne ne me voit ; la carte de configuration de mon partage est ouverte d'office,
/// repliable d'un geste ; sans accès à la position, elle propose de l'activer.
@MainActor
final class UnifiedMapSelfPresenceTests: XCTestCase {

    // MARK: - Le badge de batterie de mon épingle

    func test_battery_unknownLevel_drawsNoBadge() {
        XCTAssertNil(UnifiedMapSelfBattery.make(nil), "un niveau inconnu ne s'invente pas")
    }

    func test_battery_knownLevel_isDrawnEvenIfNobodySeesMe() {
        let battery = UnifiedMapSelfBattery.make(BatteryReading(level: 82, charging: false, lowPower: false))

        XCTAssertEqual(battery?.level, 82)
        XCTAssertEqual(battery?.tone, .normal)
        XCTAssertEqual(battery?.systemImage, "battery.75")
    }

    func test_battery_symbol_followsTheLevel() {
        let symbols = [100, 90, 70, 45, 20, 5].map {
            UnifiedMapSelfBattery.make(BatteryReading(level: $0, charging: false, lowPower: false))?.systemImage
        }

        XCTAssertEqual(symbols, ["battery.100", "battery.100", "battery.75", "battery.50", "battery.25", "battery.0"])
    }

    /// Les seuils du contrat partagé (`BatteryContract`), les mêmes qu'Android (`OwnPinBattery`) : bas à 30, critique à 5.
    func test_battery_low_andCritical_followTheSharedContract() {
        func tone(_ level: Int) -> UnifiedMapSelfBattery.Tone? {
            UnifiedMapSelfBattery.make(BatteryReading(level: level, charging: false, lowPower: false))?.tone
        }

        XCTAssertEqual(tone(31), .normal)
        XCTAssertEqual(tone(30), .low)
        XCTAssertEqual(tone(6), .low)
        XCTAssertEqual(tone(5), .critical)
    }

    func test_battery_charging_winsOverTheLevel() {
        let battery = UnifiedMapSelfBattery.make(BatteryReading(level: 3, charging: true, lowPower: false))

        XCTAssertEqual(battery?.tone, .charging)
        XCTAssertEqual(battery?.systemImage, "battery.100percent.bolt")
    }

    func test_battery_percent_isWrittenInTheReadersLocale() {
        let battery = UnifiedMapSelfBattery.make(BatteryReading(level: 82, charging: false, lowPower: false))

        XCTAssertEqual(battery?.percent(locale: Locale(identifier: "en_US")), "82%")
    }

    // MARK: - Le relevé de l'appareil

    func test_monitor_start_readsTheDeviceAtOnce() {
        let device = FakeSelfBatteryDevice(reading: BatteryReading(level: 64, charging: false, lowPower: false))
        let monitor = UnifiedMapSelfBatteryMonitor(device: device)

        monitor.start()

        XCTAssertTrue(device.monitoringEnabled)
        XCTAssertEqual(monitor.battery?.level, 64)
    }

    func test_monitor_followsTheDeviceChanges() async {
        let device = FakeSelfBatteryDevice(reading: BatteryReading(level: 64, charging: false, lowPower: false))
        let monitor = UnifiedMapSelfBatteryMonitor(device: device)
        monitor.start()

        device.reading = BatteryReading(level: 12, charging: false, lowPower: false)
        for _ in 0..<50 where monitor.battery?.level != 12 {
            device.subject.send(())
            try? await Task.sleep(for: .milliseconds(10))
        }

        XCTAssertEqual(monitor.battery?.level, 12)
    }

    func test_monitor_stop_neverTurnsOffTheSharedMonitoring() {
        let device = FakeSelfBatteryDevice(reading: nil)
        let monitor = UnifiedMapSelfBatteryMonitor(device: device)
        monitor.start()

        monitor.stop()

        XCTAssertTrue(device.monitoringEnabled, "le relevé émetteur de la batterie en dépend aussi")
    }

    // MARK: - La carte de configuration, ouverte d'office

    private func stage(mode: UnifiedMapPublicationMode = .density, selected: String? = nil,
                       rail: [String] = [], panel: UnifiedMapSelfPanel) -> UnifiedMapStage {
        UnifiedMapStage.make(mode: mode, focus: .friends, selectedPersonId: selected, rail: rail,
                             railEntryCount: rail.count, zoneCount: 3, selfPanel: panel)
    }

    func test_panel_isOpenAtOpening() {
        XCTAssertEqual(UnifiedMapSelfPanel.atOpening, .open)
    }

    func test_emptyMap_openPanel_showsMyCard() {
        let shown = stage(panel: .open)

        XCTAssertTrue(shown.showsSelfCard, "même sans personne ni donnée, ma carte de configuration est là")
        XCTAssertFalse(shown.showsSelfHandle)
    }

    func test_folded_leavesAHandleToReopen() {
        let shown = stage(panel: .folded)

        XCTAssertFalse(shown.showsSelfCard)
        XCTAssertTrue(shown.showsSelfHandle)
    }

    func test_chosenPerson_holdsTheBottom_myCardYields() {
        let shown = stage(selected: "lina", rail: ["lina"], panel: .open)

        XCTAssertTrue(shown.showsCards)
        XCTAssertFalse(shown.showsSelfCard)
        XCTAssertFalse(shown.showsSelfHandle)
    }

    func test_listMode_openPanel_myCardIsAboveTheList() {
        let shown = stage(mode: .list, panel: .open)

        XCTAssertTrue(shown.showsSelfCard)
        XCTAssertFalse(shown.showsZoneList)
    }

    func test_listMode_foldedPanel_showsTheList_withoutHandle() {
        let shown = stage(mode: .list, panel: .folded)

        XCTAssertTrue(shown.showsZoneList)
        XCTAssertFalse(shown.showsSelfHandle)
    }

    // MARK: - Sans accès à la position

    func test_access_positionKnown_isLocated() {
        XCTAssertEqual(UnifiedMapSelfAccess.make(status: .authorizedWhenInUse, hasPosition: true), .located)
    }

    func test_access_grantedButNoFixYet_isLocating() {
        XCTAssertEqual(UnifiedMapSelfAccess.make(status: .authorizedWhenInUse, hasPosition: false), .locating)
        XCTAssertFalse(UnifiedMapSelfAccess.locating.offersToEnable)
    }

    func test_access_neverAsked_offersToEnable() {
        let access = UnifiedMapSelfAccess.make(status: .notDetermined, hasPosition: false)

        XCTAssertEqual(access, .askable)
        XCTAssertTrue(access.offersToEnable)
    }

    func test_access_refused_offersToEnable_fromTheSystemSettings() {
        XCTAssertEqual(UnifiedMapSelfAccess.make(status: .denied, hasPosition: false), .refused)
        XCTAssertEqual(UnifiedMapSelfAccess.make(status: .restricted, hasPosition: false), .refused)
        XCTAssertTrue(UnifiedMapSelfAccess.refused.offersToEnable)
    }

    // MARK: - La carte ne masque pas mon épingle

    func test_camera_openingOnMe_withMyCardOpen_liftsMeAboveTheCard() {
        let me = UnifiedMapPoint(latitude: 48.85, longitude: 2.35)
        var camera = UnifiedMapCamera()

        camera.settle(opening: .me, me: me, people: [], peopleAreSettled: true,
                      bottomClearance: UnifiedMapCamera.selfCardClearance)

        guard let region = camera.focus?.region else { return XCTFail("aucun cadrage") }
        let top = region.centerLatitude + region.latitudeDelta / 2
        let fromTop = (top - me.latitude) / region.latitudeDelta
        XCTAssertEqual(fromTop, (1 - UnifiedMapCamera.selfCardClearance) / 2, accuracy: 0.001)
        XCTAssertEqual(region.centerLongitude, me.longitude, accuracy: 0.0001)
    }

    func test_camera_peopleFraming_withMyCardOpen_keepsEveryoneAboveTheCard() {
        let me = UnifiedMapPoint(latitude: 48.85, longitude: 2.35)
        let lina = UnifiedMapPoint(latitude: 48.80, longitude: 2.30)
        var camera = UnifiedMapCamera()

        camera.settle(opening: .people, me: me, people: [lina], peopleAreSettled: true,
                      bottomClearance: UnifiedMapCamera.selfCardClearance)

        guard let region = camera.focus?.region else { return XCTFail("aucun cadrage") }
        let bottomOfCleared = region.centerLatitude - region.latitudeDelta / 2
            + region.latitudeDelta * UnifiedMapCamera.selfCardClearance
        XCTAssertGreaterThan(lina.latitude, bottomOfCleared)
        XCTAssertGreaterThan(me.latitude, bottomOfCleared)
    }

    func test_camera_locateMe_withMyCardOpen_liftsMeToo() {
        let me = UnifiedMapPoint(latitude: 48.85, longitude: 2.35)
        var camera = UnifiedMapCamera()

        camera.located(me, bottomClearance: UnifiedMapCamera.selfCardClearance)

        guard let region = camera.focus?.region else { return XCTFail("aucun cadrage") }
        XCTAssertLessThan(region.centerLatitude, me.latitude)
    }
}

@MainActor
private final class FakeSelfBatteryDevice: BatteryDeviceReading {
    var isTrackable = true
    var deviceLabel: String? = "iPhone"
    var reading: BatteryReading?
    private(set) var monitoringEnabled = false
    let subject = PassthroughSubject<Void, Never>()

    nonisolated deinit {}

    init(reading: BatteryReading?) {
        self.reading = reading
    }

    func enableMonitoring() { monitoringEnabled = true }
    func disableMonitoring() { monitoringEnabled = false }
    func currentReading() -> BatteryReading? { reading }
    var changes: AnyPublisher<Void, Never> { subject.eraseToAnyPublisher() }
}
