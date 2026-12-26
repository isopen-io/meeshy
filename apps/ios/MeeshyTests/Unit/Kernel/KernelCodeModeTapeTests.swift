import Combine
import CryptoKit
import MeeshyUI
import XCTest
@testable import MeeshySDK
@testable import Meeshy

/// #25158 — la bande témoin du parcours AVEC code : la suite exacte des requêtes de quatre ajouts, enregistrée avant
/// l'ajout sans code. Quand « Demander le code à chaque ajout » est activé, elle ne change pas d'une requête. Seule différence depuis
/// #26486 : un message cherche d'abord s'il est déjà là, dans la liste déchiffrée sur l'appareil.
@MainActor
final class KernelCodeModeTapeTests: XCTestCase {

    func test_add_sendsTheSameRequests() async throws {
        for (server, gateway) in try Self.gateways() {
            let stage = Stage(gateway)

            await stage.keep([Self.photo()])

            let expected = [Self.vaultOpening, Self.newItem(in: "IMAGE"), Self.end].flatMap { $0 }
            XCTAssertEqual(gateway.tape, expected, server)
        }
    }

    func test_add_toAFolderWithItsOwnCode_sendsTheSameRequests() async throws {
        for (server, gateway) in try Self.gateways(ownCodes: [.video]) {
            let stage = Stage(gateway)

            await stage.keep([Self.photo(in: .video)], opening: .video)

            let expected = [Self.vaultOpening, Self.folderOpening, Self.newItem(in: "VIDEO"), Self.end].flatMap { $0 }
            XCTAssertEqual(gateway.tape, expected, server)
        }
    }

    func test_add_cutThenRetried_sendsTheSameRequests() async throws {
        for (server, gateway) in try Self.gateways() {
            let stage = Stage(gateway)
            let photo = Self.photo()
            gateway.cutNextUpload()

            await stage.keep([photo])
            await stage.keep([photo])

            let item = Self.newItem(in: "IMAGE")
            let expected = [Self.vaultOpening, Array(item.prefix(2)), Self.end, Self.vaultReopening, item, Self.end].flatMap { $0 }
            XCTAssertEqual(gateway.tape, expected, server)
        }
    }

    func test_keepAMessage_sendsTheSameRequests() async throws {
        for (server, gateway) in try Self.gateways() {
            let stage = Stage(gateway)

            try await stage.keep(KernelKeptVaultTests.parcel())

            let folder = ["POST /me/kernel/folders {folder,wrappedKey}"]
            let alreadyThere = ["GET /me/kernel/items?category=KEPT&limit=60"]
            let expected = [Self.vaultOpening, folder, alreadyThere, Array(Self.newItem(in: "KEPT").prefix(3)), Self.end].flatMap { $0 }
            XCTAssertEqual(gateway.tape, expected, server)
        }
    }

    // MARK: - Ce qui part

    /// La feuille lit l'état en paraissant ; chaque code le relit avant de partir, et plus après (#26547). La première ouverture
    /// depuis le lancement le dit (#22782) ; les suivantes, et celle d'un dossier, se taisent.
    private static let vaultOpening = ["GET /me/kernel", "GET /me/kernel", "POST /me/kernel/unlock/start {startLoginRequest,target}",
                                       "POST /me/kernel/unlock/finish {finishLoginRequest,firstSinceLaunch,loginId}"]
    private static let folderOpening = ["GET /me/kernel", "POST /me/kernel/unlock/start {startLoginRequest,target}",
                                        "POST /me/kernel/unlock/finish {finishLoginRequest,loginId}"]
    private static let vaultReopening = ["GET /me/kernel"] + folderOpening
    private static let end = ["POST /me/kernel/lock {}"]

    private static func newItem(in folder: String) -> [String] {
        ["POST /me/kernel/items {category,cipherSize,clientItemId,encryptedManifest,partCount,wrappedDek}",
         "PUT /me/kernel/items/i1/parts/0 <octets>", "POST /me/kernel/items/i1/commit {}",
         "GET /me/kernel/items?category=\(folder)&limit=60", "GET /me/kernel"]
    }

    // MARK: - Fabrique

    /// Une passerelle qui ne connaît pas les dépôts, et une qui les connaît, réglage activé.
    private static func gateways(ownCodes: Set<KernelCategory> = []) throws -> [(String, KernelTapeGateway)] {
        let vault = KernelTapeGateway.Vault(ownCodes: ownCodes)
        let setting = "deposit-setting:v1|\(KernelTapeGateway.vaultId)|1|2|CODE_REQUIRED"
        let seal = try KernelCrypto.seal(Data(setting.utf8), key: vault.masterKey, aad: "deposit-setting:v1").base64URLEncodedKernel()
        return [
            ("passerelle sans dépôts", KernelTapeGateway(vault: vault)),
            ("réglage activé", KernelTapeGateway(
                vault: vault,
                depositStatus: #"{"available":true,"requiresCode":true,"settingVersion":2,"unconverted":0,"folders":[]}"#,
                depositGrant: """
                {"vaultId":"\(KernelTapeGateway.vaultId)","epoch":1,"requiresCode":true,"settingSeal":"\(seal)","settingVersion":2,"keys":[]}
                """)),
        ]
    }

    private static func photo(in category: KernelCategory = .image) -> KernelIncoming {
        KernelIncoming(data: Data(repeating: 3, count: 32), name: "plage.jpg", mimeType: "image/jpeg", category: category, source: "conversation")
    }

    /// Le parcours de la feuille d'ajout, écrans en moins : lire l'état, ouvrir avec le code, garder, sortir.
    @MainActor
    private final class Stage {
        nonisolated deinit {}
        private let gateway: KernelTapeGateway
        private let service: KernelService
        private let revocations = KernelRevocations()
        private let pins = InMemoryDepositPins()
        private let keeper = KernelBackgroundKeep(announcer: SilentAnnouncer(), retry: { _ in }, center: NotificationCenter(),
                                                  owner: { KernelKeptVaultTests.account }, accounts: Empty<String?, Never>().eraseToAnyPublisher(),
                                                  sessionEnding: nil, retryMessage: { _ in })

        init(_ gateway: KernelTapeGateway) {
            self.gateway = gateway
            service = gateway.service()
        }

        func keep(_ items: [KernelIncoming], opening category: KernelCategory? = nil) async {
            let model = await openedModel(opening: category)
            await keeper.keep(items, from: 0, with: model).value
            await leaveIsOver()
        }

        func keep(_ parcel: KernelKeptParcel) async {
            let model = await openedModel()
            await keeper.keep(parcel, with: model).value
            await leaveIsOver()
        }

        private func openedModel(opening category: KernelCategory? = nil) async -> KernelVaultModel {
            let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: gateway.vault.exportKey.base64URLEncodedKernel()),
                                         thumbnails: KernelThumbnailCache(), backgroundTasks: RecordingBackgroundTasks(),
                                         keptService: service, keptAvailability: KernelKeptVaultTests.availability(),
                                         revocations: revocations, deposits: KernelDepositRing(service: service, pins: pins),
                                         account: { KernelKeptVaultTests.account })
            await model.refresh()
            let vault = await model.unlock(code: "code-du-kernel-1")
            XCTAssertEqual(vault, .opened)
            guard let category else { return model }
            let folder = await model.unlock(code: "code-du-kernel-1", category: category)
            XCTAssertEqual(folder, .opened)
            XCTAssertTrue(model.isReadable(category))
            return model
        }

        /// La révocation est la dernière requête du parcours.
        private func leaveIsOver() async {
            for revocation in revocations.hurry() { await revocation.value }
        }
    }

    @MainActor
    private final class SilentAnnouncer: KernelKeepAnnouncing {
        nonisolated deinit {}
        func adding() {}
        func kept(_ toast: FeedbackToast) {}
        func stopped(_ message: String, retry: @escaping () -> Void) {}
        func retryWithdrawn() {}
        func refused(_ message: String) {}
    }
}
