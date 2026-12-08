import CryptoKit
import XCTest
@testable import Meeshy
import MeeshySDK

/// #22450 — dans l'onglet Meeshy du panneau : quitter la page verrouille le
/// Kernel, et un dossier à code propre reste ouvert UNE minute après qu'on en
/// est sorti, tant qu'on est encore dans le Kernel (K3).
@MainActor
final class KernelPanelLockTests: XCTestCase {

    // MARK: - La page du panneau quitte l'écran

    func test_aPageCenteredOnScreen_isOnScreen() {
        let screen = CGRect(x: 0, y: 0, width: 390, height: 844)
        XCTAssertTrue(KernelPageVisibility.isOnScreen(CGRect(x: 0, y: 500, width: 390, height: 300), in: screen))
    }

    func test_aPageSwipedAwayForTheNextTab_isOffScreen() {
        let screen = CGRect(x: 0, y: 0, width: 390, height: 844)
        XCTAssertFalse(KernelPageVisibility.isOnScreen(CGRect(x: 390, y: 500, width: 390, height: 300), in: screen))
        XCTAssertFalse(KernelPageVisibility.isOnScreen(CGRect(x: -250, y: 500, width: 390, height: 300), in: screen),
                       "plus de la moitié de la page partie : on a changé d'onglet")
    }

    func test_aPageWithoutWidth_isOffScreen() {
        XCTAssertFalse(KernelPageVisibility.isOnScreen(.zero, in: CGRect(x: 0, y: 0, width: 390, height: 844)))
    }

    // MARK: - La minute d'un dossier à code (loi)

    func test_grace_keepsAFolderOpenForOneMinute_thenExpiresIt() {
        let left = Date(timeIntervalSince1970: 1_000)
        var grace = KernelCategoryGrace()

        grace.left(.video, at: left)

        XCTAssertEqual(grace.expired(at: left.addingTimeInterval(59)), [])
        XCTAssertEqual(grace.expired(at: left.addingTimeInterval(60)), [.video])
    }

    func test_grace_comingBackBeforeTheMinute_forgetsTheDeadline() {
        let left = Date(timeIntervalSince1970: 1_000)
        var grace = KernelCategoryGrace()
        grace.left(.video, at: left)

        grace.entered(.video)

        XCTAssertEqual(grace.expired(at: left.addingTimeInterval(600)), [])
    }

    // MARK: - La minute d'un dossier à code (coffre)

    func test_anOwnCodeFolder_leftMoreThanAMinuteAgo_asksForItsCodeAgain_theVaultStaysOpen() async throws {
        let model = try await Self.openedModel(ownCode: [.video])
        let left = Date(timeIntervalSince1970: 1_000)
        XCTAssertTrue(model.isReadable(.video))

        model.categoryLeft(.video, now: left)
        model.expireCategoryGrace(now: left.addingTimeInterval(30))
        XCTAssertTrue(model.isReadable(.video), "avant la minute : pas de code")

        model.expireCategoryGrace(now: left.addingTimeInterval(61))
        XCTAssertFalse(model.isReadable(.video))
        XCTAssertFalse(model.openedCategories.contains(.video))
        XCTAssertTrue(model.isOpen)
        XCTAssertTrue(model.isReadable(.image))
    }

    func test_anOwnCodeFolder_reenteredWithinTheMinute_staysOpen() async throws {
        let model = try await Self.openedModel(ownCode: [.video])
        let left = Date(timeIntervalSince1970: 1_000)

        model.categoryLeft(.video, now: left)
        model.categoryEntered(.video)
        model.expireCategoryGrace(now: left.addingTimeInterval(120))

        XCTAssertTrue(model.isReadable(.video))
    }

    func test_anInheritedFolder_neverExpiresWhileTheKernelIsOpen() async throws {
        let model = try await Self.openedModel(ownCode: [])
        let left = Date(timeIntervalSince1970: 1_000)

        model.categoryLeft(.image, now: left)
        model.expireCategoryGrace(now: left.addingTimeInterval(3_600))

        XCTAssertTrue(model.isReadable(.image))
    }

    func test_leavingTheKernel_dropsEveryPendingMinute() async throws {
        let model = try await Self.openedModel(ownCode: [.video])
        model.categoryLeft(.video, now: Date(timeIntervalSince1970: 1_000))

        await model.leave().value

        XCTAssertTrue(model.categoryGrace.expired(at: .distantFuture).isEmpty)
    }

    // MARK: - L'écho de ses propres actions ne verrouille pas

    func test_ownEcho_isAbsorbedOnce_withinItsWindow() {
        let now = Date(timeIntervalSince1970: 1_000)
        var echoes = KernelOwnEchoes()
        echoes.expect("created", at: now)

        XCTAssertTrue(echoes.absorb("created", at: now.addingTimeInterval(2)))
        XCTAssertFalse(echoes.absorb("created", at: now.addingTimeInterval(3)), "une seule fois : le suivant vient d'ailleurs")
    }

    func test_ownEcho_expires_soAnotherDevicesEventStillLocks() {
        let now = Date(timeIntervalSince1970: 1_000)
        var echoes = KernelOwnEchoes()
        echoes.expect("category-code-changed", at: now)

        XCTAssertFalse(echoes.absorb("category-code-changed", at: now.addingTimeInterval(KernelOwnEchoes.window + 1)))
        XCTAssertFalse(echoes.absorb("locked", at: now))
    }

    func test_creatingTheKernel_absorbsTheServersCreatedEcho_andStaysOpen() async throws {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let grant = try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey())
        let service = MockKernelService(status: try Self.status(ownCode: []), grant: grant)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks())

        let outcome = await model.create(code: "soleil42mer")

        XCTAssertEqual(outcome, .created)
        XCTAssertFalse(model.stateEventLocks(reason: "created"), "l'écho de sa propre création ne referme pas le coffre")
        XCTAssertTrue(model.stateEventLocks(reason: "created"), "un second « created » vient d'un autre appareil")
        XCTAssertTrue(model.isOpen)
    }

    func test_settingAnOwnCode_absorbsItsEcho() async throws {
        let model = try await Self.openedModel(ownCode: [])

        _ = await model.setOwnCode("482913", for: .video)

        XCTAssertFalse(model.stateEventLocks(reason: "category-code-changed"))
        XCTAssertTrue(model.stateEventLocks(reason: "locked"))
    }

    // MARK: - Fabrique

    private static func openedModel(ownCode: Set<KernelCategory>) async throws -> KernelVaultModel {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let grant = try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey())
        let service = MockKernelService(status: try status(ownCode: ownCode), grant: grant)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks())
        let outcome = await model.unlock(code: "code-du-kernel-1")
        XCTAssertEqual(outcome, .opened)
        return model
    }

    private static func status(ownCode: Set<KernelCategory>) throws -> KernelStatus {
        let categories = KernelCategory.allCases.map { category in
            "{\"category\":\"\(category.rawValue)\",\"mode\":\"\(ownCode.contains(category) ? "OWN_CODE" : "INHERITED")\",\"itemCount\":0}"
        }
        let json = """
        {"state":"ACTIVE","ready":true,"consecutiveFailures":0,"attemptsBeforeNextConsequence":3,
         "nextConsequence":"pause","nextPauseMs":3600000,"nextFailureDestroys":false,
         "categories":[\(categories.joined(separator: ","))]}
        """
        return try MeeshyCoders.decoder(.api).decode(KernelStatus.self, from: Data(json.utf8))
    }
}
