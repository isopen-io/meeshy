import Combine
import CryptoKit
import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI
import SwiftUI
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

    /// #24641 — personne ne regarde pendant une garde : chaque dossier touché se relit une fois, et l'état une fois, à la fin.
    func test_keep_severalMedia_rereadsEachFolderAndTheStatusOnce() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        let model = try await phone.openKernel(forKeeping: true)
        phone.gateway.forgetTape()

        await phone.keeper.keep([.photo("a.jpg"), .photo("b.jpg"), .photo("c.jpg"), .photo("d.pdf", in: .document)], from: 0, with: model).value

        XCTAssertEqual(phone.gateway.items.filter { $0.state == "COMMITTED" }.count, 4)
        let tape = phone.gateway.tape
        XCTAssertEqual(tape.filter { $0 == "GET /me/kernel/items" }.count, 2, "un dossier d'images, un de documents")
        XCTAssertEqual(tape.filter { $0 == "GET /me/kernel" }.count, 1)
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

    /// #26073 — un lot coupé n'attend plus dès que le Kernel ou le compte se ferme : ni en mémoire, ni au toucher du toast.
    func test_cutMedia_areForgotten_whenTheKernelOrTheAccountCloses() async throws {
        let center = NotificationCenter()
        let accounts = PassthroughSubject<String?, Never>()
        let exits: [(name: String, leave: @MainActor (KernelBackgroundKeep) async -> Void)] = [
            ("verrouillage", { _ in center.post(name: .kernelLockedHere, object: nil) }),
            ("autre appareil", { _ in center.post(name: .kernelStateChanged, object: nil) }),
            ("arrière-plan suivant", { _ in center.post(name: UIApplication.didEnterBackgroundNotification, object: nil) }),
            ("autre compte", { _ in accounts.send("compte-b") }),
            ("déconnexion", { keeper in await keeper.endBeforeSignOut() })
        ]
        for exit in exits {
            let (model, service) = try await openedModel()
            let (keeper, announcer, retried) = makeKeeper(center: center, accounts: accounts)
            await service.hold(.uploadPart)
            let keeping = keeper.keep([photo("reste.jpg")], from: 0, with: model)
            await service.untilWaiting(at: .uploadPart)
            keeper.leaveAll()
            await service.release(.uploadPart)
            await keeping.value
            XCTAssertEqual(announcer.stops.count, 1, exit.name)

            await exit.leave(keeper)
            announcer.stops.first?.retry()

            XCTAssertTrue(retried.batches.isEmpty, exit.name)
            XCTAssertEqual(announcer.withdrawals, 1, exit.name)
        }
    }

    /// #22821 — la feuille du code a pu rester ouverte longtemps : la permission se relit au moment de sceller.
    func test_keep_aPermissionWithdrawnWhenTheCodeIsGiven_sealsNothing_andSaysSo() async throws {
        let (model, service) = try await openedModel()
        let (keeper, announcer, _) = makeKeeper()
        var rendered = photo("oeuvre.jpg")
        rendered.permits = { .withdrawn }

        await keeper.keep([rendered, photo("plage.jpg")], from: 0, with: model).value

        let created = await service.created
        XCTAssertEqual(created.count, 1, "seul le média sans permission à tenir part")
        let refusal = MediaSaveError.sourceUnavailable.errorDescription ?? ""
        XCTAssertEqual(announcer.keptToasts.map(\.message), [refusal + "\n" + KernelKeepCopy.kept(in: .image)],
                       "un seul message pour le lot : le second effacerait le premier")
        XCTAssertEqual(announcer.keptToasts.first?.actionLabel, KernelKeepCopy.open)
        XCTAssertEqual(announcer.refusals, [])
        XCTAssertTrue(announcer.stops.isEmpty)
    }

    func test_keep_onlyAWithdrawnRendering_isRefusedAlone() async throws {
        let (model, _) = try await openedModel()
        let (keeper, announcer, _) = makeKeeper()
        var rendered = photo("oeuvre.jpg")
        rendered.permits = { .withdrawn }

        await keeper.keep([rendered], from: 0, with: model).value

        XCTAssertEqual(announcer.refusals, [MediaSaveError.sourceUnavailable.errorDescription ?? ""])
        XCTAssertTrue(announcer.keptToasts.isEmpty)
        XCTAssertTrue(announcer.stops.isEmpty)
    }

    /// Une coupure réseau ne dit rien de l'auteur : rien ne part, et « Réessayer » tient encore le rendu.
    func test_keep_aPermissionTheNetworkHides_sealsNothing_andTheRetryStillHoldsTheRendering() async throws {
        let (model, service) = try await openedModel()
        let (keeper, announcer, retried) = makeKeeper()
        var rendered = photo("oeuvre.jpg")
        rendered.permits = { .unread }

        await keeper.keep([rendered], from: 0, with: model).value

        let created = await service.created
        XCTAssertEqual(created.count, 0)
        XCTAssertEqual(announcer.refusals, [])
        XCTAssertEqual(announcer.stops.map(\.message), [KernelVaultModel.message(for: URLError(.networkConnectionLost))])
        announcer.stops.first?.retry()
        XCTAssertEqual(retried.batches.first?.map(\.clientItemId), [rendered.clientItemId])
    }

    /// L'app quittée pendant la relecture n'a rien appris de l'auteur, quoi que rende l'appel annulé.
    func test_keep_leavingTheAppWhileThePermissionIsRead_isAnInterruption_notARefusal() async throws {
        for answer in [KernelKeepPermit.withdrawn, .unread] {
            let (model, _) = try await openedModel()
            let (keeper, announcer, retried) = makeKeeper()
            var rendered = photo("oeuvre.jpg")
            rendered.permits = {
                keeper.leaveAll()
                return answer
            }

            await keeper.keep([rendered], from: 0, with: model).value

            XCTAssertEqual(announcer.refusals, [])
            XCTAssertEqual(announcer.stops.map(\.message), [KernelKeepCopy.interrupted])
            announcer.stops.first?.retry()
            XCTAssertEqual(retried.batches.first?.map(\.clientItemId), [rendered.clientItemId])
        }
    }

    func test_keep_aPermissionStillThere_keepsTheRendering() async throws {
        let (model, service) = try await openedModel()
        let (keeper, announcer, _) = makeKeeper()
        var rendered = photo("oeuvre.jpg")
        rendered.permits = { .granted }

        await keeper.keep([rendered], from: 0, with: model).value

        let created = await service.created
        XCTAssertEqual(created.count, 1)
        XCTAssertTrue(announcer.refusals.isEmpty)
    }

    /// #26230 — le partage qui tient une copie sur le disque l'oublie quand la pièce est gardée, jamais avant.
    func test_keep_releasesEachPieceOnlyOnceItIsKept() async throws {
        let (model, service) = try await openedModel()
        var released: [String] = []
        let (keeper, _, _) = makeKeeper(released: { released.append($0.name) })
        var shared = photo("plage.jpg")
        shared.sharedPiece = KernelSharedPiece(shareId: "cid_k", id: "cid_k/plage.jpg")
        await service.hold(.uploadPart)

        let keeping = keeper.keep([shared], from: 0, with: model)
        await service.untilWaiting(at: .uploadPart)
        XCTAssertEqual(released, [])
        XCTAssertTrue(keeper.holds(share: "cid_k"))
        await service.release(.uploadPart)
        await keeping.value

        XCTAssertEqual(released, ["plage.jpg"])
        XCTAssertFalse(keeper.holds(share: "cid_k"))
    }

    func test_keep_resumesFromWhatTheSheetAlreadyKept() async throws {
        let (model, service) = try await openedModel()
        let (keeper, announcer, _) = makeKeeper()

        await keeper.keep([photo("déjà.jpg"), photo("reste.jpg")], from: 1, with: model).value

        let created = await service.created
        XCTAssertEqual(created.count, 1)
        XCTAssertEqual(announcer.keptToasts.map(\.message), [KernelKeepCopy.kept(count: 2)])
    }

    /// Moindre privilège : sans écran, la garde ne tient que les clés des dossiers qu'elle remplit.
    func test_keep_holdsOnlyTheKeysOfTheFoldersItFills() async throws {
        let (model, service) = try await openedModel()
        let (keeper, _, _) = makeKeeper()
        await service.hold(.uploadPart)

        let keeping = keeper.keep([photo("plage.jpg")], from: 0, with: model)
        await service.untilWaiting(at: .uploadPart)

        XCTAssertNil(model.masterKeyIfOpen, "la clé maîtresse ne sert pas à garder : elle s'efface à la remise")
        XCTAssertTrue(model.isReadable(.image))
        XCTAssertFalse(model.isReadable(.video), "un dossier que la garde ne remplit pas se referme")
        XCTAssertTrue(keeper.holds(model))
        await service.release(.uploadPart)
        await keeping.value
        XCTAssertFalse(keeper.holds(model), "la garde finie, la feuille retrouve ses sorties")
    }

    func test_keep_twiceOnTheSameModel_runsOnce() async throws {
        let (model, service) = try await openedModel()
        let (keeper, announcer, _) = makeKeeper()
        await service.hold(.uploadPart)

        let first = keeper.keep([photo("plage.jpg")], from: 0, with: model)
        await service.untilWaiting(at: .uploadPart)
        let second = keeper.keep([photo("plage.jpg")], from: 0, with: model)
        await service.release(.uploadPart)
        await first.value
        await second.value

        let created = await service.created
        XCTAssertEqual(created.count, 1)
        XCTAssertEqual(announcer.keptToasts.count, 1)
    }

    /// Un autre compte prend la main : la garde du précédent sort du Kernel, ne dit rien et ne propose rien.
    func test_keep_accountSwitches_leavesSilently_andNeverOffersTheMediaToTheNextAccount() async throws {
        let (model, service) = try await openedModel()
        let accounts = PassthroughSubject<String?, Never>()
        let (keeper, announcer, retried) = makeKeeper(accounts: accounts)
        await service.hold(.uploadPart)

        let keeping = keeper.keep([photo("plage.jpg")], from: 0, with: model)
        await service.untilWaiting(at: .uploadPart)
        accounts.send("compte-b")
        XCTAssertFalse(model.isReadable(.image), "les clés du compte sortant s'effacent sur-le-champ")
        await service.release(.uploadPart)
        await keeping.value

        XCTAssertTrue(announcer.keptToasts.isEmpty)
        XCTAssertTrue(announcer.stops.isEmpty, "aucun « Réessayer » ne remet ses médias au compte suivant")
        XCTAssertTrue(retried.batches.isEmpty)
        XCTAssertFalse(keeper.isKeeping)
    }

    /// La déconnexion attend la garde AVANT d'effacer le jeton : la session du Kernel est révoquée sous son compte.
    func test_keep_signOut_revokesTheKernelSessionBeforeTheTokenIsGone() async throws {
        let (model, service) = try await openedModel()
        let (keeper, announcer, _) = makeKeeper()
        await service.hold(.uploadPart)

        let keeping = keeper.keep([photo("plage.jpg")], from: 0, with: model)
        await service.untilWaiting(at: .uploadPart)
        await keeper.endBeforeSignOut()

        let revoked = await service.lockedSessions
        XCTAssertEqual(revoked, ["session-1"], "révoquée avant la fin du crochet, pendant que le jeton vit")
        XCTAssertFalse(model.isReadable(.image))
        await service.release(.uploadPart)
        await keeping.value
        XCTAssertTrue(announcer.keptToasts.isEmpty)
        XCTAssertTrue(announcer.stops.isEmpty)
    }

    /// Un réseau bloqué ne retient pas la déconnexion : le délai des crochets annule aussi la révocation en vol.
    func test_keep_signOutOnAStalledNetwork_letsTheSignOutGoWhenItsHookIsCancelled() async throws {
        let (model, service) = try await openedModel()
        let (keeper, _, _) = makeKeeper()
        await service.hold(.uploadPart)
        await service.hold(.lock)

        let keeping = keeper.keep([photo("plage.jpg")], from: 0, with: model)
        await service.untilWaiting(at: .uploadPart)
        let ending = Task { await keeper.endBeforeSignOut() }
        await service.untilWaiting(at: .lock)
        ending.cancel()
        await ending.value

        XCTAssertFalse(model.isReadable(.image), "les clés sont effacées avant même que la révocation réponde")
        await service.release(.uploadPart)
        await keeping.value
    }

    /// Un autre appareil verrouille le Kernel : la garde perd ses clés comme l'écran du Kernel, et le dit.
    func test_keep_kernelLockedElsewhere_forgetsTheKeys_andSaysTheKeepStopped() async throws {
        let (model, service) = try await openedModel()
        let center = NotificationCenter()
        let (keeper, announcer, _) = makeKeeper(center: center)
        await service.hold(.uploadPart)

        let keeping = keeper.keep([photo("plage.jpg")], from: 0, with: model)
        await service.untilWaiting(at: .uploadPart)
        center.post(name: .kernelStateChanged, object: nil)
        XCTAssertFalse(model.isReadable(.image))
        await service.release(.uploadPart)
        await keeping.value

        XCTAssertTrue(announcer.keptToasts.isEmpty)
        XCTAssertEqual(announcer.stops.count, 1)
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
        XCTAssertTrue(sheet.contains("keeper.keep(items, from: 0, with: model)"))
        XCTAssertTrue(sheet.contains("keeper: KernelBackgroundKeep = .shared"), "hors des témoins, la garde est celle de l'app")
        XCTAssertFalse(sheet.contains("kernel.keep.confirm"))
        XCTAssertFalse(sheet.contains("kernel.add.save"))
        XCTAssertTrue(sheet.contains("keeper.holds(model)"),
                      "la feuille ne laisse ses clés que tant que la garde tient ce modèle")
        XCTAssertFalse(sheet.contains("guard !handedOff"))
    }

    // MARK: - Le battement du dernier point ne rouvre rien hors de l'avant-plan

    /// L'app part pendant les 220 ms du dernier point : le code soumis après coup n'ouvre rien.
    func test_unlock_afterTheAppLeftTheForeground_neverOpensTheKernel() async throws {
        let (model, _, _) = try unopenedModel()

        model.scenePhaseChanged(.background)
        let outcome = await model.unlock(code: "code-du-kernel-1")

        XCTAssertNotEqual(outcome, .opened)
        XCTAssertFalse(model.isOpen)
        XCTAssertNil(model.masterKeyIfOpen)
    }

    func test_unlock_backInTheForeground_opensAgain() async throws {
        let (model, _, _) = try unopenedModel()
        model.scenePhaseChanged(.background)
        model.scenePhaseChanged(.inactive)
        model.scenePhaseChanged(.active)

        let outcome = await model.unlock(code: "code-du-kernel-1")

        XCTAssertEqual(outcome, .opened)
    }

    func test_create_afterTheAppLeftTheForeground_createsNothing() async throws {
        let (model, _, _) = try unopenedModel()
        model.scenePhaseChanged(.background)

        let outcome = await model.create(code: "code-du-kernel-1")

        XCTAssertEqual(outcome, .failed)
        XCTAssertFalse(model.isOpen)
    }

    func test_lastDotBeat_isCutByEverythingButTheForeground() {
        XCTAssertTrue(KernelPinPadLook.cancelsLastDotBeat(.background))
        XCTAssertTrue(KernelPinPadLook.cancelsLastDotBeat(.inactive))
        XCTAssertFalse(KernelPinPadLook.cancelsLastDotBeat(.active))
    }

    /// Le toast fermé emporte son geste : la fermeture « Réessayer » (des médias en clair) ne lui survit pas.
    func test_dismissedToast_dropsItsTapAction() {
        let toasts = FeedbackToastManager.shared
        toasts.showError(KernelKeepCopy.stoppedToast("Refusé"), tapAction: {})
        XCTAssertNotNil(toasts.onTapAction)

        toasts.dismiss()

        XCTAssertNil(toasts.onTapAction)
        XCTAssertNil(toasts.currentToast)
    }

    func test_stoppedToast_isAnErrorThatOffersToRetry() {
        let toast = KernelKeepCopy.stoppedToast("Refusé")
        XCTAssertEqual(toast.type, .error)
        XCTAssertEqual(toast.actionLabel, KernelKeepCopy.retry)
        XCTAssertTrue(toast.isTappable)
    }

    // MARK: - L'ouverture déchiffre les premières pages sous les points qui ondulent

    func test_unlock_warming_opensWithTheFirstPagesAlreadyRead() async throws {
        let (model, service, ck) = try unopenedModel()
        await service.serve(rows: [try KernelVaultModelTests.sealedRow(id: "p1", categoryKey: ck)])

        let outcome = await model.unlock(code: "code-du-kernel-1", warmsRecents: true)

        XCTAssertEqual(outcome, .opened)
        XCTAssertTrue(model.isOpen)
        XCTAssertEqual(model.entries[.image]?.map(\.id), ["p1"], "l'accueil paraît rempli, sans rien relire")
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

    func test_leave_forgetsWhatTheOpeningRead() async throws {
        let (model, service, ck) = try unopenedModel()
        await service.serve(rows: [try KernelVaultModelTests.sealedRow(id: "p1", categoryKey: ck)])
        _ = await model.unlock(code: "code-du-kernel-1", warmsRecents: true)

        model.leave()

        XCTAssertTrue(model.entries.isEmpty, "rien de déchiffré ne survit à la sortie")
    }

    func test_warmsRecents_onlyWhenTheKernelOpensToBeBrowsed() {
        XCTAssertTrue(KernelUnlockView.warmsRecents(category: nil, forKeeping: false))
        XCTAssertFalse(KernelUnlockView.warmsRecents(category: nil, forKeeping: true), "garder n'ouvre pas l'accueil")
        XCTAssertFalse(KernelUnlockView.warmsRecents(category: .video, forKeeping: false))
    }

    // MARK: - La validation est partie, sa réponse s'est perdue

    func test_keep_lostCommitAnswer_saysTheMediaMayBeKept_andItsRetryDoesNotDoubleIt() async throws {
        let (model, service) = try await openedModel()
        let (keeper, announcer, retried) = makeKeeper()
        await service.loseNextCommitResponse()

        await keeper.keep([photo("plage.jpg")], from: 0, with: model).value

        XCTAssertEqual(announcer.stops.map(\.message), [KernelKeepCopy.maybeKept])
        announcer.stops.first?.retry()
        let again = try XCTUnwrap(retried.batches.first)
        XCTAssertEqual(again.map(\.mayBeKept), [true])
        let reopened = await model.unlock(code: "code-du-kernel-1")
        XCTAssertEqual(reopened, .opened)

        await keeper.keep(again, from: 0, with: model).value

        XCTAssertEqual(announcer.keptToasts.map(\.message), [KernelKeepCopy.kept(in: .image)])
        let created = await service.created, committed = await service.committed
        XCTAssertEqual(Set(created.map(\.clientItemId)).count, 1, "le même élément, jamais un second")
        XCTAssertEqual(committed.count, 1)
    }

    /// Le toast parti, le doute reste tenu : quitter l'app le dit au lieu de l'oublier en silence.
    func test_doubtfulMedia_isNotForgottenInSilence_exceptByAnotherAccount() async throws {
        for signsOut in [false, true] {
            let (model, service) = try await openedModel()
            let center = NotificationCenter(), accounts = PassthroughSubject<String?, Never>()
            let (keeper, announcer, _) = makeKeeper(center: center, accounts: accounts)
            await service.loseNextCommitResponse()
            await keeper.keep([photo("plage.jpg")], from: 0, with: model).value
            announcer.stops = []

            if signsOut { accounts.send("compte-b") } else {
                center.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
            }

            XCTAssertEqual(announcer.refusals, signsOut ? [] : [KernelKeepCopy.unconfirmed])
        }
    }

    // MARK: - Fabrique

    @MainActor
    private final class RecordingAnnouncer: KernelKeepAnnouncing {
        nonisolated deinit {}
        var keptToasts: [FeedbackToast] = []
        var stops: [(message: String, retry: () -> Void)] = []
        var refusals: [String] = []
        func kept(_ toast: FeedbackToast) { keptToasts.append(toast) }
        func stopped(_ message: String, retry: @escaping () -> Void) { stops.append((message, retry)) }
        func refused(_ message: String) { refusals.append(message) }
        var withdrawals = 0
        func retryWithdrawn() { withdrawals += 1 }
    }

    @MainActor
    private final class RetryRecorder {
        nonisolated deinit {}
        var batches: [[KernelIncoming]] = []
    }

    private func makeKeeper(center: NotificationCenter = NotificationCenter(),
                            accounts: PassthroughSubject<String?, Never> = PassthroughSubject(),
                            released: @escaping @MainActor (KernelIncoming) -> Void = { _ in })
        -> (KernelBackgroundKeep, RecordingAnnouncer, RetryRecorder) {
        let announcer = RecordingAnnouncer()
        let retried = RetryRecorder()
        let keeper = KernelBackgroundKeep(announcer: announcer, retry: { retried.batches.append($0) }, center: center,
                                          owner: { "compte-a" }, accounts: accounts.eraseToAnyPublisher(),
                                          sessionEnding: nil, released: released)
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
