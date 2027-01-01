import Combine
import CryptoKit
import Foundation
import MeeshyUI
import XCTest
@testable import Meeshy
import MeeshyE2EE
@testable import MeeshySDK

/// Un téléphone branché sur la passerelle en mémoire : son épingle, sa porte, sa garde, et le Kernel qu'on y ouvre avec le code.
@MainActor
final class KernelPhone {
    nonisolated deinit {}

    @MainActor
    final class Announcer: KernelKeepAnnouncing {
        nonisolated deinit {}
        private(set) var kept: [FeedbackToast] = []
        private(set) var stops: [String] = []
        private(set) var refusals: [String] = []
        private(set) var adds = 0
        private(set) var retry: (() -> Void)?
        func adding() { adds += 1 }
        /// Les originaux que chaque toast propose de supprimer de Photos.
        private(set) var originals: [[String]] = []
        func kept(_ toast: FeedbackToast) { kept.append(toast) }
        /// Où mène « Ouvrir » de chaque toast.
        private(set) var chips: [KernelHomeChip] = []
        func kept(_ toast: FeedbackToast, opening chip: KernelHomeChip) {
            kept.append(toast)
            chips.append(chip)
        }
        func kept(_ toast: FeedbackToast, originals: [String]) {
            kept.append(toast)
            self.originals.append(originals)
        }
        func stopped(_ message: String, retry: @escaping () -> Void) {
            stops.append(message)
            self.retry = retry
        }
        func retryWithdrawn() { retry = nil }
        func refused(_ message: String) { refusals.append(message) }
    }

    /// Ce qui entoure l'app : tenu à part, car un Kernel qu'on quitte finit après le téléphone du témoin.
    @MainActor
    final class Around {
        nonisolated deinit {}
        var account: String? = KernelKeptVaultTests.account
        var isUnlocked = true
        var isAway = false
        var now = Date()
        /// Les « Réessayer » en chemin, quand le témoin branche la vraie feuille.
        var onTheirWay: @MainActor () -> [KernelKeepBatch] = { [] }
        /// Combien de fois les écrans du Kernel ont été refermés.
        fileprivate(set) var screensClosed = 0
        /// Les lots pour lesquels le pavé s'est ouvert, dans l'ordre.
        fileprivate(set) var asked: [KernelKeepBatch] = []
        fileprivate(set) var again: KernelKeepBatch?
    }

    let gateway: KernelGatewayDouble
    let around = Around()
    let pins = InMemoryDepositPins()
    let said = Announcer()
    let center = NotificationCenter()
    let tasks = RecordingBackgroundTasks()
    var asked: [KernelKeepBatch] { around.asked }
    let service: KernelService
    /// Le compte part sans crochet de sortie : session close par le serveur, compte retiré.
    let losses = PassthroughSubject<Void, Never>()
    /// Le compte de la session, à chaque changement.
    let accounts = PassthroughSubject<String?, Never>()
    private let revocations: KernelRevocations
    let depositor: KernelDepositor
    let keeper: KernelBackgroundKeep
    private let parts: KernelSealedParts?

    init(_ gateway: KernelGatewayDouble, queue: KernelKeepQueue? = nil, parts: KernelSealedParts? = nil,
         released: @escaping @MainActor (KernelIncoming) -> Void = { _ in }) {
        self.gateway = gateway
        self.parts = parts
        revocations = KernelRevocations(losses: losses.eraseToAnyPublisher(), closeScreens: { [around] in around.screensClosed += 1 })
        service = gateway.service()
        depositor = KernelDepositor(status: { [service] in try await service.status() }, service: service, box: KernelDepositBox(), pins: pins,
                                    account: { [around] in around.account }, isUnlocked: { [around] in around.isUnlocked }, parts: parts, center: center,
                                    now: { [around] in around.now })
        keeper = KernelBackgroundKeep(
            announcer: said, retry: { [around] in around.again = KernelKeepBatch(items: $0, isRetry: true, owner: around.account) }, center: center,
            owner: { [around] in around.account }, accounts: accounts.eraseToAnyPublisher(), sessionEnding: nil, revocations: revocations,
            retryMessage: { [around] in around.again = KernelKeepBatch(items: [], message: $0, isRetry: true, owner: around.account) }, depositor: depositor,
            askCode: { [around] in around.asked.append($0); return true }, backgroundTasks: tasks, isAway: { [around] in around.isAway },
            released: released, onTheirWay: { [around] in around.onTheirWay() }, queue: queue, parts: parts)
    }

    var hasRetried: Bool { around.again != nil }

    var pin: KernelDepositPin? { around.account.flatMap(pins.pin(for:)) }

    /// « Changer de compte », dans l'ordre de l'app : la session sort, plus aucun compte, puis l'autre.
    func switchAccount(to account: String?) async {
        await keeper.endBeforeSignOut()
        await revocations.leaveAll()
        around.account = nil
        accounts.send(nil)
        around.account = account
        accounts.send(account)
    }

    // MARK: - Ajouter

    /// Comme n'importe quel écran : par la porte, et le pavé si elle le demande. Rend la main quand tout est retombé.
    func add(_ batch: KernelKeepBatch) async {
        if await !keeper.takes(batch) { around.asked.append(batch) }
        await depositsAreOver()
    }

    func add(_ items: [KernelIncoming]) async { await add(KernelKeepBatch(items: items, owner: around.account)) }
    func add(_ parcel: KernelKeptParcel) async { await add(KernelKeepBatch(items: [], message: parcel, owner: around.account)) }

    func depositsAreOver() async {
        while let run = keeper.depositRuns.values.first { await run.task?.value }
    }

    /// « Réessayer », du dernier toast.
    func retry(file: StaticString = #filePath, line: UInt = #line) async throws {
        said.retry?()
        let batch = try XCTUnwrap(around.again, "rien à réessayer", file: file, line: line)
        around.again = nil
        await add(batch)
    }

    /// Le code tapé au dernier pavé : la suite est celle de la feuille, écrans en moins.
    func answerWithTheCode(file: StaticString = #filePath, line: UInt = #line) async throws {
        let batch = try XCTUnwrap(asked.last, "aucun pavé", file: file, line: line)
        let model = try await openKernel(forKeeping: true, file: file, line: line)
        if let parcel = batch.message {
            await keeper.keep(parcel, with: model).value
        } else {
            await keeper.keep(batch.items, from: 0, with: model).value
        }
        for revocation in revocations.hurry() { await revocation.value }
    }

    /// Le code tapé dans la feuille, le lot gardé, la session rendue. Rend le dernier toast.
    @discardableResult
    func keep(_ items: [KernelIncoming], file: StaticString = #filePath, line: UInt = #line) async throws -> FeedbackToast? {
        let model = try await openKernel(forKeeping: true, file: file, line: line)
        await keeper.keep(items, from: 0, with: model).value
        for revocation in revocations.hurry() { await revocation.value }
        return said.kept.last
    }

    // MARK: - Ouvrir, lire

    func model() -> KernelVaultModel {
        KernelVaultModel(service: service, opaque: KernelCodeDouble(gateway: gateway), thumbnails: KernelThumbnailCache(), backgroundTasks: tasks,
                         keptService: service, keptAvailability: KernelKeptVaultTests.availability(), revocations: revocations,
                         deposits: KernelDepositRing(service: service, pins: pins), parts: parts, account: { [around] in around.account })
    }

    /// Un Kernel ouvert, ses clés d'ajout posées.
    @discardableResult
    func openKernel(code: String = KernelGatewayDouble.code, opening folder: KernelCategory? = nil, kept: KernelSeparateFolder? = nil, forKeeping: Bool = false,
                    file: StaticString = #filePath, line: UInt = #line) async throws -> KernelVaultModel {
        let model = model()
        await model.refresh()
        let vault = await model.unlock(code: code, forKeeping: forKeeping)
        XCTAssertEqual(vault, .opened, file: file, line: line)
        if let folder {
            let opened = await model.unlock(code: KernelGatewayDouble.ownCode, category: folder)
            XCTAssertEqual(opened, .opened, file: file, line: line)
        }
        if let kept {
            let opened = await model.unlock(code: KernelGatewayDouble.ownCode, kept: kept)
            XCTAssertEqual(opened, .opened, file: file, line: line)
        }
        await model.deposits.settle()
        return model
    }

    /// Ouvrir puis sortir : ce téléphone peut ensuite ajouter sans code.
    func openOnce(opening folder: KernelCategory? = nil) async throws {
        let model = try await openKernel(opening: folder)
        await model.leave().value
        gateway.forgetTape()
    }

    /// Le contenu en clair d'un dossier, tel qu'on le lit ici avec le code.
    func contents(of category: KernelCategory = .image, code: String = KernelGatewayDouble.code) async throws -> [String: Data] {
        let model = try await openKernel(code: code)
        await model.loadEntries(category)
        var contents: [String: Data] = [:]
        for entry in model.entries[category] ?? [] { contents[entry.manifest.name] = try await model.content(of: entry) }
        await model.leave().value
        return contents
    }
}

extension KernelIncoming {
    static func photo(_ name: String, size: Int = 48, in category: KernelCategory = .image, piece: String? = nil) -> KernelIncoming {
        KernelIncoming(data: Data(name.utf8) + Data(repeating: 7, count: size), name: name, mimeType: "image/jpeg", category: category, source: "conversation", piece: piece)
    }
}
