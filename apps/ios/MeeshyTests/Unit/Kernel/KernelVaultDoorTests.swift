import Combine
import CryptoKit
import MeeshySDK
import MeeshyUI
import SwiftUI
import XCTest
@testable import Meeshy

/// #26080 — la porte du coffre suit le vrai travail de `unlock` : fermée tant que le serveur n'a pas accepté le code,
/// entrouverte ensuite, puis ouverte au rythme des dossiers lus.
@MainActor
final class KernelVaultDoorTests: XCTestCase {
    private static let code = "code-du-kernel-1"

    // MARK: - Les étapes, dites par le modèle

    func test_unlock_whileTheServerHasNotAnswered_theDoorStaysClosed() async throws {
        let (model, service) = try locked()
        await service.holdUnlockFinish()

        let unlocking = Task { await model.unlock(code: Self.code, warmsRecents: true) }
        await service.untilUnlockFinishWaits()

        XCTAssertEqual(model.door, .checking)
        XCTAssertEqual(model.door.openness, 0)
        await service.releaseUnlockFinish()
        _ = await unlocking.value
    }

    func test_unlock_accepted_theDoorIsAjar_untilAFolderIsRead() async throws {
        let (model, service) = try locked()
        await service.hold(.items)

        let unlocking = Task { await model.unlock(code: Self.code, warmsRecents: true) }
        await service.untilWaiting(at: .items)

        XCTAssertEqual(model.door, .ajar)
        await service.release(.items)
        _ = await unlocking.value
        XCTAssertEqual(model.door, .opening(1))
    }

    func test_unlock_theDoorOpensOneFolderAtATime_andNeverGoesBack() async throws {
        let (model, _) = try locked()
        var seen: [KernelVaultDoor] = []
        let watching = model.$door.sink { seen.append($0) }
        defer { watching.cancel() }

        let outcome = await model.unlock(code: Self.code, warmsRecents: true)

        XCTAssertEqual(outcome, .opened)
        XCTAssertEqual(seen.map(\.openness), seen.map(\.openness).sorted())
        let folders = KernelCategory.allCases.count
        let read = (1...folders).map { KernelVaultDoor.reading($0, of: folders) }
        XCTAssertEqual(seen.filter { if case .opening = $0 { true } else { false } }.prefix(folders).map { $0 }, read)
    }

    func test_unlock_wrongCode_theDoorNeverMoves() async throws {
        let (model, service) = try locked()
        await service.rejectNextUnlock(with: try Self.failure())
        var seen: [KernelVaultDoor] = []
        let watching = model.$door.sink { seen.append($0) }
        defer { watching.cancel() }

        _ = await model.unlock(code: "mauvais-code", warmsRecents: true)

        XCTAssertTrue(seen.allSatisfy { $0.openness == 0 })
        XCTAssertEqual(model.door, .closed)
    }

    func test_unlock_leftWhileTheFoldersAreRead_theDoorCloses_andStaysClosed() async throws {
        let (model, service) = try locked()
        await service.hold(.items)
        let unlocking = Task { await model.unlock(code: Self.code, warmsRecents: true) }
        await service.untilWaiting(at: .items)

        await model.leave().value
        XCTAssertEqual(model.door, .closed)
        await service.release(.items)
        _ = await unlocking.value

        XCTAssertEqual(model.door, .closed)
    }

    /// Garder, ou ouvrir un dossier, ne précharge rien : le code accepté, le coffre est prêt.
    func test_unlock_withNothingToRead_theDoorOpensWhileTheStateIsReadAgain() async throws {
        let (model, service) = try locked()
        await service.hold(.status)

        let unlocking = Task { await model.unlock(code: Self.code) }
        await service.untilWaiting(at: .status)

        XCTAssertEqual(model.door, .opening(1))
        await service.release(.status)
        _ = await unlocking.value
    }

    func test_codePadAppeared_aDoorLeftOpenByThePreviousCode_closes() async throws {
        let (model, _) = try locked()
        _ = await model.unlock(code: Self.code)
        XCTAssertEqual(model.door, .opening(1))

        model.codePadAppeared()

        XCTAssertEqual(model.door, .closed)
    }

    // MARK: - Chaque code a sa porte

    /// Garder un média d'un dossier à code propre : le coffre ouvert, le pavé du dossier paraît AVANT la fin de la
    /// relecture de l'état. Son code n'est pas saisi : la porte y est fermée.
    func test_folderCode_shownWhileTheVaultFinishesOpening_hasAClosedDoor() async throws {
        let (model, service) = try locked(ownCode: [.image])
        await service.hold(.status)
        let unlocking = Task { await model.unlock(code: Self.code) }
        await service.untilWaiting(at: .status)
        XCTAssertEqual(KernelKeepStage.resolve(isOpen: model.isOpen, settingUp: model.setupInProgress, pending: [.image], readable: model.isReadable),
                       .categoryCode(.image))

        let screen = RenderedScreen(KernelUnlockView(model: model, info: model.lockInfo, category: .image, onCancel: {})
            .environment(\.scenePhase, .active))
        defer { screen.dismount() }

        XCTAssertTrue(screen.says(KernelVaultDoor.closed.spoken))
        XCTAssertFalse(screen.says(KernelVaultDoor.ajar.spoken))
        XCTAssertEqual(model.door(above: .image), .closed)
        XCTAssertEqual(model.door(above: nil), .opening(1), "le coffre, lui, est bien ouvert")
        await service.release(.status)
        _ = await unlocking.value
    }

    func test_folderCode_accepted_opensItsOwnDoor() async throws {
        let exportKey = Self.exportKey, masterKey = KernelCrypto.randomKey()
        let (model, service) = try locked(ownCode: [.image], masterKey: masterKey)
        _ = await model.unlock(code: Self.code)
        await service.serveCategoryGrant(try KernelPanelLockTests.grant(exportKey: exportKey, masterKey: masterKey, ownCode: [.image], target: "IMAGE"))

        _ = await model.unlock(code: Self.code, category: .image)

        XCTAssertEqual(model.door(above: .image), .opening(1))
        XCTAssertEqual(model.door(above: nil), .closed)
    }

    /// Le serveur accepte sans rendre la clé du dossier : rien ne s'ouvre, la porte non plus.
    func test_folderCode_acceptedWithoutItsKey_theDoorNeverMoves() async throws {
        let exportKey = Self.exportKey, masterKey = KernelCrypto.randomKey()
        let (model, service) = try locked(ownCode: [.image], masterKey: masterKey)
        _ = await model.unlock(code: Self.code)
        await service.serveCategoryGrant(try KernelPanelLockTests.grant(exportKey: exportKey, masterKey: masterKey, ownCode: [.audio], target: "AUDIO"))
        model.codePadAppeared()
        var seen: [KernelVaultDoor] = []
        let watching = model.$door.sink { seen.append($0) }
        defer { watching.cancel() }

        _ = await model.unlock(code: Self.code, category: .image)

        XCTAssertFalse(model.isReadable(.image))
        XCTAssertTrue(seen.allSatisfy { !$0.isAccepted })
        XCTAssertEqual(model.door, .closed)
    }

    // MARK: - La place

    func test_side_theVaultShrinksThenLeaves_beforeThePadDoes() {
        XCTAssertEqual(KernelVaultDoorLayout.side(in: CGSize(width: 402, height: 780), isAccessibilitySize: false), KernelVaultDoorLayout.largest)
        let small = KernelVaultDoorLayout.side(in: CGSize(width: 375, height: 580), isAccessibilitySize: false)
        XCTAssertNotNil(small)
        XCTAssertLessThan(small ?? .infinity, KernelVaultDoorLayout.largest)
        XCTAssertNil(KernelVaultDoorLayout.side(in: CGSize(width: 375, height: 500), isAccessibilitySize: false))
        XCTAssertNil(KernelVaultDoorLayout.side(in: CGSize(width: 402, height: 780), isAccessibilitySize: true))
    }

    func test_side_whateverTheHeight_theVaultLeavesThePadItsComfortableKeys() {
        for height in stride(from: CGFloat(300), through: 900, by: 20) {
            guard let side = KernelVaultDoorLayout.side(in: CGSize(width: 402, height: height), isAccessibilitySize: false) else { continue }
            let pad = CGSize(width: 402, height: height - side - KernelVaultDoorLayout.margin(side: side) - KernelVaultDoorLayout.spacing)
            XCTAssertGreaterThanOrEqual(KernelPinPadLook.keySide(in: pad), KernelVaultDoorLayout.comfortableKey - 0.01, "\(height)")
            XCTAssertEqual(KernelVaultDoorLayout.padHeight(in: height, below: side), pad.height, accuracy: 0.01, "\(height)")
        }
        XCTAssertEqual(KernelVaultDoorLayout.padHeight(in: 400, below: nil), 400)
    }

    /// Sur la feuille « Ajouter au Kernel » d'un grand iPhone, un petit coffre tient au-dessus du pavé.
    func test_side_inTheKeepSheet_aSmallVaultFits() throws {
        let side = try XCTUnwrap(KernelVaultDoorLayout.side(in: CGSize(width: 362, height: 545), isAccessibilitySize: false))
        XCTAssertGreaterThanOrEqual(side, KernelVaultDoorLayout.smallest)
        XCTAssertLessThan(side, KernelVaultDoorLayout.largest)
    }

    /// À aucun moment de sa course la porte ne sort de l'air gardé au-dessus du coffre (projection de son angle arrondi).
    func test_margin_holdsTheDoorAllTheWay() {
        let side = KernelVaultDoorLayout.largest
        for degrees in stride(from: 0.0, through: 108, by: 4) {
            for turn in stride(from: 0.0, through: 90, by: 5) {
                let corner = KernelVaultArt.corner, angle = turn * .pi / 180
                let height = 0.5 - corner + corner * CGFloat(sin(angle))
                let reach = 1 - corner + corner * CGFloat(cos(angle))
                let projected = height / (1 - KernelVaultArt.perspective * reach * CGFloat(sin(degrees * .pi / 180)))
                XCTAssertLessThanOrEqual((projected - 0.5) * side, KernelVaultDoorLayout.margin(side: side), "\(degrees) \(turn)")
            }
        }
    }

    func test_spoken_eachStateIsSaid() {
        XCTAssertEqual(Set([KernelVaultDoor.closed, .checking, .ajar].map(\.spoken)).count, 3)
        XCTAssertEqual(KernelVaultDoor.ajar.spoken, KernelVaultDoor.opening(0.5).spoken)
    }

    // MARK: - Fabriques

    private func locked() throws -> (KernelVaultModel, MockKernelService) {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let grant = try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey(), categoryKey: KernelCrypto.randomKey())
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3), grant: grant)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks())
        return (model, service)
    }

    private static let exportKey = Data((0..<64).map { UInt8($0) })

    private func locked(ownCode: Set<KernelCategory>, masterKey: SymmetricKey = KernelCrypto.randomKey()) throws -> (KernelVaultModel, MockKernelService) {
        let grant = try KernelPanelLockTests.grant(exportKey: Self.exportKey, masterKey: masterKey, ownCode: ownCode, target: "VAULT")
        let service = MockKernelService(status: try KernelPanelLockTests.status(ownCode: ownCode), grant: grant)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: Self.exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks())
        return (model, service)
    }

    private static func failure() throws -> KernelUnlockFailure {
        try MeeshyCoders.decoder(.api).decode(KernelUnlockFailure.self, from: Data("""
        {"consecutiveFailures":1,"destroyed":false,"attemptsBeforeNextConsequence":2,"nextFailureDestroys":false}
        """.utf8))
    }
}
