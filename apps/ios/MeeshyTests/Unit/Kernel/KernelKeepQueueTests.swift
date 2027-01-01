import Combine
import CryptoKit
import Foundation
import MeeshyE2EE
import MeeshyUI
import UIKit
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// **Un ajout au Kernel coupé par la sortie de l'app reprend à la prochaine ouverture** (#22949). Il attend scellé : ni son contenu, ni son
/// nom, ni une clé ne se lisent sur le disque ; la déconnexion l'efface, un autre compte ne le voit pas.
@MainActor
final class KernelKeepQueueTests: XCTestCase {
    private static let partBytes = KernelCrypto.segmentSize * KernelCrypto.segmentsPerPart

    @MainActor
    private final class Said {
        nonisolated deinit {}
        var toasts: [(toast: FeedbackToast, chip: KernelHomeChip?)] = []
    }

    /// Un téléphone, sa file, et la reprise branchée sur sa garde.
    @MainActor
    private final class Scene {
        nonisolated deinit {}
        let phone: KernelPhone
        let queue: KernelKeepQueue
        let runner: KernelQueueRunner
        let said = Said()
        let account = KernelKeptVaultTests.account

        init(_ gateway: KernelGatewayDouble, root: URL, room: @escaping @Sendable (URL) -> Int = { _ in .max }) {
            let queue = KernelKeepQueue(root: root, room: room)
            let phone = KernelPhone(gateway, queue: queue)
            self.queue = queue
            self.phone = phone
            runner = KernelQueueRunner(queue: queue, keeper: { phone.keeper }, center: phone.center, accounts: phone.accounts.eraseToAnyPublisher(),
                                       isAway: { phone.around.isAway },
                                       say: { [said] in said.toasts.append(($0, $1)) })
        }

        func waiting() async -> [String] { await queue.items(for: account).map(\.clientItemId) }

        /// L'app part en arrière-plan pendant cet appel ; `passed` : les premiers appels passent.
        func leavesTheApp(during call: String, after passed: Int = 0) {
            let center = phone.center
            phone.gateway.during(call) {
                DispatchQueue.main.sync {
                    MainActor.assumeIsolated {
                        guard passed == 0 else { return self.leavesTheApp(during: call, after: passed - 1) }
                        center.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
                    }
                }
            }
        }

        /// Pendant cet appel, une fois, sur le fil principal.
        func during(_ call: String, _ act: @escaping @MainActor () -> Void) {
            phone.gateway.during(call) { DispatchQueue.main.sync { MainActor.assumeIsolated(act) } }
        }

        /// Change de compte, puis laisse finir ce qui se dit à l'arrivée.
        func switchAccount(to account: String) async {
            await phone.switchAccount(to: account)
            await runner.telling?.value
        }

        var messages: [String] { said.toasts.map(\.toast.message) }

        func opensTheKernel() async throws -> KernelVaultModel {
            let model = try await phone.openKernel()
            runner.resume(with: model)
            return model
        }
    }

    private func root() -> URL {
        let root = URL.temporaryDirectory.appending(path: "kernel-queue-\(UUID().uuidString)", directoryHint: .isDirectory)
        addTeardownBlock { try? FileManager.default.removeItem(at: root) }
        return root
    }

    private func video(_ name: String = "vague.mp4", parts: Int = 3) -> KernelIncoming {
        KernelIncoming(data: Data(repeating: 7, count: Self.partBytes * (parts - 1) + 10), name: name, mimeType: "video/mp4", category: .video, source: "conversation")
    }

    private func sentParts(_ gateway: KernelGatewayDouble) -> Int { gateway.tape.filter { $0.hasPrefix("PUT ") && $0.contains("/parts/") }.count }

    // MARK: - Reprendre

    func test_keepCutByTheBackground_resumesAtTheNextOpening_fromWhereItStopped() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        let items = [video(parts: 8), .photo("plage.jpg")]
        scene.leavesTheApp(during: "PUT /me/kernel/items/:id/parts/:n", after: 5)

        try await scene.phone.keep(items)
        XCTAssertEqual(scene.phone.said.stops.count, 1)
        let cut = await scene.waiting()
        XCTAssertEqual(cut, items.map(\.clientItemId), "les deux attendent, même celui qui n'avait pas commencé")
        let before = sentParts(scene.phone.gateway)

        let model = try await scene.opensTheKernel()
        await scene.runner.sending?.value

        let after = await scene.waiting()
        XCTAssertEqual(after, [])
        XCTAssertLessThanOrEqual(sentParts(scene.phone.gateway) - before, 6, "la sixième part partie, trois au moins sont reçues : cinq de la vidéo au plus, et la photo")
        XCTAssertEqual(scene.phone.gateway.items.map(\.state), ["COMMITTED", "COMMITTED"])
        XCTAssertTrue(model.isOpen, "l'écran du Kernel est à l'écran : il reste ouvert")
        XCTAssertEqual(scene.said.toasts.count, 1)
        XCTAssertNil(scene.said.toasts.first?.chip, "on y est déjà : rien à ouvrir")
        await model.leave().value
        let kept = try await scene.phone.contents(of: .video)
        XCTAssertEqual(kept["vague.mp4"], items[0].data)
    }

    /// L'app tuée : rien ne reste en mémoire, tout est sur le disque.
    func test_appKilled_resumesFromTheDisk_inANewLaunch() async throws {
        let gateway = KernelGatewayDouble(), root = root()
        let first = Scene(gateway, root: root)
        first.leavesTheApp(during: "POST /me/kernel/items")
        try await first.phone.keep([.photo("plage.jpg")])

        let second = Scene(gateway, root: root)
        await second.runner.recall().value
        XCTAssertEqual(second.said.toasts.map(\.toast.message), [KernelKeepCopy.waiting(1)], "au lancement, ce qui attend se dit")
        XCTAssertEqual(second.said.toasts.first?.chip, .home)
        await second.runner.recall().value
        XCTAssertEqual(second.said.toasts.count, 1, "une fois par lancement")

        let model = try await second.opensTheKernel()
        await second.runner.sending?.value
        await model.leave().value

        let kept = try await second.phone.contents()
        XCTAssertEqual(Array(kept.keys), ["plage.jpg"])
    }

    func test_aFinishedKeep_leavesNothingBehind() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        try await scene.phone.keep([.photo("a.jpg"), .photo("b.jpg")])
        let waiting = await scene.waiting()
        XCTAssertEqual(waiting, [])
        await scene.runner.recall().value
        XCTAssertTrue(scene.said.toasts.isEmpty)
    }

    /// « Réessayer » et la file portent le même élément : un seul reste au Kernel, et « Réessayer » s'en va.
    func test_resumed_withdrawsTheRetry_andKeepsOneCopy() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        scene.leavesTheApp(during: "PUT /me/kernel/items/:id/parts/:n")
        try await scene.phone.keep([.photo("plage.jpg")])
        XCTAssertNotNil(scene.phone.said.retry)
        await scene.runner.recall().value
        XCTAssertTrue(scene.said.toasts.isEmpty, "« Réessayer » le dit déjà")

        _ = try await scene.opensTheKernel()
        await scene.runner.sending?.value

        XCTAssertNil(scene.phone.said.retry)
        XCTAssertEqual(scene.phone.gateway.items.count, 1)
    }

    /// La validation est arrivée, pas sa réponse : l'élément est gardé, il ne se double pas.
    func test_lostCommitAnswer_keepsOneCopy() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        scene.phone.gateway.cut("POST /me/kernel/items/:id/commit", afterActing: true, times: 5)
        try await scene.phone.keep([.photo("plage.jpg")])

        _ = try await scene.opensTheKernel()
        await scene.runner.sending?.value

        let waiting = await scene.waiting()
        XCTAssertEqual(waiting, [])
        XCTAssertEqual(scene.phone.gateway.items.map(\.state), ["COMMITTED"])
    }

    /// La passerelle a perdu une part qu'on croyait reçue : le refus fait tout renvoyer à l'essai suivant.
    func test_refusedCommit_sendsEverythingAgainNextTime() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        scene.phone.gateway.refuse("POST /me/kernel/items/:id/commit", 409, "KERNEL_ITEM_INCOMPLETE", times: 2)
        try await scene.phone.keep([video(parts: 2)])
        let model = try await scene.opensTheKernel()
        await scene.runner.sending?.value
        XCTAssertEqual(scene.said.toasts.map(\.toast.type), [.error])
        scene.phone.gateway.forgetTape()

        scene.runner.resume(with: model)
        await scene.runner.sending?.value

        XCTAssertEqual(sentParts(scene.phone.gateway), 2)
        let waiting = await scene.waiting()
        XCTAssertEqual(waiting, [])
    }

    // MARK: - L'écran du Kernel se ferme

    func test_kernelScreenClosed_finishesAlone_withOnlyTheKeysItNeeds_thenLeaves() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        scene.leavesTheApp(during: "PUT /me/kernel/items/:id/parts/:n")
        try await scene.phone.keep([video()])
        let model = try await scene.phone.openKernel()
        var tookOver = false, readable: [KernelCategory] = [], heldMaster = true
        scene.phone.gateway.during("PUT /me/kernel/items/:id/parts/:n") {
            DispatchQueue.main.sync {
                MainActor.assumeIsolated {
                    tookOver = scene.runner.takesOver(model)
                    readable = KernelCategory.allCases.filter(model.isReadable)
                    heldMaster = model.masterKeyIfOpen != nil
                }
            }
        }

        let announced = scene.phone.said.adds
        scene.runner.resume(with: model)
        await scene.runner.sending?.value

        XCTAssertTrue(tookOver)
        XCTAssertEqual(scene.phone.said.adds, announced + 1, "l'avancée quitte l'écran, l'envoi se dit")
        XCTAssertEqual(readable, [.video])
        XCTAssertFalse(heldMaster)
        XCTAssertFalse(model.isOpen, "fini, il sort du Kernel")
        XCTAssertEqual(scene.said.toasts.map(\.toast.message), [KernelKeepCopy.kept(in: .video)])
        XCTAssertEqual(scene.said.toasts.first?.chip, .videos)
        XCTAssertFalse(scene.runner.takesOver(model), "plus rien à finir : l'écran se referme comme d'habitude")
    }

    func test_aloneThenBackground_closesTheKernel_andKeepsTheRest() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        scene.leavesTheApp(during: "POST /me/kernel/items")
        try await scene.phone.keep([video()])
        let model = try await scene.phone.openKernel()
        let center = scene.phone.center
        scene.phone.gateway.during("PUT /me/kernel/items/:id/parts/:n") {
            DispatchQueue.main.sync {
                MainActor.assumeIsolated { _ = scene.runner.takesOver(model) }
                center.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
            }
        }

        scene.runner.resume(with: model)
        await scene.runner.sending?.value

        XCTAssertFalse(model.isOpen)
        let waiting = await scene.waiting()
        XCTAssertEqual(waiting.count, 1)
        await scene.runner.recall().value
        XCTAssertEqual(scene.said.toasts.map(\.toast.message), [KernelKeepCopy.waiting(1)], "coupé de nouveau, il se redit")
    }

    /// Une grande part met longtemps à s'arrêter : le Kernel rouvert entre-temps reprend quand même.
    func test_reopenedBeforeTheCutSendIsOver_resumesAnyway() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        scene.leavesTheApp(during: "POST /me/kernel/items")
        try await scene.phone.keep([video()])
        let first = try await scene.phone.openKernel(), second = try await scene.phone.openKernel()
        scene.phone.gateway.during("PUT /me/kernel/items/:id/parts/:n") {
            DispatchQueue.main.sync {
                MainActor.assumeIsolated {
                    first.leave()
                    scene.runner.resume(with: second)
                }
            }
        }

        scene.runner.resume(with: first)
        await scene.runner.sending?.value
        await scene.runner.sending?.value

        let waiting = await scene.waiting()
        XCTAssertEqual(waiting, [])
        XCTAssertEqual(scene.phone.gateway.items.map(\.state), ["COMMITTED"])
        XCTAssertTrue(second.isOpen)
    }

    // MARK: - À qui, et jusqu'à quand

    func test_signOut_erasesTheQueue_andASwitchKeepsIt() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        scene.leavesTheApp(during: "POST /me/kernel/items")
        try await scene.phone.keep([.photo("plage.jpg")])

        await scene.phone.keeper.endBeforeSignOut()
        let kept = await scene.waiting()
        XCTAssertEqual(kept.count, 1, "un compte qu'on retrouvera garde ce qui l'attend")

        await scene.phone.keeper.endBeforeSignOut(erasingQueue: true)
        let erased = await scene.waiting()
        XCTAssertEqual(erased, [])
    }

    func test_anotherAccount_neitherSeesNorSendsIt() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        scene.leavesTheApp(during: "POST /me/kernel/items")
        try await scene.phone.keep([.photo("plage.jpg")])
        scene.phone.keeper.forgetRetries()

        scene.phone.around.account = "compte-b"
        await scene.runner.recall().value
        _ = try await scene.opensTheKernel()
        await scene.runner.sending?.value

        XCTAssertTrue(scene.said.toasts.isEmpty)
        XCTAssertTrue(scene.phone.gateway.items.allSatisfy { $0.state != "COMMITTED" })
        let waiting = await scene.waiting()
        XCTAssertEqual(waiting.count, 1)
    }

    /// Une grande vidéo, un autre compte, puis le retour : ce qui attend se redit à l'arrivée, sans passer par l'arrière-plan.
    func test_accountSwitchedDuringASend_theReturnTellsWhatWaits_evenIfAlreadyRecalled() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        scene.leavesTheApp(during: "POST /me/kernel/items")
        try await scene.phone.keep([video()])
        scene.phone.keeper.forgetRetries()
        await scene.runner.recall().value
        XCTAssertEqual(scene.messages, [KernelKeepCopy.waiting(1)])
        var leaving: Task<Void, Never>?
        scene.during("PUT /me/kernel/items/:id/parts/:n") { leaving = Task { await scene.switchAccount(to: "compte-b") } }

        _ = try await scene.opensTheKernel()
        await scene.runner.sending?.value
        await leaving?.value
        XCTAssertEqual(scene.messages.count, 1, "l'autre compte n'apprend rien")

        await scene.switchAccount(to: scene.account)
        XCTAssertEqual(scene.messages, [KernelKeepCopy.waiting(1), KernelKeepCopy.waiting(1)])
        XCTAssertEqual(scene.said.toasts.last?.chip, .home)
    }

    /// La garde elle-même, coupée par le changement de compte : elle s'est tue, le retour le dit.
    func test_accountSwitchedDuringAKeep_theReturnTellsWhatWaits() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        var leaving: Task<Void, Never>?
        scene.during("PUT /me/kernel/items/:id/parts/:n") { leaving = Task { await scene.switchAccount(to: "compte-b") } }

        try await scene.phone.keep([video()])
        await leaving?.value
        XCTAssertTrue(scene.phone.said.stops.isEmpty)
        XCTAssertTrue(scene.messages.isEmpty)

        await scene.switchAccount(to: scene.account)
        XCTAssertEqual(scene.messages, [KernelKeepCopy.waiting(1)])
    }

    /// Revenu avant que la garde coupée ait rendu la main : elle ne retient pas le rappel.
    func test_backBeforeTheCutKeepIsOver_isToldAnyway() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        var returning: Task<Void, Never>?
        scene.during("PUT /me/kernel/items/:id/parts/:n") {
            returning = Task { await scene.switchAccount(to: "compte-b"); await scene.switchAccount(to: scene.account) }
        }
        try await scene.phone.keep([video()])
        await returning?.value
        XCTAssertEqual(scene.messages, [KernelKeepCopy.waiting(1)])
    }

    /// Un compte retiré de l'appareil ne laisse rien ; ceux qu'il garde retrouvent leur file.
    func test_aRemovedAccount_leavesNoQueueBehind_andTheOthersKeepTheirs() async throws {
        let root = root()
        let scene = Scene(KernelGatewayDouble(), root: root)
        scene.leavesTheApp(during: "POST /me/kernel/items")
        try await scene.phone.keep([.photo("plage.jpg")])
        let sealed = await scene.queue.items(for: scene.account)
        try await scene.queue.store(try XCTUnwrap(sealed.first), data: Data(repeating: 7, count: 60), dek: KernelCrypto.randomKey(), for: "compte-retiré")
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: root.path).count, 2)

        await scene.queue.keepOnly([scene.account])

        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: root.path).count, 1)
        let waiting = await scene.waiting()
        XCTAssertEqual(waiting.count, 1)
    }

    /// Le compte retiré pendant qu'un lot se scelle encore : il ne réapparaît pas sur le disque.
    func test_anAccountRemovedWhileItsLotIsSealed_writesNothingMore() async throws {
        let root = root()
        let queue = KernelKeepQueue(root: root, room: { _ in .max })
        let items = (0..<40).map { KernelIncoming.photo("\($0).jpg", size: 200_000) }
        let sealing = Task { await queue.hold(items, wrapped: Dictionary(uniqueKeysWithValues: items.map { ($0.clientItemId, "clé") }), for: "retiré") }
        while await queue.items(for: "retiré").isEmpty { await Task.yield() }

        await queue.keepOnly(["autre"])
        await sealing.value

        let left = await queue.items(for: "retiré")
        XCTAssertEqual(left, [])
    }

    /// Le Kernel détruit puis recréé : personne n'ouvrira plus ce qui attendait l'ancien.
    func test_anotherVault_dropsWhatWasSealedForTheOldOne() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        scene.leavesTheApp(during: "POST /me/kernel/items")
        try await scene.phone.keep([.photo("plage.jpg")])
        scene.phone.gateway.recreate()

        _ = try await scene.opensTheKernel()
        await scene.runner.sending?.value

        XCTAssertTrue(scene.phone.gateway.items.isEmpty)
        let waiting = await scene.waiting()
        XCTAssertEqual(waiting, [])
    }

    func test_kernelDestroyed_erasesTheQueue() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        scene.leavesTheApp(during: "POST /me/kernel/items")
        try await scene.phone.keep([.photo("plage.jpg")])

        scene.phone.center.post(name: .kernelStateChanged, object: KernelStateEvent(reason: "destroyed", epoch: 1, at: Date(), origin: nil))

        var waiting = await scene.waiting()
        for _ in 0..<200 where !waiting.isEmpty { waiting = await scene.waiting() }
        XCTAssertEqual(waiting, [])
    }

    /// Un dossier à code propre, encore fermé : son élément attend, les autres partent.
    func test_aFolderStillClosed_keepsItsOwnWaiting() async throws {
        let gateway = KernelGatewayDouble(), root = root()
        let scene = Scene(gateway, root: root)
        scene.leavesTheApp(during: "POST /me/kernel/items")
        try await scene.phone.keep([.photo("plage.jpg"), .photo("bail.pdf", in: .document)])
        let model = try await scene.phone.openKernel()
        model.narrowKeys(to: [.document])

        scene.runner.resume(with: model)
        await scene.runner.sending?.value

        let waiting = await scene.queue.items(for: scene.account).map(\.category)
        XCTAssertEqual(waiting, [.image])
        XCTAssertEqual(gateway.items.filter { $0.state == "COMMITTED" }.map(\.folder), [KernelCategory.document.rawValue])
    }

    /// Ce dossier s'ouvre pendant que les autres partent : le sien suit, sans refermer le Kernel.
    func test_aFolderStillClosed_saysSo_thenLeavesOnceOpened() async throws {
        let gateway = KernelGatewayDouble(ownCodes: [.document])
        let scene = Scene(gateway, root: root())
        let sealer = try await scene.phone.openKernel(opening: .document)
        let photo = KernelIncoming.photo("plage.jpg"), lease = KernelIncoming.photo("bail.pdf", in: .document)
        await scene.queue.hold([photo, lease], wrapped: try [photo, lease].reduce(into: [:]) {
            $0[$1.clientItemId] = try KernelCrypto.wrapItemKey($1.itemKey, categoryKey: sealer.key(for: $1.category), clientItemId: $1.clientItemId)
        }, for: scene.account)
        await sealer.leave().value

        let model = try await scene.opensTheKernel()
        await scene.runner.sending?.value
        XCTAssertEqual(scene.runner.report, KernelQueueReport(closed: [.document]))

        let opened = await model.unlock(code: KernelGatewayDouble.ownCode, category: .document)
        XCTAssertEqual(opened, .opened)
        var asked: [KernelCategory] = []
        let watch = scene.runner.$report.dropFirst().sink { asked += $0.closed }
        scene.runner.resume(with: model)
        await scene.runner.sending?.value
        watch.cancel()
        XCTAssertEqual(asked, [], "ouvert, on ne demande plus de l'ouvrir")
        XCTAssertEqual(scene.runner.report, KernelQueueReport())
        XCTAssertEqual(gateway.items.filter { $0.state == "COMMITTED" }.count, 2)
    }

    // MARK: - Un refus qui ne vise qu'un élément

    /// Le premier refusé pour de bon ne retient pas les suivants ; on peut y renoncer.
    func test_aRefusedItem_letsTheOthersLeave_andCanBeGivenUp() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        let items = [video(), .photo("plage.jpg")]
        scene.leavesTheApp(during: "POST /me/kernel/items")
        try await scene.phone.keep(items)
        scene.phone.gateway.refuse("POST /me/kernel/items", 409, "KERNEL_QUOTA_EXCEEDED")

        let model = try await scene.opensTheKernel()
        await scene.runner.sending?.value

        var waiting = await scene.waiting()
        XCTAssertEqual(waiting, [items[0].clientItemId])
        XCTAssertEqual(scene.phone.gateway.items.filter { $0.state == "COMMITTED" }.map(\.clientItemId), [items[1].clientItemId])
        let full = KernelVaultModel.message(for: KernelServiceError.quotaExceeded)
        XCTAssertEqual(scene.runner.report, KernelQueueReport(refused: [items[0].clientItemId: full]))
        XCTAssertEqual(scene.said.toasts.map(\.toast.type), [.error])
        XCTAssertTrue(scene.messages.first?.hasPrefix(full) == true)

        scene.phone.gateway.refuse("POST /me/kernel/items", 409, "KERNEL_QUOTA_EXCEEDED")
        scene.runner.resume(with: model)
        await scene.runner.sending?.value
        XCTAssertEqual(scene.said.toasts.count, 1, "le même refus ne se redit pas à chaque ouverture")

        await scene.runner.giveUp()
        waiting = await scene.waiting()
        XCTAssertEqual(waiting, [])
        XCTAssertEqual(scene.runner.report, KernelQueueReport())
        XCTAssertNil(scene.phone.said.retry, "« Réessayer » ne le propose plus")
    }

    /// Une panne, elle, arrête tout : les suivants échoueraient aussi.
    func test_aNetworkFailure_stopsTheQueue() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        scene.leavesTheApp(during: "POST /me/kernel/items")
        try await scene.phone.keep([.photo("a.jpg"), .photo("b.jpg")])
        scene.phone.gateway.cut("POST /me/kernel/items")

        _ = try await scene.opensTheKernel()
        await scene.runner.sending?.value

        let waiting = await scene.waiting()
        XCTAssertEqual(waiting.count, 2)
        XCTAssertEqual(scene.runner.report, KernelQueueReport(count: 2, stopped: KernelVaultModel.message(for: URLError(.networkConnectionLost))))
    }

    /// Trop gros pour le Kernel : personne ne pourra jamais l'envoyer, il n'attend pas.
    func test_tooBigForTheKernel_isNeverQueued() async throws {
        let queue = KernelKeepQueue(root: root(), room: { _ in .max }, fits: { $0 < 1_000 })
        let items = [KernelIncoming.photo("grande.jpg", size: 2_000), .photo("petite.jpg")]
        await queue.hold(items, wrapped: Dictionary(uniqueKeysWithValues: items.map { ($0.clientItemId, "clé") }), for: "a")
        let held = await queue.items(for: "a").map(\.clientItemId)
        XCTAssertEqual(held, [items[1].clientItemId])
    }

    /// Une part perdue côté serveur : « Réessayer » renvoie tout, sans attendre une ouverture du Kernel.
    func test_refusedCommit_onTheDirectPath_sendsEverythingAgainOnRetry() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        let item = video(parts: 2)
        scene.phone.gateway.refuse("POST /me/kernel/items/:id/commit", 400, "KERNEL_INVALID_INPUT")
        try await scene.phone.keep([item])
        XCTAssertEqual(scene.phone.said.stops.count, 1)
        scene.phone.gateway.forgetTape()

        try await scene.phone.keep([item])

        XCTAssertEqual(sentParts(scene.phone.gateway), 2)
        XCTAssertEqual(scene.phone.gateway.items.map(\.state), ["COMMITTED"])
    }

    // MARK: - Où en est l'envoi

    func test_report_followsEachPart_thenGoesAway() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        scene.leavesTheApp(during: "PUT /me/kernel/items/:id/parts/:n", after: 1)
        try await scene.phone.keep([video(), .photo("plage.jpg")])
        var seen: [KernelQueueReport] = []
        let watch = scene.runner.$report.sink { seen.append($0) }

        _ = try await scene.opensTheKernel()
        await scene.runner.sending?.value
        watch.cancel()

        let steps = seen.compactMap(\.progress)
        XCTAssertEqual(steps, steps.sorted())
        XCTAssertEqual(steps.first, 0)
        XCTAssertTrue(steps.contains(0.75), "trois parts sur quatre : \(steps)")
        XCTAssertEqual(seen.map(\.count).max(), 2)
        XCTAssertEqual(seen.last, KernelQueueReport())
    }

    // MARK: - Une connexion muette

    /// L'état demandé sur une connexion qui ne répond plus : il se redemande une fois, au lieu d'un écran qui tourne puis échoue.
    func test_status_whenTheConnectionGoesSilent_isAskedOnceMore() async throws {
        let gateway = KernelGatewayDouble()
        gateway.stall("GET /me/kernel")
        let status = try await KernelPhone(gateway).service.status()
        XCTAssertEqual(status.state, .active)
        XCTAssertEqual(gateway.tape.filter { $0 == "GET /me/kernel" }.count, 2)

        gateway.forgetTape()
        gateway.stall("GET /me/kernel", times: 2)
        do {
            _ = try await KernelPhone(gateway).service.status()
            XCTFail("deux silences : la panne se dit")
        } catch { XCTAssertEqual((error as? URLError)?.code, .timedOut) }
        XCTAssertEqual(gateway.tape.filter { $0 == "GET /me/kernel" }.count, 2)
    }

    // MARK: - Sur le disque

    func test_disk_holdsNoClearByte_noName_noKey_andStaysOutOfBackups() async throws {
        let root = root()
        let scene = Scene(KernelGatewayDouble(), root: root)
        let item = KernelIncoming.photo("mariage-secret.jpg", size: 4_096)
        scene.leavesTheApp(during: "POST /me/kernel/items")
        try await scene.phone.keep([item])

        let files = try XCTUnwrap(FileManager.default.enumerator(at: root, includingPropertiesForKeys: [.isRegularFileKey]))
            .compactMap { $0 as? URL }.filter { (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true }
        XCTAssertGreaterThanOrEqual(files.count, 2)
        let key = item.itemKey.withUnsafeBytes { Data($0) }
        for file in files {
            let bytes = try Data(contentsOf: file)
            XCTAssertNil(bytes.range(of: Data("mariage-secret".utf8)), file.lastPathComponent)
            XCTAssertNil(bytes.range(of: key), file.lastPathComponent)
            XCTAssertNil(bytes.range(of: Data(key.base64EncodedString().utf8)), file.lastPathComponent)
            XCTAssertNil(bytes.range(of: Data(repeating: 7, count: 64)), file.lastPathComponent)
            XCTAssertFalse(file.path.contains(scene.account), "le dossier ne nomme pas le compte")
        }
        XCTAssertEqual(try root.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
    }

    /// Plus de place : l'ajout se fait quand même, depuis la mémoire.
    func test_noRoomLeft_keepsAnyway_withoutTheQueue() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root(), room: { _ in KernelKeepQueue.sparedBytes })
        try await scene.phone.keep([.photo("plage.jpg")])
        XCTAssertEqual(scene.phone.gateway.items.map(\.state), ["COMMITTED"])
        XCTAssertEqual(scene.phone.said.kept.count, 1)
    }

    /// Une écriture coupée ne laisse pas de moitié d'élément.
    func test_aHalfWrittenItem_isNeverServed_andIsSwept() async throws {
        let root = root()
        let scene = Scene(KernelGatewayDouble(), root: root)
        scene.leavesTheApp(during: "POST /me/kernel/items")
        try await scene.phone.keep([.photo("plage.jpg")])
        let account = try XCTUnwrap(FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil).first)
        let half = account.appending(path: ".moitie", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: half, withIntermediateDirectories: true)

        let waiting = await scene.waiting()

        XCTAssertEqual(waiting.count, 1)
        XCTAssertFalse(FileManager.default.fileExists(atPath: half.path))
    }

    // MARK: - « Ouvrir »

    func test_keptToast_opensTheFolderOfWhatWasKept() async throws {
        let scene = Scene(KernelGatewayDouble(), root: root())
        try await scene.phone.keep([.photo("bail.pdf", in: .document)])
        try await scene.phone.keep([.photo("a.jpg"), .photo("b.pdf", in: .document)])
        XCTAssertEqual(scene.phone.said.chips, [.documents, .home])
    }

    /// « Ouvrir » vers le dossier déjà demandé : l'écran, passé ailleurs entre-temps, y revient.
    func test_openingTheSameFolderAgain_isANewRequest() {
        let first = KernelHomeOpening().asking(for: .videos), second = first.asking(for: .videos)
        XCTAssertEqual([first.chip, second.chip], [.videos, .videos])
        XCTAssertNotEqual(first, second)
    }
}
