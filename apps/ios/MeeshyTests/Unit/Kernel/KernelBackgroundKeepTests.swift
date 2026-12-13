import CryptoKit
import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI
import UIKit

/// **« Ajouter au Kernel » garde en arrière-plan** (#23671) : la feuille G6 se ferme dès que le Kernel est ouvert,
/// la garde continue sans écran, un toast VERT dit où elle a rangé, et le modèle sort du Kernel à la fin. L'app
/// qui passe en arrière-plan arrête la garde et le dit ; le toucher de l'échec reprend ce qui reste.
/// Et le pavé ondule pendant l'ouverture, qui précharge les Récents de l'accueil.
@MainActor
final class KernelBackgroundKeepTests: XCTestCase {

    // MARK: - La garde en arrière-plan

    func test_keep_everythingKept_saysItInAGreenToast_thenLeavesTheKernel() async throws {
        let (model, service) = try await openedModel()
        let (keeper, announcer, _) = makeKeeper()

        await keeper.keep([photo("plage.jpg")], from: 0, with: model).value

        XCTAssertEqual(announcer.keptToasts.map(\.message), [KernelKeepCopy.kept(in: .image)])
        XCTAssertEqual(announcer.keptToasts.first?.type, .success, "la garde aboutie se dit en vert")
        XCTAssertTrue(announcer.stops.isEmpty)
        XCTAssertFalse(model.isOpen, "la garde finie, ses clés s'effacent")
        XCTAssertNil(model.masterKeyIfOpen)
        XCTAssertFalse(keeper.isKeeping)
        await untilRevoked(service)
        let revoked = await service.lockedSessions
        XCTAssertEqual(revoked, ["session-1"])
    }

    func test_keep_severalMedia_saysHowManyWereKept() async throws {
        let (model, _) = try await openedModel()
        let (keeper, announcer, _) = makeKeeper()

        await keeper.keep([photo("a.jpg"), photo("b.jpg")], from: 0, with: model).value

        XCTAssertEqual(announcer.keptToasts.map(\.message), [KernelKeepCopy.kept(count: 2)])
    }

    func test_keep_appGoesToBackground_stopsAndSaysSo_andItsTouchRetriesWhatRemains() async throws {
        let (model, service) = try await openedModel()
        let center = NotificationCenter()
        let (keeper, announcer, retried) = makeKeeper(center: center)
        let video = KernelIncoming(data: Data(repeating: 7, count: KernelCrypto.segmentSize * KernelCrypto.segmentsPerPart * 2 + 10),
                                   name: "vague.mp4", mimeType: "video/mp4", category: .video, source: "publication")
        let items = [video, photo("plage.jpg")]
        await service.hold(.uploadPart)

        let keeping = keeper.keep(items, from: 0, with: model)
        await service.untilWaiting(at: .uploadPart)
        center.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        await service.release(.uploadPart)
        await keeping.value

        XCTAssertFalse(model.isOpen, "l'arrière-plan sort du Kernel, garde en vol ou non")
        XCTAssertTrue(announcer.keptToasts.isEmpty)
        XCTAssertEqual(announcer.stops.map(\.message), [KernelKeepCopy.failure(KernelKeepCopy.interrupted, kept: 0, of: 2)])
        announcer.stops.first?.retry()
        XCTAssertEqual(retried.batches.first?.map(\.clientItemId), items.map(\.clientItemId),
                       "réessayer reprend ce qui reste, sous les mêmes identifiants : rien ne se double")
    }

    func test_keep_resumesFromWhatTheSheetAlreadyKept() async throws {
        let (model, service) = try await openedModel()
        let (keeper, announcer, _) = makeKeeper()

        await keeper.keep([photo("déjà.jpg"), photo("reste.jpg")], from: 1, with: model).value

        let created = await service.created
        XCTAssertEqual(created.count, 1)
        XCTAssertEqual(announcer.keptToasts.map(\.message), [KernelKeepCopy.kept(count: 2)])
    }

    /// La garde part une fois : le Kernel ouvert et tout lisible, jamais avant, jamais deux fois.
    func test_handsOff_onlyOnceTheKernelIsOpenAndReadable_andOnlyOnce() {
        XCTAssertTrue(KernelKeepStage.handsOff(.keep, alreadyHandedOff: false))
        XCTAssertFalse(KernelKeepStage.handsOff(.keep, alreadyHandedOff: true))
        XCTAssertFalse(KernelKeepStage.handsOff(.vault, alreadyHandedOff: false))
        XCTAssertFalse(KernelKeepStage.handsOff(.categoryCode(.image), alreadyHandedOff: false))
    }

    /// La feuille n'a plus de bouton « Chiffrer et garder » : la garde part seule, en arrière-plan.
    func test_keepSheet_handsTheKeepToTheBackground_withoutAButtonToWaitOn() throws {
        let sheet = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Kernel/KernelKeepSheet.swift"))
        XCTAssertTrue(sheet.contains("KernelBackgroundKeep.shared.keep(items, from: 0, with: model)"))
        XCTAssertFalse(sheet.contains("kernel.keep.confirm"))
        XCTAssertFalse(sheet.contains("kernel.add.save"))
    }

    func test_stoppedToast_isAnErrorThatOffersToRetry() {
        let toast = KernelKeepCopy.stoppedToast("Refusé")
        XCTAssertEqual(toast.type, .error)
        XCTAssertEqual(toast.actionLabel, KernelKeepCopy.retry)
        XCTAssertTrue(toast.isTappable)
    }

    // MARK: - L'ouverture précharge les Récents sous les points qui ondulent

    func test_unlock_warmingRecents_opensWithTheRecentsAlreadyRead_handedOverOnce() async throws {
        let (model, service, ck) = try unopenedModel()
        await service.serve(rows: [try KernelVaultModelTests.sealedRow(id: "p1", categoryKey: ck)])

        let outcome = await model.unlock(code: "code-du-kernel-1", warmsRecents: true)

        XCTAssertEqual(outcome, .opened)
        XCTAssertTrue(model.isOpen)
        XCTAssertEqual(model.takeWarmRecents()?.map(\.id), ["p1"])
        XCTAssertNil(model.takeWarmRecents(), "l'accueil les prend une fois")
    }

    func test_unlock_warmingRecents_staysOnThePadUntilTheRecentsAreRead() async throws {
        let (model, service, ck) = try unopenedModel()
        await service.serve(rows: [try KernelVaultModelTests.sealedRow(id: "p1", categoryKey: ck)])
        await service.hold(.items)

        let unlocking = Task { await model.unlock(code: "code-du-kernel-1", warmsRecents: true) }
        await service.untilWaiting(at: .items)
        XCTAssertFalse(model.isOpen, "le pavé reste, ses points ondulent, tant que les fichiers se chargent")
        XCTAssertTrue(model.isWorking)
        await service.release(.items)
        _ = await unlocking.value

        XCTAssertTrue(model.isOpen)
    }

    func test_leave_forgetsTheWarmRecents() async throws {
        let (model, service, ck) = try unopenedModel()
        await service.serve(rows: [try KernelVaultModelTests.sealedRow(id: "p1", categoryKey: ck)])
        _ = await model.unlock(code: "code-du-kernel-1", warmsRecents: true)

        model.leave()

        XCTAssertNil(model.takeWarmRecents(), "rien de déchiffré ne survit à la sortie")
    }

    func test_warmsRecents_onlyWhenTheKernelOpensToBeBrowsed() {
        XCTAssertTrue(KernelUnlockView.warmsRecents(category: nil, forKeeping: false))
        XCTAssertFalse(KernelUnlockView.warmsRecents(category: nil, forKeeping: true), "garder n'ouvre pas l'accueil")
        XCTAssertFalse(KernelUnlockView.warmsRecents(category: .video, forKeeping: false))
    }

    // MARK: - Fabrique

    @MainActor
    private final class RecordingAnnouncer: KernelKeepAnnouncing {
        nonisolated deinit {}
        var keptToasts: [FeedbackToast] = []
        var stops: [(message: String, retry: () -> Void)] = []
        func kept(_ toast: FeedbackToast) { keptToasts.append(toast) }
        func stopped(_ message: String, retry: @escaping () -> Void) { stops.append((message, retry)) }
    }

    @MainActor
    private final class RetryRecorder {
        nonisolated deinit {}
        var batches: [[KernelIncoming]] = []
    }

    private func makeKeeper(center: NotificationCenter = NotificationCenter())
        -> (KernelBackgroundKeep, RecordingAnnouncer, RetryRecorder) {
        let announcer = RecordingAnnouncer()
        let retried = RetryRecorder()
        let keeper = KernelBackgroundKeep(announcer: announcer, retry: { retried.batches.append($0) }, center: center)
        return (keeper, announcer, retried)
    }

    private func photo(_ name: String) -> KernelIncoming {
        KernelIncoming(data: Data(repeating: 3, count: 32), name: name, mimeType: "image/jpeg", category: .image, source: "conversation")
    }

    private func unopenedModel() throws -> (KernelVaultModel, MockKernelService, SymmetricKey) {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let ck = KernelCrypto.randomKey()
        let grant = try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey(), categoryKey: ck)
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3), grant: grant)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     thumbnails: KernelThumbnailCache(), backgroundTasks: RecordingBackgroundTasks())
        return (model, service, ck)
    }

    private func openedModel() async throws -> (KernelVaultModel, MockKernelService) {
        let (model, service, _) = try unopenedModel()
        let outcome = await model.unlock(code: "code-du-kernel-1")
        XCTAssertEqual(outcome, .opened)
        return (model, service)
    }

    private func untilRevoked(_ service: MockKernelService) async {
        for _ in 0..<200 {
            let revoked = await service.lockedSessions
            if !revoked.isEmpty { return }
            await Task.yield()
        }
    }
}
