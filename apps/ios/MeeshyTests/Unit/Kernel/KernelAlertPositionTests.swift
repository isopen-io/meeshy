import Foundation
import XCTest
@testable import Meeshy
import MeeshySDK

/// #22777 — la position dans les alertes du Kernel : consentie, déjà connue, jamais attendue.
@MainActor
final class KernelAlertPositionTests: XCTestCase {

    private final class Reader: LocationAskPositionReading {
        var permission: LocationAskPermission
        var decision: LocationAskPermission
        var known: LocationAskPosition?
        private(set) var measures = 0

        init(_ permission: LocationAskPermission, thenDecides decision: LocationAskPermission? = nil, known: LocationAskPosition? = nil) {
            self.permission = permission
            self.decision = decision ?? permission
            self.known = known
        }

        nonisolated deinit {}

        func readPosition() async -> LocationAskPosition? {
            measures += 1
            permission = decision
            return known
        }

        func knownPosition(within age: TimeInterval) -> LocationAskPosition? { known }
    }

    private static let here = LocationAskPosition(latitude: 48.85, longitude: 2.35, accuracy: 12, measuredAt: Date())

    private func model(_ gateway: KernelGatewayDouble, _ reader: Reader) async -> KernelVaultModel {
        let model = KernelVaultModel(service: gateway.service(), opaque: KernelCodeDouble(gateway: gateway),
                                     backgroundTasks: RecordingBackgroundTasks(), alertPosition: KernelAlertPositionSource(reader: reader))
        await model.refresh()
        return model
    }

    func test_withConsent_everyAttempt_carriesTheKnownPosition() async throws {
        let gateway = KernelGatewayDouble()
        gateway.serveAlertPosition(true)
        let reader = Reader(.granted, known: Self.here)
        let model = await model(gateway, reader)

        _ = await model.unlock(code: "mauvais-code")
        let outcome = await model.unlock(code: KernelGatewayDouble.code)

        XCTAssertEqual(outcome, .opened)
        let sent = ["latitude": 48.85, "longitude": 2.35, "accuracy": 12.0]
        XCTAssertEqual(gateway.attemptPositions, [sent, sent], "l'essai raté et l'essai réussi")
        XCTAssertEqual(reader.measures, 0, "un essai n'attend aucune mesure")
    }

    func test_withoutConsent_orWithoutAKnownPosition_theFieldIsAbsent() async throws {
        for (consent, known) in [(false, Self.here), (true, nil), (nil, Self.here)] as [(Bool?, LocationAskPosition?)] {
            let gateway = KernelGatewayDouble()
            if let consent { gateway.serveAlertPosition(consent) }
            let reader = Reader(.undetermined, known: known)
            let model = await model(gateway, reader)

            _ = await model.unlock(code: "mauvais-code")

            XCTAssertEqual(gateway.attemptPositions, [nil])
            XCTAssertEqual(reader.measures, 0, "un essai ne demande jamais l'autorisation")
        }
    }

    func test_turningItOn_asksThePermission_thenTellsTheGateway() async throws {
        let gateway = KernelGatewayDouble()
        gateway.serveAlertPosition(false)
        let model = await model(gateway, Reader(.undetermined, thenDecides: .granted))
        _ = await model.unlock(code: KernelGatewayDouble.code)

        let isDone = await model.setAlertPosition(true)

        XCTAssertTrue(isDone)
        XCTAssertEqual(gateway.alertPositionConsent, true)
        XCTAssertEqual(model.status?.alertPosition, true)
    }

    func test_aRefusedPermission_leavesItOff_andSaysSo() async throws {
        let gateway = KernelGatewayDouble()
        gateway.serveAlertPosition(false)
        let model = await model(gateway, Reader(.undetermined, thenDecides: .denied))
        _ = await model.unlock(code: KernelGatewayDouble.code)

        let isDone = await model.setAlertPosition(true)

        XCTAssertFalse(isDone)
        XCTAssertEqual(gateway.alertPositionConsent, false, "rien n'est parti")
    }

    func test_turningItOff_asksNothing() async throws {
        let gateway = KernelGatewayDouble()
        gateway.serveAlertPosition(true)
        let reader = Reader(.denied)
        let model = await model(gateway, reader)
        _ = await model.unlock(code: KernelGatewayDouble.code)

        _ = await model.setAlertPosition(false)

        XCTAssertEqual(gateway.alertPositionConsent, false)
        XCTAssertEqual(reader.measures, 0)
    }

    func test_thePad_measuresAhead_onlyWithConsentAndPermission() async throws {
        let gateway = KernelGatewayDouble()
        gateway.serveAlertPosition(true)
        for (permission, expected) in [(LocationAskPermission.granted, 1), (.undetermined, 0), (.denied, 0)] {
            let reader = Reader(permission)
            let model = await model(gateway, reader)
            await model.alertPosition.prepare(for: model.status)
            XCTAssertEqual(reader.measures, expected)
        }
    }
}
