import SwiftUI
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #23091 — aucun changement d'état du Kernel sans raison dite : au journal, et au pavé quand ce n'était pas un geste.
@MainActor
final class KernelTraceTests: XCTestCase {

    private func opened() async throws -> (phone: KernelPhone, model: KernelVaultModel) {
        let phone = KernelPhone(KernelGatewayDouble())
        return (phone, try await phone.openKernel())
    }

    func test_eachWayOut_namesItsReason() async throws {
        let ways: [(KernelExit, @MainActor (KernelVaultModel) -> Void)] = [
            (.left, { $0.leave() }),
            (.background, { $0.scenePhaseChanged(.background) }),
            (.sessionEnded, { $0.handle(KernelServiceError.sessionRequired) }),
            (.stateChanged, { $0.stateChanged(nil) }),
        ]
        for (why, goOut) in ways {
            let (_, model) = try await opened()
            XCTAssertNil(model.closedBy, "ouvert, il n'a rien à expliquer")

            goOut(model)

            XCTAssertFalse(model.isOpen, why.rawValue)
            XCTAssertEqual(model.closedBy, why)
        }
    }

    /// La page se démonte après coup : la raison dite reste la première.
    func test_aSecondWayOut_doesNotHideTheFirst() async throws {
        let (_, model) = try await opened()
        model.handle(KernelServiceError.sessionRequired)
        model.leave()
        XCTAssertEqual(model.closedBy, .sessionEnded)
    }

    func test_openingAgain_clearsTheReason() async throws {
        let (_, model) = try await opened()
        await model.stateChanged(nil)?.value
        let outcome = await model.unlock(code: KernelGatewayDouble.code)
        XCTAssertEqual(outcome, .opened)
        XCTAssertNil(model.closedBy)
    }

    /// Une minute de dossier écoulée referme ce dossier, jamais le Kernel.
    func test_theMinuteOfAFolder_closesNothingElse() async throws {
        let phone = KernelPhone(KernelGatewayDouble(ownCodes: [.image]))
        let model = try await phone.openKernel(opening: .image)
        let epoch = model.epoch
        model.categoryLeft(.image, now: Date(timeIntervalSinceNow: -61))
        model.expireCategoryGrace()
        XCTAssertFalse(model.isReadable(.image), "le code se redemande après la minute")
        XCTAssertTrue(model.isOpen)
        XCTAssertEqual(model.epoch, epoch)
        XCTAssertNil(model.closedBy)
    }

    func test_onlyWhatTheUserDidNotDo_isSaidAboveThePad() {
        XCTAssertEqual(KernelExit.allCases.filter { $0.notice != nil }, [.sessionEnded, .stateChanged])
    }

    /// Le journal ne porte ni nombre d'échecs, ni date, ni message : seulement le nom de la phase.
    func test_aLine_holdsNothingSensitive() {
        let failed = KernelPhase.failed("message du serveur"), paused = KernelPhase.pausedUntil(Date(), failures: 7)
        XCTAssertEqual(KernelTrace.line(.phase(from: failed, to: paused), epoch: 3), "kernel [epoch 3] phase failed -> paused")
        XCTAssertEqual(KernelTrace.line(.closed(.stateChanged, wasOpen: true), epoch: 4), "kernel [epoch 4] closed: state-changed")
        XCTAssertEqual(KernelTrace.line(.page(.anotherTab)), "kernel page another-tab")
    }
}
