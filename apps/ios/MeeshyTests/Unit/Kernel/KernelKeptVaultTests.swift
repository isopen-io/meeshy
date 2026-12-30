import Combine
import CryptoKit
import SwiftUI
import XCTest
import MeeshySDK
@testable import Meeshy

/// La passerelle des messages gardés, en mémoire.
actor FakeKeptGateway: KernelKeptServiceProviding {
    struct Cut: Error {}
    var folderKey: String?
    var rows: [KernelKeptRow] = []
    var deposits: [KernelKeptDeposit] = []
    var committed: Set<String> = []
    var parts: [String: Data] = [:]
    var downloads: [Int] = []
    var statusReads = 0
    private var failingUploads = 0
    private var losesCommitAnswer = false
    private var duringCommit: (@Sendable () async -> Void)?
    private var duringEnsure: (@Sendable () async -> Void)?
    private var served: @Sendable (KernelKeptRow) -> KernelKeptRow = { $0 }
    private var duringListing: (@Sendable () async -> Void)?
    private var duringDelete: (@Sendable () async -> Void)?
    private var refusesLists = false
    private var refusesDeletes = false
    private var refusesStatus = false
    private var repeatsCursor = false
    private let pageSize: Int

    init(pageSize: Int = 60) { self.pageSize = pageSize }

    func failUploads(_ count: Int) { failingUploads = count }
    func failLists(_ fails: Bool = true) { refusesLists = fails }
    func failDeletes() { refusesDeletes = true }
    func failStatus() { refusesStatus = true }
    func repeatCursor() { repeatsCursor = true }
    func loseCommitAnswer() { losesCommitAnswer = true }
    func whileCommitting(_ act: @escaping @Sendable () async -> Void) { duringCommit = act }
    func whileEnsuring(_ act: @escaping @Sendable () async -> Void) { duringEnsure = act }
    /// Une seule fois, liste demandée et pas encore rendue ; la requête répond ensuite à l'annulation, comme `URLSession`.
    func whileListing(_ act: @escaping @Sendable () async -> Void) { duringListing = act }
    func whileDeleting(_ act: @escaping @Sendable () async -> Void) { duringDelete = act }
    /// Une ligne validée par un autre appareil.
    func hold(_ row: KernelKeptRow) {
        rows.append(row)
        committed.insert(row.id)
    }
    func serve(_ change: @escaping @Sendable (KernelKeptRow) -> KernelKeptRow) { served = change }
    func forgetDownloads() { downloads = [] }
    /// Les fichiers partent, les lignes restent servies.
    func dropParts() { parts = [:] }

    func status() async throws -> KernelStatus {
        statusReads += 1
        if refusesStatus { throw Cut() }
        return try await KernelKeptVaultTests.status(ready: folderKey != nil, count: committed.count)
    }

    func ensureKeptFolder(wrappedKey: String, session: String) async -> String {
        await duringEnsure?()
        if folderKey == nil { folderKey = wrappedKey }
        return folderKey ?? wrappedKey
    }

    func createKeptItem(_ item: KernelKeptDeposit, session: String) -> KernelKeptCreated {
        deposits.append(item)
        let row = rows.first { $0.clientItemId == item.clientItemId } ?? {
            let new = KernelKeptRow(id: "k\(rows.count)", clientItemId: item.clientItemId, partCount: item.partCount,
                                    encryptedManifest: item.encryptedManifest, wrappedDek: item.wrappedDek, createdAt: Date(timeIntervalSince1970: Double(rows.count)))
            rows.append(new)
            return new
        }()
        return KernelKeptCreated(id: row.id, isCommitted: committed.contains(row.id), wrappedDek: row.wrappedDek)
    }

    func keptItems(cursor: String?, session: String) async throws -> KernelKeptRows {
        if let act = duringListing {
            duringListing = nil
            await act()
            try Task.checkCancellation()
        }
        if refusesLists { throw Cut() }
        let all = Array(rows.filter { committed.contains($0.id) }.reversed())
        if repeatsCursor { return KernelKeptRows(items: [], nextCursor: cursor) }
        let from = cursor.flatMap(Int.init) ?? 0
        let next = from + pageSize
        return KernelKeptRows(items: all.dropFirst(from).prefix(pageSize).map(served), nextCursor: next < all.count ? String(next) : nil)
    }

    func keptItem(id: String, session: String) throws -> KernelKeptRow {
        guard let row = rows.first(where: { $0.id == id }) else { throw KernelServiceError.itemNotFound }
        return served(row)
    }

    func uploadPart(itemId: String, index: Int, bytes: Data, session: String) throws {
        if failingUploads > 0 { failingUploads -= 1; throw Cut() }
        parts["\(itemId)/\(index)"] = bytes
    }

    func commitItem(itemId: String, session: String) async throws {
        committed.insert(itemId)
        await duringCommit?()
        if losesCommitAnswer { losesCommitAnswer = false; throw Cut() }
    }

    func downloadPart(itemId: String, index: Int, session: String) throws -> Data {
        downloads.append(index)
        guard let part = parts["\(itemId)/\(index)"] else { throw Cut() }
        return part
    }

    func deleteItem(itemId: String, session: String) async throws {
        await duringDelete?()
        if refusesDeletes { throw Cut() }
        guard rows.contains(where: { $0.id == itemId }) else { throw KernelServiceError.itemNotFound }
        rows.removeAll { $0.id == itemId }
    }
}

/// #26055 — le dossier « Messages » du coffre : garder, lister, lire, supprimer, et ce que la clé en mémoire devient.
@MainActor
final class KernelKeptVaultTests: XCTestCase {

    // MARK: - Garder

    func test_keep_holdsTheMessage_andForgetsTheMasterKeyBeforeSending() async throws {
        let (model, gateway) = try await openedModel()

        let outcome = await model.keep(try Self.parcel())

        XCTAssertEqual(outcome, .kept(id: "k0"))
        XCTAssertNil(model.masterKeyIfOpen, "une garde sans écran ne tient que la clé de son dossier")
        let committed = await gateway.committed
        XCTAssertEqual(committed, ["k0"])
    }

    func test_keep_whenTheMessageDisappearedMeanwhile_keepsNothing() async throws {
        let (model, gateway) = try await openedModel()

        let outcome = await model.keep(try Self.parcel(recheck: { .gone }))

        XCTAssertEqual(outcome, .refused(.gone))
        let rows = await gateway.rows
        XCTAssertTrue(rows.isEmpty)
    }

    func test_keep_cut_thenRetriedWithTheSameParcel_keepsItOnce() async throws {
        let parcel = try Self.parcel()
        let gateway = FakeKeptGateway()
        await gateway.loseCommitAnswer()
        let exported = Self.exportKey, master = KernelCrypto.randomKey()

        let first = try await openedModel(gateway: gateway, exportKey: exported, masterKey: master).0
        let cut = await first.keep(parcel)
        XCTAssertNil(cut)
        XCTAssertNotNil(first.lastError)

        let second = try await openedModel(gateway: gateway, exportKey: exported, masterKey: master).0
        let outcome = await second.keep(parcel)
        XCTAssertEqual(outcome, .kept(id: "k0"))
        let rows = await gateway.rows
        XCTAssertEqual(rows.count, 1)
    }

    /// Sans Kernel, l'entrée ouvre la création ; le code posé, la garde du message reprend et aboutit.
    func test_keep_afterCreatingTheKernelFromTheSheet_reachesTheFolder() async throws {
        let gateway = FakeKeptGateway()
        let exported = Self.exportKey
        let service = MockKernelService(status: try Self.status(ready: false),
                                        grant: try KernelVaultModelTests.grant(exportKey: exported, masterKey: KernelCrypto.randomKey()))
        let account: @MainActor () -> String? = { Self.account }
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exported.base64URLEncodedKernel()),
                                     thumbnails: KernelThumbnailCache(), backgroundTasks: RecordingBackgroundTasks(),
                                     keptService: gateway, keptAvailability: Self.availability(), account: account)
        func stage() -> KernelKeepStage {
            .resolve(isOpen: model.isOpen, settingUp: model.setupInProgress, pending: [], readable: model.isReadable)
        }
        XCTAssertEqual(stage(), .vault)
        model.beginSetup()
        model.setupFlow.continueFromKind()
        model.setupFlow.draft = "soleil42mer"
        XCTAssertTrue(model.setupFlow.submitCode(personalWords: []))
        while model.setupFlow.step != .creating {
            switch model.setupFlow.step {
            case .confirmCode: model.setupFlow.confirm("soleil42mer")
            case .consent: model.setupFlow.acceptedNoRecovery = true; model.setupFlow.acceptConsent()
            case .categories: model.setupFlow.skipCategories()
            default: return XCTFail("étape inattendue : \(model.setupFlow.step)")
            }
        }

        model.startSetupCreation()
        await model.setupCreation?.value
        XCTAssertEqual(stage(), .vault, "l'écran « prêt » reste jusqu'au toucher")
        model.finishSetup()
        XCTAssertEqual(stage(), .keep)

        let announcer = Announcer()
        let keeper = Self.keeper(announcer)
        await keeper.keep(try Self.parcel(), with: model).value

        XCTAssertEqual(announcer.toasts.map(\.message), [KernelKeptCopy.kept])
        let committed = await gateway.committed
        XCTAssertEqual(committed, ["k0"])
    }

    func test_backgroundKeep_announcesARefusal_withoutOfferingToRetry() async throws {
        let (model, _) = try await openedModel()
        let announcer = Announcer()
        let keeper = Self.keeper(announcer)

        await keeper.keep(try Self.parcel(recheck: { .gone }), with: model).value

        XCTAssertEqual(announcer.refusals, [KernelKeptCopy.refusal(.gone)])
        XCTAssertTrue(announcer.toasts.isEmpty)
        XCTAssertTrue(announcer.stops.isEmpty)
        XCTAssertFalse(model.isOpen, "la garde referme le coffre")
    }

    func test_backgroundKeep_afterACut_retriesTheSameDraft() async throws {
        let (model, gateway) = try await openedModel()
        await gateway.failUploads(20)
        let announcer = Announcer()
        var retried: [KernelKeptParcel] = []
        let keeper = Self.keeper(announcer, retryMessage: { retried.append($0) })
        let parcel = try Self.parcel()

        await keeper.keep(parcel, with: model).value
        announcer.stops.first?()

        XCTAssertEqual(retried.map(\.draft.clientItemId), [parcel.draft.clientItemId])
        XCTAssertTrue(announcer.toasts.isEmpty)
    }

    func test_backgroundKeep_success_saysTheMessageIsKept() async throws {
        let (model, _) = try await openedModel()
        let announcer = Announcer()

        let keeper = Self.keeper(announcer)
        await keeper.keep(try Self.parcel(), with: model).value

        XCTAssertEqual(announcer.toasts.map(\.message), [KernelKeptCopy.kept])
    }

    // MARK: - À un compte, et jusqu'à la sortie

    func test_keep_aDraftOfAnotherAccount_isRefusedAndLeavesNothing() async throws {
        let (model, gateway) = try await openedModel()

        let outcome = await model.keep(try Self.parcel(account: "compte-b"))

        XCTAssertEqual(outcome, .refused(.gone))
        let rows = await gateway.rows
        XCTAssertTrue(rows.isEmpty)
    }

    func test_keep_whenTheAccountChangedSinceTheKernelOpened_keepsNothing() async throws {
        let current = Account()
        let (model, gateway) = try await openedModel(account: { current.id })
        current.id = "compte-b"

        let outcome = await model.keep(try Self.parcel(account: "compte-b"))

        XCTAssertNotEqual(outcome, .kept(id: "k0"))
        let committed = await gateway.committed
        XCTAssertTrue(committed.isEmpty)
    }

    /// Après une coupure, « Réessayer » attend. Chaque sortie doit l'éteindre ET vider le brouillon.
    func test_cutDraft_isForgotten_whenTheKernelOrTheAccountCloses() async throws {
        let locked = NotificationCenter(), away = NotificationCenter(), remote = NotificationCenter()
        let accounts = PassthroughSubject<String?, Never>()
        let exits: [(name: String, center: NotificationCenter, leave: @MainActor (KernelBackgroundKeep) async -> Void)] = [
            ("verrouillage", locked, { _ in locked.post(name: .kernelLockedHere, object: nil) }),
            ("arrière-plan", away, { _ in away.post(name: UIApplication.didEnterBackgroundNotification, object: nil) }),
            ("autre appareil", remote, { _ in remote.post(name: .kernelStateChanged, object: nil) }),
            ("autre compte", NotificationCenter(), { _ in accounts.send("compte-b") }),
            ("déconnexion", NotificationCenter(), { keeper in await keeper.endBeforeSignOut() })
        ]
        for exit in exits {
            let (model, gateway) = try await openedModel()
            await gateway.failUploads(20)
            let announcer = Announcer()
            var retried = 0
            let keeper = Self.keeper(announcer, retryMessage: { _ in retried += 1 }, center: exit.center, accounts: accounts.eraseToAnyPublisher())
            let parcel = try Self.parcel()
            await keeper.keep(parcel, with: model).value
            XCTAssertEqual(announcer.stops.count, 1, exit.name)

            await exit.leave(keeper)
            announcer.stops.first?()

            XCTAssertEqual(retried, 0, exit.name)
            XCTAssertEqual(announcer.withdrawals, 1, exit.name)
            let after = await (try openedModel()).0.keep(parcel)
            XCTAssertEqual(after, .abandoned, exit.name)
        }
    }

    func test_keep_whenTheKernelIsLeftMeanwhile_forgetsTheDraft() async throws {
        let (model, gateway) = try await openedModel()
        let parcel = try Self.parcel(recheck: { [weak model] in model?.leave(); return nil })

        let outcome = await model.keep(parcel)

        XCTAssertEqual(outcome, .abandoned)
        let committed = await gateway.committed
        XCTAssertTrue(committed.isEmpty)
    }

    /// Quitté pendant la validation, sans réponse ni retrait possible : on ne sait pas, et on le dit (#26055).
    func test_backgroundKeep_leftDuringAnUnansweredCommit_neverSaysNothingIsKept() async throws {
        let (model, gateway) = try await openedModel()
        await gateway.loseCommitAnswer()
        await gateway.failDeletes()
        await gateway.whileCommitting { [weak model] in await MainActor.run { _ = model?.leave() } }
        let announcer = Announcer()
        let keeper = Self.keeper(announcer)

        await keeper.keep(try Self.parcel(), with: model).value

        XCTAssertEqual(announcer.refusals, [KernelKeptCopy.unconfirmed])
        XCTAssertTrue(announcer.stops.isEmpty)
        XCTAssertTrue(announcer.toasts.isEmpty)
    }

    /// Le doute survit à l'essai suivant : quitté avant même que le dossier ne s'ouvre, il ne devient pas « non gardé ».
    func test_keep_leftBeforeTheFolderReopens_afterAnUnansweredCommit_staysUnconfirmed() async throws {
        let master = KernelCrypto.randomKey()
        let (first, gateway) = try await openedModel(masterKey: master)
        await gateway.loseCommitAnswer()
        let parcel = try Self.parcel()
        let cut = await first.keep(parcel)
        XCTAssertNil(cut)
        let (second, _) = try await openedModel(gateway: gateway, ready: false, masterKey: master)
        await gateway.whileEnsuring { [weak second] in await MainActor.run { _ = second?.leave() } }

        let outcome = await second.keep(parcel)

        XCTAssertEqual(outcome, .unconfirmed)
    }

    func test_backgroundKeep_leftMeanwhile_saysNothingIsKept_withoutRetry() async throws {
        let (model, _) = try await openedModel()
        let announcer = Announcer()

        let keeper = Self.keeper(announcer)
        await keeper.keep(try Self.parcel(recheck: { [weak model] in model?.leave(); return nil }), with: model).value

        XCTAssertEqual(announcer.refusals, [KernelKeptCopy.notKept])
        XCTAssertTrue(announcer.stops.isEmpty)
    }

    /// La feuille d'un second essai se ferme : le dépôt coupé se retire de la passerelle, sous la clé du même coffre.
    func test_leaveAbandoning_withdrawsTheCutDeposit_andForgetsTheDraft() async throws {
        let gateway = FakeKeptGateway()
        let exported = Self.exportKey, master = KernelCrypto.randomKey()
        let parcel = try Self.parcel()
        await gateway.failUploads(20)
        let cut = await (try openedModel(gateway: gateway, exportKey: exported, masterKey: master)).0.keep(parcel)
        XCTAssertNil(cut)
        let left = await gateway.rows
        XCTAssertEqual(left.count, 1)
        let second = try await openedModel(gateway: gateway, exportKey: exported, masterKey: master).0
        await second.openShelf()

        await second.leave(abandoning: parcel).value

        let rows = await gateway.rows
        XCTAssertTrue(rows.isEmpty)
        XCTAssertNil(second.keptKeyIfOpen)
        let after = await (try openedModel()).0.keep(parcel)
        XCTAssertEqual(after, .abandoned)
    }

    func test_sheet_closedWithoutKeeping_abandonsTheDraft() async throws {
        let parcel = try Self.parcel()
        try await present(parcel) { controller, _ in controller.dismiss(animated: false) }

        let after = await (try openedModel()).0.keep(parcel)
        XCTAssertEqual(after, .abandoned)
    }

    /// #26073 — la feuille ouverte pour un compte se ferme quand il change, et le message s'oublie.
    func test_sheet_closesWhenTheAccountChanges() async throws {
        let parcel = try Self.parcel()
        var closed = 0
        try await present(parcel, onClose: { closed += 1 }) { _, accounts in
            accounts.send("compte-a")
            XCTAssertEqual(closed, 0, "le même compte ne ferme rien")
            accounts.send("compte-b")
        }

        XCTAssertGreaterThan(closed, 0)
        let after = await (try openedModel()).0.keep(parcel)
        XCTAssertEqual(after, .abandoned)
    }

    func test_sheet_inTheBackground_forgetsAnOpenKernelOrASecondTry_only() {
        func closes(_ holdsMessage: Bool, _ wasOpen: Bool, _ isRetry: Bool) -> Bool {
            KernelKeepStage.closesInBackground(holdsMessage: holdsMessage, wasOpen: wasOpen, isRetry: isRetry)
        }
        XCTAssertFalse(closes(true, false, false), "au pavé, le Kernel n'a jamais été ouvert")
        XCTAssertTrue(closes(true, true, false))
        XCTAssertTrue(closes(true, false, true))
        XCTAssertFalse(closes(false, true, false), "une première feuille de médias reste")
        XCTAssertTrue(closes(false, false, true))
    }

    private func present(_ parcel: KernelKeptParcel, onClose: @escaping () -> Void = {},
                         act: @MainActor (UIViewController, PassthroughSubject<String?, Never>) async -> Void) async throws {
        let accounts = PassthroughSubject<String?, Never>()
        let service = MockKernelService(status: try Self.status())
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: ""), thumbnails: KernelThumbnailCache(),
                                     backgroundTasks: RecordingBackgroundTasks(), keptService: FakeKeptGateway(),
                                     keptAvailability: Self.availability(), account: { Self.account })
        let sheet = UIHostingController(rootView: KernelKeepSheet(batch: KernelKeepBatch(items: [], message: parcel, owner: Self.account), model: model,
                                                                  accounts: accounts.eraseToAnyPublisher(), onClose: onClose))
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIViewController()
        window.makeKeyAndVisible()
        window.rootViewController?.present(sheet, animated: false)
        try await Task.sleep(for: .milliseconds(500))
        await act(sheet, accounts)
        try await Task.sleep(for: .milliseconds(500))
        window.rootViewController?.dismiss(animated: false)
        window.isHidden = true
    }

    // MARK: - Les fichiers du brouillon

    func test_file_isAPrivateCopy_theOriginalMayShrinkOrVanish() throws {
        let (original, home) = try Self.scratch(Data((0..<200).map { UInt8($0) }))
        let file = try KernelKeptFile(copying: original, in: home)

        try Data([9]).write(to: original)
        XCTAssertEqual(try file.read(offset: 100, length: 100), Data((100..<200).map { UInt8($0) }))
        try FileManager.default.removeItem(at: original)

        XCTAssertEqual(file.size, 200)
        XCTAssertEqual(try file.read(offset: 0, length: 3), Data([0, 1, 2]))
        XCTAssertThrowsError(try file.read(offset: 199, length: 2))
    }

    func test_file_leavesNothingReadableInItsFolder() throws {
        let (original, home) = try Self.scratch(Data([1, 2, 3]))
        let file = try KernelKeptFile(copying: original, in: home)
        let left = try XCTUnwrap(FileManager.default.enumerator(at: home, includingPropertiesForKeys: [.isRegularFileKey]))
            .compactMap { $0 as? URL }.filter { (try? $0.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true }

        XCTAssertEqual(left, [])
        XCTAssertEqual(file.size, 3)
    }

    func test_file_emptyOrMissing_isRefused() throws {
        let (empty, home) = try Self.scratch(Data())
        XCTAssertThrowsError(try KernelKeptFile(copying: empty, in: home))
        XCTAssertThrowsError(try KernelKeptFile(copying: home.appendingPathComponent("absent"), in: home))
    }

    func test_file_sweep_removesWhatACrashLeft() throws {
        let (_, home) = try Self.scratch(Data())
        let left = home.appendingPathComponent("ancien-lancement", isDirectory: true)
        try FileManager.default.createDirectory(at: left, withIntermediateDirectories: true)
        try Data([1]).write(to: left.appendingPathComponent("clair"))

        KernelKeptFile.sweep(in: home)

        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: home.path), [])
    }

    /// Lire un message gardé n'écrit rien en clair, et ses images ne passent par aucun cache partagé.
    func test_keptScreens_neitherWriteToDiskNorShareAnImageCache() throws {
        let kernel = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().appendingPathComponent("Meeshy/Features/Kernel")
        for name in ["KernelKeptPieceView", "KernelKeptVoice", "KernelKeptReaderView", "KernelKeptList", "KernelVaultModel+Kept"] {
            let source = try String(contentsOf: kernel.appendingPathComponent("\(name).swift"), encoding: .utf8)
            for forbidden in [".write(to", "temporaryDirectory", "CachedAsyncImage", "CacheCoordinator", "KernelThumbnailCache", "AsyncImage"] {
                XCTAssertFalse(source.contains(forbidden), "\(name) : \(forbidden)")
            }
        }
        for name in ["KernelKeptPieceView", "KernelKeptReaderView", "KernelKeepSheet", "KernelRootView"] {
            let source = try String(contentsOf: kernel.appendingPathComponent("\(name).swift"), encoding: .utf8)
            XCTAssertTrue(source.contains("KernelPrivacyShield()"), "\(name) : voile du sélecteur d'apps")
        }
    }

    private static func scratch(_ data: Data) throws -> (file: URL, home: URL) {
        let base = FileManager.default.temporaryDirectory.appendingPathComponent("kept-tests-\(UUID().uuidString)", isDirectory: true)
        let home = base.appendingPathComponent("home", isDirectory: true)
        try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
        let file = base.appendingPathComponent("original")
        try data.write(to: file)
        return (file, home)
    }

    // MARK: - Ranger par conversation (#26081)

    func test_arrange_groupsByConversation_mostRecentFirst_theRestLast() {
        func entry(_ id: String, _ conversation: String?, title: String? = nil) -> KernelKeptEntry {
            KernelKeptEntry(id: id, createdAt: Date(), summary: conversation.map {
                .message(author: "Awa", sentAt: "", messageType: "text", excerpt: id, pieceCount: 0, conversationId: $0, conversationTitle: title)
            } ?? .newer, clientItemId: "c-\(id)")
        }
        let link = KernelKeptEntry(id: "7", createdAt: Date(), summary: .link(KernelKeptLink(.community(id: "x"), keptAt: "")), clientItemId: "c-7")

        let groups = KernelKeptGroup.arrange([entry("1", nil), entry("2", "b"), entry("3", "a", title: "Randonnée"), entry("4", "b", title: "Famille"),
                                              entry("5", "b", title: "Ancien nom"), link])

        XCTAssertEqual(groups.map(\.id), [.conversation("b"), .conversation("a"), .other])
        XCTAssertEqual(groups.map { $0.entries.map(\.id) }, [["2", "4", "5"], ["3"], ["1", "7"]])
        XCTAssertEqual(groups.map(\.title), ["Famille", "Randonnée", nil], "le nom le plus récent connu")
        XCTAssertTrue(KernelKeptGroup.arrange([]).isEmpty)
    }

    // MARK: - Lister

    /// « Pas de clé » n'est pas « vide » : un autre appareil a gardé un message depuis l'ouverture.
    func test_openShelf_withoutAKey_asksTheGatewayBeforeSayingEmpty() async throws {
        let (model, gateway) = try await openedModel(ready: false)
        XCTAssertNil(model.keptKeyIfOpen)
        try await fill(gateway, model: model, count: 1)

        await model.openShelf()

        XCTAssertEqual(model.keptShelf.entries?.map(\.id), ["k0"])
    }

    func test_openShelf_whenTheGatewayCannotSay_failsInsteadOfSayingEmpty() async throws {
        let (model, gateway) = try await openedModel(ready: false)
        await gateway.failStatus()

        await model.openShelf()

        XCTAssertNil(model.keptShelf.entries)
        XCTAssertTrue(model.keptShelf.hasFailed)
    }

    func test_shelf_whenTheCursorRepeats_keepsTheLinesAndSaysItFailed() async throws {
        let (model, gateway) = try await openedModel(gateway: FakeKeptGateway(pageSize: 2))
        try await fill(gateway, model: model, count: 3)
        await model.openShelf()
        await gateway.repeatCursor()

        await model.readShelf(fromStart: false)

        XCTAssertEqual(model.keptShelf.entries?.count, 2)
        XCTAssertTrue(model.keptShelf.hasFailed)
    }

    func test_openShelf_whenTheFolderWasNeverPrepared_isEmptyAndSetsNoKey() async throws {
        let (model, gateway) = try await openedModel(ready: false)

        await model.openShelf()

        XCTAssertEqual(model.keptShelf.entries, [])
        let key = await gateway.folderKey
        XCTAssertNil(key, "regarder un dossier vide ne le crée pas")
    }

    func test_shelf_followsThePages_withoutDoublingALine() async throws {
        let (model, gateway) = try await openedModel(gateway: FakeKeptGateway(pageSize: 2))
        try await fill(gateway, model: model, count: 3)

        await model.openShelf()
        XCTAssertEqual(model.keptShelf.entries?.map(\.id), ["k2", "k1"])
        await model.readShelf(fromStart: false)

        XCTAssertEqual(model.keptShelf.entries?.map(\.id), ["k2", "k1", "k0"])
        XCTAssertNil(model.keptShelf.cursor)
    }

    /// Les puces partagent une lecture. Celle qui l'a demandée disparaît, page en vol, et la suivante n'en demande pas une
    /// seconde : la page arrive quand même, la première comme les suivantes.
    func test_shelf_theChipThatAskedDisappears_thePageStillArrives() async throws {
        let (model, gateway) = try await openedModel(gateway: FakeKeptGateway(pageSize: 2))
        try await fill(gateway, model: model, count: 3)

        for lines in [["k2", "k1"], ["k2", "k1", "k0"]] {
            let (asked, ask) = AsyncStream.makeStream(of: Void.self), (gone, go) = AsyncStream.makeStream(of: Void.self)
            await gateway.whileListing {
                ask.finish()
                for await _ in gone {}
            }
            let isFirst = model.keptShelf.entries == nil
            let chip = Task { await isFirst ? model.openShelf() : model.readShelf(fromStart: false) }
            for await _ in asked {}
            chip.cancel()
            await model.openShelf()
            await model.readShelf(fromStart: false)
            go.finish()
            await chip.value

            XCTAssertEqual(model.keptShelf.entries?.map(\.id), lines)
            XCTAssertFalse(model.keptShelf.isReading)
            XCTAssertFalse(model.keptShelf.hasFailed)
        }
    }

    func test_shelf_append_dropsWhatIsAlreadyThere() {
        let entry = KernelKeptEntry(id: "k1", createdAt: Date(), summary: .unreadable, clientItemId: "c1")
        var shelf = KernelKeptShelf(entries: [entry])

        shelf.append(KernelKeptPage(entries: [entry], nextCursor: nil))

        XCTAssertEqual(shelf.entries?.count, 1)
    }

    func test_openKept_readsThePieceBackFromTheKernelAlone() async throws {
        let (model, gateway) = try await openedModel()
        try await fill(gateway, model: model, count: 1, file: Data([1, 2, 3]))
        await model.openShelf()
        let entry = try XCTUnwrap(model.keptShelf.entries?.first)

        guard case .opened(let contents) = try await model.openKept(entry) else { return XCTFail("le message s'ouvre") }
        let bytes = try await model.bytes(of: contents.message.pieces[0], in: contents)

        XCTAssertEqual(contents.message.text?.content, "Bonjour")
        XCTAssertEqual(bytes, Data([1, 2, 3]))
    }

    func test_deleteKept_removesTheLineAndTheDeposit() async throws {
        let (model, gateway) = try await openedModel()
        try await fill(gateway, model: model, count: 2)
        await model.openShelf()

        await model.deleteKept(try XCTUnwrap(model.keptShelf.entries?.first))

        XCTAssertEqual(model.keptShelf.entries?.map(\.id), ["k0"])
        let rows = await gateway.rows
        XCTAssertEqual(rows.map(\.id), ["k0"])
    }

    func test_deleteKept_whenTheGatewayFails_putsTheLineBackInPlace() async throws {
        let (model, gateway) = try await openedModel()
        try await fill(gateway, model: model, count: 3)
        await model.openShelf()
        let middle = try XCTUnwrap(model.keptShelf.entries?[1])
        await gateway.failDeletes()

        await model.deleteKept(middle)

        XCTAssertEqual(model.keptShelf.entries?.map(\.id), ["k2", "k1", "k0"])
        XCTAssertNotNil(model.lastError)
    }

    func test_leave_forgetsTheKeyAndWhatWasRead() async throws {
        let (model, gateway) = try await openedModel()
        try await fill(gateway, model: model, count: 1)
        await model.openShelf()

        model.leave()

        XCTAssertNil(model.keptKeyIfOpen)
        XCTAssertNil(model.keptShelf.entries)
    }

    // MARK: - Ce que le serveur sait faire

    func test_servesMessages_onlyWhenTheFolderIsServed() async throws {
        let served = try await openedModel().0
        let old = KernelVaultModel(service: MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3)),
                                   opaque: nil, keptAvailability: Self.availability())
        await old.refresh()

        XCTAssertTrue(served.servesMessages)
        XCTAssertFalse(old.servesMessages)
    }

    func test_availability_isUnknownThenLearned_perServer() throws {
        let availability = Self.availability()
        XCTAssertEqual(availability.verdict(origin: "a"), .unknown)

        availability.learn(try Self.status(), origin: "a")

        XCTAssertEqual(availability.verdict(origin: "a"), .served)
        XCTAssertEqual(availability.verdict(origin: "b"), .unknown)
    }

    func test_availability_withoutAKernel_theServerAlreadySaysIt() throws {
        for state in ["NONE", "DESTROYED"] {
            let availability = Self.availability()

            availability.learn(try Self.bareStatus(state, keeps: true), origin: "a")

            XCTAssertEqual(availability.verdict(origin: "a"), .served, state)
        }
    }

    func test_availability_anOlderServerIsSilent_soTheEntryIsAbsent() throws {
        let availability = Self.availability()

        availability.learn(try Self.bareStatus("NONE", keeps: false), origin: "a")

        XCTAssertEqual(availability.verdict(origin: "a"), .absent)
    }

    /// Les tests jouent dans l'app installée : ce qu'ils apprennent d'un double ne doit pas rester dans ses réglages.
    func test_availability_underTests_neverWritesTheAppsOwnMemory() {
        XCTAssertFalse(KernelKeptAvailability.sharedDefaults(environment: ["XCTestConfigurationFilePath": "/x"]) === UserDefaults.standard)
        XCTAssertTrue(KernelKeptAvailability.sharedDefaults(environment: ["HOME": "/x"]) === UserDefaults.standard)
    }

    func test_availability_anAbsenceExpires() throws {
        let clock = Clock()
        let availability = Self.availability(now: { clock.now })
        availability.learn(try KernelVaultModelTests.status(failures: 0, before: 3), origin: "a")
        XCTAssertEqual(availability.verdict(origin: "a"), .absent)

        clock.now = clock.now.addingTimeInterval(KernelKeptAvailability.absenceLifetime + 1)

        XCTAssertEqual(availability.verdict(origin: "a"), .unknown)
    }

    func test_availability_asksOnce_andNeverForAGuest() async throws {
        let availability = Self.availability()
        let none = try Self.bareStatus("NONE", keeps: false)
        var asked = 0
        let ask: @MainActor (Bool) async -> Void = { registered in
            await availability.learnIfUnknown(isRegistered: registered, kernel: .served, origin: "a", readStatus: { asked += 1; return none })
        }

        await ask(false)
        XCTAssertEqual(asked, 0)
        await ask(true)
        await ask(true)
        XCTAssertEqual(asked, 1, "chaque conversation ouverte ne redemande pas l'état")
    }

    /// La lecture manquée hors ligne se refait au retour du réseau ou de l'app ; un lancement ne pose qu'une question.
    func test_learner_asksWhenAnAccountArrives_theNetworkReturns_orTheAppComesBack() async {
        let accounts = PassthroughSubject<String?, Never>(), network = FakeNetworkMonitor(), center = NotificationCenter()
        var asked = 0
        let watch = KernelKeptLearner.occasions(accounts: accounts.eraseToAnyPublisher(), network: network, center: center,
                                                settle: .milliseconds(20)).sink { asked += 1 }
        defer { watch.cancel() }
        func settled() async { try? await Task.sleep(for: .milliseconds(120)) }

        await settled()
        asked = 0
        accounts.send(nil)
        await settled()
        XCTAssertEqual(asked, 0, "personne n'est connecté")
        accounts.send("u1")
        center.post(name: UIApplication.didBecomeActiveNotification, object: nil)
        await settled()
        XCTAssertEqual(asked, 1)
        network.offlineTransitions.send(true)
        await settled()
        XCTAssertEqual(asked, 1)
        DispatchQueue.global(qos: .utility).async { network.offlineTransitions.send(false) }
        await settled()
        XCTAssertEqual(asked, 2)
    }

    /// Personne n'a ouvert Réglages › Sécurité ni la page My Kernel : la première conversation ouverte l'apprend quand même.
    func test_availability_kernelNotYetKnown_isAskedToo_neverWhereItIsAbsent() async throws {
        let status = try Self.bareStatus("NONE", keeps: true)
        let cases: [(kernel: GatewayCapabilityVerdict, asks: Int, learned: GatewayCapabilityVerdict)] = [
            (.unknown, 1, .served), (.served, 1, .served), (.absent, 0, .unknown)
        ]
        for wanted in cases {
            let availability = Self.availability()
            var asked = 0

            await availability.learnIfUnknown(isRegistered: true, kernel: wanted.kernel, origin: "a", readStatus: { asked += 1; return status })

            XCTAssertEqual(asked, wanted.asks, "\(wanted.kernel)")
            XCTAssertEqual(availability.verdict(origin: "a"), wanted.learned, "\(wanted.kernel)")
        }
    }

    /// L'absence du Kernel a expiré alors qu'on sait déjà qu'il garde les messages : sans relire, l'entrée resterait cachée.
    func test_availability_kernelForgotten_isAskedAgain() async throws {
        let availability = Self.availability()
        let status = try Self.bareStatus("NONE", keeps: true)
        availability.learn(status, origin: "a")
        var asked = 0

        await availability.learnIfUnknown(isRegistered: true, kernel: .unknown, origin: "a", readStatus: { asked += 1; return status })

        XCTAssertEqual(asked, 1)
    }

    func test_shelf_isEmpty_onlyOnceEverythingWasRead() {
        XCTAssertTrue(KernelKeptShelf(entries: []).isKnownEmpty)
        XCTAssertFalse(KernelKeptShelf().isKnownEmpty, "rien n'a été lu")
        XCTAssertFalse(KernelKeptShelf(entries: [], cursor: "60").isKnownEmpty, "une page suit")
        XCTAssertFalse(KernelKeptShelf(entries: [], hasFailed: true).isKnownEmpty, "la lecture a échoué")
    }

    /// #26081 : les publications d'un côté, tout le reste de l'autre ; une puce sans ligne ne se dit vide qu'une fois tout lu.
    func test_shelf_splitsThePublicationsFromTheRest() {
        func link(_ id: String, _ target: KernelKeptLink.Target) -> KernelKeptEntry {
            KernelKeptEntry(id: id, createdAt: Date(), summary: .link(KernelKeptLink(target, keptAt: "")), clientItemId: "c-\(id)")
        }
        let shelf = KernelKeptShelf(entries: [link("1", .post(id: "p", type: "REEL")), link("2", .community(id: "x")),
                                              KernelKeptEntry(id: "3", createdAt: Date(), summary: .newer, clientItemId: "c-3")])
        XCTAssertEqual(shelf.entries(of: .publications)?.map(\.id), ["1"])
        XCTAssertEqual(shelf.entries(of: .communities)?.map(\.id), ["2"])
        XCTAssertEqual(shelf.entries(of: .conversations)?.map(\.id), ["3"])

        let started = KernelKeptShelf(entries: [link("2", .community(id: "x"))], cursor: "60")
        XCTAssertFalse(started.isKnownEmpty(.publications), "une page suit")
        XCTAssertTrue(KernelKeptShelf(entries: started.entries, cursor: nil).isKnownEmpty(.publications))
    }

    func test_rowDay_saysTheYear_onlyWhenItIsNotOurs() {
        let now = Date(timeIntervalSince1970: 1_766_400_000)
        let sameYear = KernelKeptRowView.shortDay(now, now: now)
        let older = KernelKeptRowView.shortDay(now.addingTimeInterval(-400 * 86_400), now: now)

        let digits: (String) -> Int = { text in text.filter { $0.isNumber }.count }

        XCTAssertLessThanOrEqual(digits(sameYear), 2)
        XCTAssertGreaterThanOrEqual(digits(older), 5)
    }

    func test_homeChips_showMessagesOnlyWhenServed() {
        XCTAssertFalse(KernelHomeChip.scrolling(servesMessages: false).contains(.messages))
        XCTAssertEqual(KernelHomeChip.scrolling(servesMessages: true), [.recents, .messages, .publications, .communities, .images, .videos, .documents, .music],
                       "au bout de la rangée, la puce n'était pas à l'écran à l'ouverture")
        XCTAssertNil(KernelHomeChip.messages.folder)
    }

    /// #26081 : ouvert depuis le (+) d'une conversation, le Kernel montre aussi les messages gardés. Ils s'y lisent, sans
    /// rien supprimer : dans le panneau on choisit, on ne range pas.
    func test_addPanel_readsTheKeptMessages_withoutOfferingToDeleteThem() async throws {
        let (screen, line) = try await keptFolderOnScreen(mode: .pick { _ in })
        defer { screen.dismount() }

        XCTAssertNotNil(screen.frame(labeled: line), "le message gardé se lit dans le panneau")
        XCTAssertFalse(screen.perform(action: KernelItemCopy.takeOut, on: line))
    }

    /// La lecture elle-même n'offre la corbeille que là où l'on range son Kernel.
    func test_reader_showsTheBin_onlyWhereTheKernelIsManaged() async throws {
        let (model, gateway) = try await openedModel()
        try await fill(gateway, model: model, count: 1, content: "Bonjour toi")
        await model.openShelf()
        let entry = try XCTUnwrap(model.keptShelf.entries?.first)
        let close = String(localized: "kernel.close", defaultValue: "Fermer")

        for deletes in [true, false] {
            let screen = RenderedScreen(KernelKeptReaderView(model: model, entry: entry, deletes: deletes), size: CGSize(width: 402, height: 874))
            // La barre d'outils se pose après le texte : « Fermer » dit qu'elle est là.
            await waitUntil { screen.says("Bonjour toi") && screen.says(close) && screen.says(KernelItemCopy.takeOut) == deletes }
            XCTAssertTrue(screen.says("Bonjour toi") && screen.says(close))
            XCTAssertEqual(screen.says(KernelItemCopy.takeOut), deletes)
            screen.dismount()
        }
    }

    func test_kernelOpenedFromSettings_stillDeletesAKeptMessage() async throws {
        let (screen, line) = try await keptFolderOnScreen(mode: .browse)
        defer { screen.dismount() }

        XCTAssertTrue(screen.perform(action: KernelItemCopy.takeOut, on: line))
    }

    /// Le Kernel ouvert, sa puce « Conversations » touchée, et la ligne du message gardé.
    private func keptFolderOnScreen(mode: KernelRootView.Mode) async throws -> (RenderedScreen, String) {
        let (model, gateway) = try await openedModel()
        try await fill(gateway, model: model, count: 1, content: "Bonjour toi")
        let mount = { RenderedScreen(KernelRootView(model: model, mode: mode, onLeave: {}), size: CGSize(width: 402, height: 874)) }
        var screen = mount()
        // Le premier écran d'un processus tait sa rangée défilante (#25765) : un second montage tranche.
        if screen.frame(labeled: KernelKeptCopy.folder) == nil {
            screen.dismount()
            screen = mount()
        }
        XCTAssertTrue(screen.activate(labeled: KernelKeptCopy.folder), "la puce « Conversations » est dans la rangée")
        await waitUntil { model.keptShelf.entries?.isEmpty == false && screen.says("Bonjour toi") }
        let entry = try XCTUnwrap(model.keptShelf.entries?.first)
        return (screen, ["Awa", "Bonjour toi", KernelKeptRowView.shortDay(entry.createdAt)].joined(separator: ", "))
    }

    private func waitUntil(_ condition: () -> Bool) async {
        for _ in 0..<100 where !condition() { try? await Task.sleep(nanoseconds: 50_000_000) }
    }

    // MARK: - Fabrique

    @MainActor
    private final class Announcer: KernelKeepAnnouncing {
        nonisolated deinit {}
        var toasts: [FeedbackToast] = []
        var stops: [() -> Void] = []
        var refusals: [String] = []
        func adding() {}
        func kept(_ toast: FeedbackToast) { toasts.append(toast) }
        func stopped(_ message: String, retry: @escaping () -> Void) { stops.append(retry) }
        func refused(_ message: String) { refusals.append(message) }
        var withdrawals = 0
        func retryWithdrawn() { withdrawals += 1 }
    }

    @MainActor
    private final class Account {
        nonisolated deinit {}
        var id = KernelKeptVaultTests.account
    }

    private final class Clock: @unchecked Sendable {
        var now = Date(timeIntervalSince1970: 1_766_400_000)
    }

    private static let exportKey = Data((0..<64).map { UInt8($0) })

    private static func keeper(_ announcer: Announcer, retryMessage: @escaping @MainActor (KernelKeptParcel) -> Void = { _ in },
                               center: NotificationCenter = NotificationCenter(),
                               accounts: AnyPublisher<String?, Never>? = nil) -> KernelBackgroundKeep {
        KernelBackgroundKeep(announcer: announcer, retry: { _ in }, center: center, owner: { "compte-a" },
                             accounts: accounts, sessionEnding: nil, retryMessage: retryMessage)
    }

    static func availability(now: @escaping @Sendable () -> Date = { Date() }) -> KernelKeptAvailability {
        KernelKeptAvailability(defaults: UserDefaults(suiteName: "kernel-kept-\(UUID().uuidString)") ?? .standard, now: now)
    }

    static func status(ready: Bool = true, count: Int = 0) throws -> KernelStatus {
        let json = """
        {"state":"ACTIVE","ready":true,"consecutiveFailures":0,"attemptsBeforeNextConsequence":3,"nextConsequence":"pause","nextPauseMs":3600000,
         "nextFailureDestroys":false,"supportedFolders":["\(KernelKept.folder)"],"folders":[{"folder":"\(KernelKept.folder)","ready":\(ready),"itemCount":\(count)}],
         "categories":[{"category":"IMAGE","mode":"INHERITED","itemCount":2},{"category":"VIDEO","mode":"OWN_CODE","itemCount":0},
                       {"category":"DOCUMENT","mode":"INHERITED","itemCount":0},{"category":"AUDIO","mode":"INHERITED","itemCount":0}]}
        """
        return try MeeshyCoders.decoder(.api).decode(KernelStatus.self, from: Data(json.utf8))
    }

    /// Un compte sans Kernel, ou au Kernel détruit : aucun dossier, seulement ce que le serveur sait faire.
    static func bareStatus(_ state: String, keeps: Bool) throws -> KernelStatus {
        let capability = keeps ? ",\"supportedFolders\":[\"\(KernelKept.folder)\"]" : ""
        return try MeeshyCoders.decoder(.api).decode(KernelStatus.self, from: Data("{\"state\":\"\(state)\"\(capability)}".utf8))
    }

    static func message(_ content: String = "Bonjour", pieces: [KernelKeptPiece] = []) -> KernelKeptMessage {
        KernelKeptMessage(keptAt: "2026-12-23T10:00:00.000Z", sentAt: "2026-12-22T09:30:00.000Z", messageType: "text",
                          text: KernelKeptText(content: content, language: "fr", translations: []),
                          author: KernelKeptAuthor(displayName: "Awa"), pieces: pieces,
                          ref: KernelKeptOrigin(conversationId: "c1", messageId: "m1", wasE2EE: false))
    }

    static let account = "compte-a"

    /// La session de l'app hôte ne regarde pas une feuille montée sans compte : la suivre la fermerait dès son montage.
    static var noAccountChange: AnyPublisher<String?, Never> { Empty(completeImmediately: false).eraseToAnyPublisher() }

    static func parcel(_ message: KernelKeptMessage = message(), files: [Data] = [], account: String = account,
                       recheck: @escaping @MainActor () async -> KernelKeptRefusal? = { nil }) throws -> KernelKeptParcel {
        guard case .ready(let draft) = KernelKeptDraft.compose(message, files: files.map { KernelDataSource($0) }, account: account) else {
            throw KernelCrypto.Failure.malformed
        }
        return KernelKeptParcel(draft: draft, messageId: message.ref.messageId, author: message.author.displayName, excerpt: message.text?.content, messageType: message.messageType,
                                shape: .text, thumbnail: nil, categories: [], recheck: recheck)
    }

    func openedModel(gateway: FakeKeptGateway = FakeKeptGateway(), ready: Bool = true, exportKey: Data = exportKey,
                             masterKey: SymmetricKey = KernelCrypto.randomKey(),
                             account: @escaping @MainActor () -> String? = { KernelKeptVaultTests.account }) async throws -> (KernelVaultModel, FakeKeptGateway) {
        let service = MockKernelService(status: try Self.status(ready: ready), grant: try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: masterKey))
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     thumbnails: KernelThumbnailCache(), backgroundTasks: RecordingBackgroundTasks(),
                                     keptService: gateway, keptAvailability: Self.availability(), account: account)
        await model.refresh()
        let outcome = await model.unlock(code: "code-du-kernel-1")
        XCTAssertEqual(outcome, .opened)
        return (model, gateway)
    }

    /// Des messages déjà dans le coffre, scellés sous la clé que CE modèle ouvre.
    private func fill(_ gateway: FakeKeptGateway, model: KernelVaultModel, count: Int, file: Data? = nil,
                      content: String = "Bonjour") async throws {
        let master = try XCTUnwrap(model.masterKeyIfOpen)
        let folder = KernelKeptFolder(account: KernelKeptVaultTests.account, key: try await KernelKeptFolder.ensureKey(masterKey: master, session: "s", service: gateway, isInside: { true }),
                                      session: "s", service: gateway, isInside: { true })
        for _ in 0..<count {
            let pieces = file.map { _ in [KernelKeptPiece(mimeType: "application/octet-stream", name: "a.bin")] } ?? []
            _ = try await folder.keep(try Self.parcel(Self.message(content, pieces: pieces), files: file.map { [$0] } ?? []).draft, recheck: { nil })
        }
    }
}
