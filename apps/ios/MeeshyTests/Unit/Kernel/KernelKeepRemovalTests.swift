import Combine
import CryptoKit
import MeeshySDK
import MeeshyUI
import SwiftUI
import UIKit
import XCTest
@testable import Meeshy

/// « Ajouter au Kernel » : retirer un élément, ou le regarder avant de le garder (#26100). La vraie feuille, présentée ; seul
/// le serveur est joué.
@MainActor
final class KernelKeepRemovalTests: XCTestCase {

    // MARK: - Retirer

    func test_remove_oneOfFive_keepsTheFourOthers_andNeverSendsIt() async throws {
        let scene = try await scene(photos(5))
        XCTAssertTrue(scene.screen.says(KernelKeepCopy.mediaCount(5)))

        XCTAssertTrue(remove(2, in: scene))
        try await settle()

        XCTAssertTrue(scene.screen.says(KernelKeepCopy.mediaCount(4)))
        XCTAssertEqual(scene.closings.count, 0)
        _ = await scene.model.unlock(code: "code-du-kernel-1")
        for _ in 0..<100 where scene.announcer.toasts.isEmpty { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertEqual(scene.announcer.toasts.map(\.message), [KernelKeepCopy.kept(count: 4)])
        let sent = await scene.service.created.map(\.clientItemId)
        XCTAssertEqual(Set(sent), Set(scene.items.enumerated().filter { $0.offset != 2 }.map(\.element.clientItemId)))
        scene.screen.dismount()
    }

    func test_remove_theLast_closesTheSheet_withoutKeepingAnything_norAWord() async throws {
        let scene = try await scene(photos(2))
        XCTAssertTrue(remove(0, in: scene))
        try await settle()
        XCTAssertEqual(scene.closings.count, 0)

        XCTAssertTrue(remove(1, in: scene))
        try await settle()

        XCTAssertEqual(scene.closings.count, 1)
        XCTAssertFalse(scene.keeper.isKeeping)
        XCTAssertTrue(scene.announcer.isSilent)
        let sent = await scene.service.created.count
        XCTAssertEqual(sent, 0)
        XCTAssertNil(scene.model.lastError)
        scene.screen.dismount()
    }

    /// Un message est une seule ligne : sa croix retire le message entier et ferme.
    func test_remove_aMessage_closesTheSheet() async throws {
        let scene = try await scene([], message: try parcel("Bonjour"))
        XCTAssertTrue(scene.screen.perform(action: KernelKeepCopy.remove, on: KernelKeepLine(try XCTUnwrap(scene.message)).spoken))
        try await settle()
        XCTAssertEqual(scene.closings.count, 1)
        XCTAssertTrue(scene.announcer.isSilent)
        scene.screen.dismount()
    }

    func test_remove_whileTyping_keepsTheTypedDigits() async throws {
        let scene = try await scene(photos(5))
        for digit in ["1", "2", "3"] { XCTAssertTrue(scene.screen.activate(labeled: digit)) }
        try await settle()
        let typed = String(localized: "kernel.pin.count", defaultValue: "\(3) chiffres saisis")
        XCTAssertTrue(scene.screen.says(typed))

        XCTAssertTrue(remove(0, in: scene))
        try await settle()

        XCTAssertTrue(scene.screen.says(typed))
        XCTAssertTrue(scene.screen.says(KernelKeepCopy.mediaCount(4)))
        scene.screen.dismount()
    }

    /// Chaque touche répond, et compte UNE fois, au rythme d'une saisie rapide : avec la liste comme sans elle.
    func test_keys_eachAnswersOnce_withAndWithoutTheList() async throws {
        for withList in [true, false] {
            let scene = try await scene(photos(5))
            let alone = withList ? nil : RenderedScreen(KernelUnlockView(model: scene.model, info: scene.model.lockInfo, onCancel: {})
                .environment(\.scenePhase, .active), size: CGSize(width: 402, height: 874))
            let screen = alone ?? scene.screen
            try await settle()
            let erase = String(localized: "kernel.pin.delete", defaultValue: "Effacer")
            for round in [["2", "5", "8", "0", "1"], ["4", "0", "1", "4", "0"], ["1", "2", "3", "4", "5"], ["6", "7", "8", "9", "0"]] {
                for key in round {
                    XCTAssertTrue(screen.activate(labeled: key), "\(key) muette, liste \(withList)")
                    try await Task.sleep(for: .milliseconds(60))
                }
                XCTAssertTrue(screen.says(String(localized: "kernel.pin.count", defaultValue: "\(5) chiffres saisis")), "\(round) liste \(withList)")
                for _ in round {
                    XCTAssertTrue(screen.activate(labeled: erase))
                    try await Task.sleep(for: .milliseconds(60))
                }
                XCTAssertTrue(screen.says(String(localized: "kernel.pin.count", defaultValue: "\(0) chiffres saisis")))
            }
            alone?.dismount()
            scene.screen.dismount()
        }
    }

    /// Ce qui se garde est ce qui se lit quand le code est accepté : pendant la vérification, la liste ne change plus.
    func test_remove_whileTheCodeIsChecked_changesNothing() async throws {
        let scene = try await scene(photos(5))
        await scene.service.hold(.unlockFinish)
        let opening = Task { await scene.model.unlock(code: "code-du-kernel-1") }
        await scene.service.untilWaiting(at: .unlockFinish)
        try await settle()

        XCTAssertFalse(remove(0, in: scene))
        XCTAssertTrue(scene.screen.says(KernelKeepCopy.mediaCount(5)))

        await scene.service.release(.unlockFinish)
        _ = await opening.value
        for _ in 0..<100 where scene.announcer.toasts.isEmpty { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertEqual(scene.announcer.toasts.map(\.message), [KernelKeepCopy.kept(count: 5)])
        scene.screen.dismount()
    }

    /// Peut-être déjà gardé par un essai coupé : le retirer le dit, au lieu de l'oublier en silence.
    func test_remove_aDoubtfulMedia_saysTheDoubt() async throws {
        var items = photos(3)
        items[0].mayBeKept = true
        let scene = try await scene(items)
        XCTAssertTrue(remove(0, in: scene))
        XCTAssertEqual(scene.announcer.refusals, [KernelKeepCopy.unconfirmed])
        scene.screen.dismount()
    }

    /// La feuille se ferme pendant que le dernier point se remplit : le code ne part pas, aucun essai ne se compte.
    func test_close_whileTheLastDotFills_sendsNoCode() async throws {
        let scene = try await scene(photos(1))
        for digit in ["0", "1", "4", "7", "2", "8"] { XCTAssertTrue(scene.screen.activate(labeled: digit)) }
        XCTAssertTrue(remove(0, in: scene))
        try await settle()

        XCTAssertEqual(scene.closings.count, 1)
        let finishes = await scene.service.finishes.count
        XCTAssertEqual(finishes, 0)
        scene.screen.dismount()
    }

    // MARK: - L'aperçu

    func test_preview_aMediaIsShownFromTheDevice_andTheSheetStays() async throws {
        let note = KernelIncoming(data: Data("La recette de Mamie".utf8), name: "recette.txt", mimeType: "text/plain", category: .document)
        let scene = try await scene([note])
        XCTAssertTrue(scene.screen.perform(action: KernelKeepCopy.preview, on: KernelKeepLine(note).spoken))
        try await settle()
        XCTAssertTrue(scene.screen.says("La recette de Mamie"))
        XCTAssertEqual(scene.closings.count, 0)
        let sent = await scene.service.created.count
        XCTAssertEqual(sent, 0)
        scene.screen.dismount()
    }

    func test_preview_aMessageSaysItsText_notThatItIsKept() async throws {
        let message = try parcel("On se retrouve à la gare")
        let scene = try await scene([], message: message)
        XCTAssertTrue(scene.screen.perform(action: KernelKeepCopy.preview, on: KernelKeepLine(message).spoken))
        try await settle()
        let reading = try XCTUnwrap(message.reading)
        XCTAssertTrue(scene.screen.says(KernelKeptCopy.sentOn(KernelKeptCopy.day(reading.message.sentAt))))
        XCTAssertFalse(scene.screen.says(KernelKeptCopy.keptOn(KernelKeptCopy.day(reading.message.keptAt))))
        scene.screen.dismount()
    }

    /// Devenu à vue unique, flouté ou éphémère depuis : l'aperçu dit pourquoi, ne montre rien et ne lit aucun fichier.
    func test_preview_aProtectedMessage_revealsNothing() async throws {
        let file = CountingSource()
        let message = try parcel("Le code du portail", files: [file], recheck: { .protected })
        let scene = try await scene([], message: message)
        XCTAssertTrue(scene.screen.perform(action: KernelKeepCopy.preview, on: KernelKeepLine(message).spoken))
        try await settle()
        let reading = try XCTUnwrap(message.reading)
        XCTAssertTrue(scene.screen.says(KernelKeptCopy.refusal(.protected)))
        XCTAssertFalse(scene.screen.says(KernelKeptCopy.sentOn(KernelKeptCopy.day(reading.message.sentAt))))
        XCTAssertEqual(file.reads, 0)
        scene.screen.dismount()
    }

    /// Supprimé ou protégé pendant que l'aperçu est ouvert : son contenu disparaît, et l'aperçu dit pourquoi.
    func test_preview_aMessageGoneMeanwhile_hidesWhatItShowed() async throws {
        for refusal in [KernelKeptRefusal.gone, .protected] {
            let gate = Gate()
            let message = try parcel("Le code du portail", recheck: { gate.refusal })
            let scene = try await scene([], message: message)
            XCTAssertTrue(scene.screen.perform(action: KernelKeepCopy.preview, on: KernelKeepLine(message).spoken))
            try await settle()
            let sent = KernelKeptCopy.sentOn(KernelKeptCopy.day(try XCTUnwrap(message.reading).message.sentAt))
            XCTAssertTrue(scene.screen.says(sent))

            gate.refusal = refusal
            try await Task.sleep(for: .milliseconds(1_800))

            XCTAssertFalse(scene.screen.says(sent))
            XCTAssertTrue(scene.screen.says(KernelKeptCopy.refusal(refusal)))
            scene.screen.dismount()
        }
    }

    /// Deux vocaux identiques, chacun avec sa piste traduite : la lecture demande la piste du sien.
    func test_voice_twoThatLookTheSame_eachPlaysItsOwnTrack() async throws {
        let voice = KernelKeptPiece(mimeType: "audio/mp4", language: "fr",
                                    transcript: KernelKeptCaption(text: "Bonjour", language: "fr", translations: [.init(language: "en", text: "Hello")]))
        let tracks = [0, 1].map { KernelKeptPiece(role: KernelKeptPiece.translatedAudio, of: $0, mimeType: "audio/mpeg", language: "en") }
        for (rank, languages, wanted) in [(0, ["en"], 2), (1, ["en"], 3), (0, [], 0), (1, [], 1)] {
            let asked = Asked()
            let screen = RenderedScreen(KernelKeptVoiceView(pieces: [voice, voice] + tracks, bytes: { rank, _ in
                asked.ranks.append(rank)
                throw KernelCrypto.Failure.malformed
            }, rank: rank, languages: languages), size: CGSize(width: 402, height: 400))
            let play = MeeshyWavePlayerWords.toggleLabel(label: KernelKeptCopy.kind("audio"), isPlaying: false, locale: .current)
            XCTAssertTrue(screen.activate(labeled: play))
            try await Task.sleep(for: .milliseconds(200))
            XCTAssertEqual(asked.ranks, [wanted], "vocal \(rank), langues \(languages)")
            screen.dismount()
        }
    }

    /// Un média à vue unique ou flouté n'arrive jamais jusqu'à la feuille : le portillon de sortie refuse avant.
    func test_protectedMedia_neverReachesTheSheet() async {
        let coordinator = MediaSaveCoordinator(exitGate: .sealed, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        let request = MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/p1.jpg", attachmentId: "p1", mimeType: "image/jpeg")
        await coordinator.keepInKernel(request, source: .conversation)
        XCTAssertNil(coordinator.kernelBatch)
    }

    /// Trop lourd pour la mémoire : l'aperçu dit pourquoi, sans proposer un nouvel essai qui échouerait.
    func test_preview_aFileTooLarge_saysWhy() async throws {
        let text = KernelKeptVaultTests.message("Le film", pieces: [KernelKeptPiece(mimeType: "video/mp4", name: "film.mp4")])
        var message = try KernelKeptVaultTests.parcel()
        message.reading = KernelKeptReading(message: text, files: [CountingSource(size: KernelKeptReading.ceiling + 1)])
        let scene = try await scene([], message: message)
        let asked = await scene.screen.waitUntil { scene.screen.perform(action: KernelKeepCopy.preview, on: KernelKeepLine(message).spoken) }
        XCTAssertTrue(asked, "la ligne propose l'aperçu")
        let explained = await scene.screen.waitUntil { scene.screen.says(KernelKeepCopy.previewTooLarge) }
        XCTAssertTrue(explained, "l'aperçu dit pourquoi")
        XCTAssertTrue(scene.screen.says("film.mp4"))
        scene.screen.dismount()
    }

    /// Avant la garde, le message ne porte aucune taille : celle du vrai fichier s'affiche, jamais « Zéro ko » ; inconnue, rien.
    func test_preview_aFileSaysItsRealSize_neverZero() async throws {
        let piece = KernelKeptPiece(mimeType: "application/pdf", name: "Billet.pdf")
        for (size, shown) in [(184_320, true), (0, false)] {
            var message = try KernelKeptVaultTests.parcel()
            message.reading = KernelKeptReading(message: KernelKeptVaultTests.message("Le billet", pieces: [piece]), files: [CountingSource(size: size)])
            let scene = try await scene([], message: message)
            XCTAssertTrue(scene.screen.perform(action: KernelKeepCopy.preview, on: KernelKeepLine(message).spoken))
            try await settle()
            XCTAssertTrue(scene.screen.says("Billet.pdf"))
            XCTAssertFalse(scene.screen.says(MediaFormat.bytes(0)))
            XCTAssertEqual(scene.screen.says(MediaFormat.bytes(Int64(size))), shown)
            scene.screen.dismount()
        }
    }

    /// Deux photos sans nom sont égales avant la garde : chacune montre la sienne.
    func test_reading_twoPiecesThatLookTheSame_eachReadsItsOwnFile() async throws {
        let twin = KernelKeptPiece(mimeType: "image/jpeg")
        let reading = KernelKeptReading(message: KernelKeptVaultTests.message(pieces: [twin, twin]),
                                        files: [KernelDataSource(Data([1])), KernelDataSource(Data([2, 2]))])
        let first = try await reading.bytes(at: 0)
        let second = try await reading.bytes(at: 1)
        XCTAssertEqual([first, second], [Data([1]), Data([2, 2])])
        XCTAssertEqual([reading.size(at: 0), reading.size(at: 1), reading.size(at: 2)], [1, 2, nil])
    }

    func test_reading_aFileTooLargeForMemory_isNotLoaded() async throws {
        let file = CountingSource(size: KernelKeptReading.ceiling + 1)
        let piece = KernelKeptPiece(mimeType: "application/octet-stream", name: "a.bin")
        let reading = KernelKeptReading(message: KernelKeptVaultTests.message(pieces: [piece]), files: [file])
        do {
            _ = try await reading.bytes(at: 0)
            XCTFail("chargé")
        } catch {
            XCTAssertEqual(file.reads, 0)
        }
    }

    // MARK: - Disparaître un instant

    /// La feuille présentée pendant que « Plus… » se ferme, ou couverte par un appel, disparaît puis revient : ce qu'on
    /// garde ne se perd pas, et le code tapé ensuite le garde.
    func test_hiddenThenBack_whileStillAsked_keepsEverythingOnceOpened() async throws {
        let scene = try await scene(photos(2), isStillAsked: { true })
        try await cover(scene.screen)

        _ = await scene.model.unlock(code: "code-du-kernel-1")
        for _ in 0..<100 where scene.announcer.toasts.isEmpty { try await Task.sleep(for: .milliseconds(50)) }

        XCTAssertEqual(scene.announcer.toasts.map(\.message), [KernelKeepCopy.kept(count: 2)])
        XCTAssertEqual(scene.closings.count, 1)
        scene.screen.dismount()
    }

    /// Le Kernel ouvert quand la feuille disparaît se referme ; revenue, elle redemande le code et garde.
    func test_hiddenWhileOpen_erasesTheKeys_thenKeepsAfterTheCodeIsTypedAgain() async throws {
        let scene = try await scene(photos(1), isStillAsked: { true })
        scene.model.setupInProgress = true
        _ = await scene.model.unlock(code: "code-du-kernel-1")
        XCTAssertTrue(scene.model.isOpen)

        try await cover(scene.screen) { XCTAssertFalse(scene.model.isOpen, "les clés ne survivent pas à la feuille cachée") }
        scene.model.setupInProgress = false
        _ = await scene.model.unlock(code: "code-du-kernel-1")
        for _ in 0..<100 where scene.announcer.toasts.isEmpty { try await Task.sleep(for: .milliseconds(50)) }

        XCTAssertEqual(scene.announcer.toasts.map(\.message), [KernelKeepCopy.keptToast(in: .image).message])
        scene.screen.dismount()
    }

    /// Le vrai branchement : l'écran présente la feuille par `mediaSaveFlow` pendant que « Plus… » se ferme. Ce faux départ
    /// jetait le message, et le bon code ne gardait rien.
    func test_presentedByItsHost_whileAnotherSheetCloses_keepsEverythingOnceOpened() async throws {
        for delay in [0, 100, 300] {
            // L'hôte ne nomme aucun compte : la feuille suit celui de `KernelBackgroundKeep.activeAccounts()`, lu ici à la même source.
            let owner = AuthManager.shared.currentUser?.id
            let bench = try await bench(owner: owner)
            let host = Hosted()
            let coordinator = MediaSaveCoordinator()
            let screen = RenderedScreen(HostScreen(host: host, coordinator: coordinator, model: bench.model, keeper: bench.keeper)
                .environment(\.scenePhase, .active), size: CGSize(width: 402, height: 874))
            try await settle()
            XCTAssertTrue(screen.says(Hosted.other), "l'autre feuille est là")

            host.showsOther = false
            try await Task.sleep(for: .milliseconds(delay))
            coordinator.kernelBatch = KernelKeepBatch(items: photos(2), owner: owner)
            try await settle()
            try await settle()
            XCTAssertTrue(screen.says(KernelKeepCopy.mediaCount(2)), "la feuille est revenue, \(delay) ms")
            try await cover(screen)

            _ = await bench.model.unlock(code: "code-du-kernel-1")
            for _ in 0..<100 where bench.announcer.toasts.isEmpty { try await Task.sleep(for: .milliseconds(50)) }
            XCTAssertEqual(bench.announcer.toasts.map(\.message), [KernelKeepCopy.kept(count: 2)], "\(delay) ms")
            try await settle()
            XCTAssertNil(coordinator.kernelBatch, "gardé, la feuille se ferme d'elle-même")
            screen.dismount()
        }
    }

    // MARK: - Fabriques

    /// L'écran d'une conversation, réduit à ce qui compte : une feuille déjà ouverte et le flux de sauvegarde.
    @MainActor
    private final class Hosted: ObservableObject {
        nonisolated deinit {}
        static let other = "Plus…"
        @Published var showsOther = true
    }

    private struct HostScreen: View {
        @ObservedObject var host: Hosted
        let coordinator: MediaSaveCoordinator
        let model: KernelVaultModel
        let keeper: KernelBackgroundKeep

        var body: some View {
            Color.clear
                .sheet(isPresented: $host.showsOther) { Text(verbatim: Hosted.other) }
                .modifier(MediaSaveFlowModifier(coordinator: coordinator, kernelModel: { model }, keeper: keeper))
        }
    }

    /// Couvre la feuille d'un plein écran, comme un appel, puis la découvre.
    private func cover(_ screen: RenderedScreen, during: @MainActor () -> Void = {}) async throws {
        var top = try XCTUnwrap(screen.root.window?.rootViewController)
        while let presented = top.presentedViewController { top = presented }
        let call = UIViewController()
        call.modalPresentationStyle = .fullScreen
        top.present(call, animated: false)
        try await settle()
        during()
        call.dismiss(animated: false)
        try await settle()
    }

    private struct Scene {
        let screen: RenderedScreen
        let model: KernelVaultModel
        let service: MockKernelService
        let keeper: KernelBackgroundKeep
        let announcer: Announcer
        let closings: Closings
        let items: [KernelIncoming]
        let message: KernelKeptParcel?
    }

    @MainActor
    private final class Gate {
        nonisolated deinit {}
        var refusal: KernelKeptRefusal?
    }

    @MainActor
    private final class Asked {
        nonisolated deinit {}
        var ranks: [Int] = []
    }

    @MainActor
    private final class Closings {
        nonisolated deinit {}
        var count = 0
    }

    @MainActor
    private final class Announcer: KernelKeepAnnouncing {
        nonisolated deinit {}
        var toasts: [FeedbackToast] = []
        var stops: [String] = []
        var refusals: [String] = []
        var isSilent: Bool { toasts.isEmpty && stops.isEmpty && refusals.isEmpty }
        func adding() {}
        func kept(_ toast: FeedbackToast) { toasts.append(toast) }
        func stopped(_ message: String, retry: @escaping () -> Void) { stops.append(message) }
        func refused(_ message: String) { refusals.append(message) }
        func retryWithdrawn() {}
    }

    private nonisolated final class CountingSource: KernelPlainSource, @unchecked Sendable {
        let size: Int
        private(set) var reads = 0
        init(size: Int = 4) { self.size = size }
        func read(offset: Int, length: Int) throws -> Data {
            reads += 1
            return Data(count: length)
        }
    }

    /// Chacune son contenu : deux photos aux mêmes octets sont le même objet, et le Kernel n’en garde qu’une.
    private func photos(_ count: Int) -> [KernelIncoming] {
        (1...count).map { KernelIncoming(data: Data(repeating: UInt8($0), count: 32), name: "plage-\($0).jpg", mimeType: "image/jpeg", category: .image, source: "conversation") }
    }

    private func parcel(_ text: String, files: [CountingSource] = [], recheck: @escaping @MainActor () async -> KernelKeptRefusal? = { nil }) throws -> KernelKeptParcel {
        let message = KernelKeptVaultTests.message(text)
        var parcel = try KernelKeptVaultTests.parcel(message, recheck: recheck)
        parcel.reading = KernelKeptReading(message: message, files: files)
        return parcel
    }

    @discardableResult
    private func remove(_ rank: Int, in scene: Scene) -> Bool {
        scene.screen.perform(action: KernelKeepCopy.remove, on: KernelKeepLine(scene.items[rank]).spoken)
    }

    private func settle() async throws { try await Task.sleep(for: .milliseconds(900)) }

    /// Un Kernel joué, et la garde qui dit sa fin.
    private struct Bench {
        let model: KernelVaultModel
        let service: MockKernelService
        let keeper: KernelBackgroundKeep
        let announcer: Announcer
        let accounts: AnyPublisher<String?, Never>
    }

    private func bench(owner: String? = "compte-a") async throws -> Bench {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let grant = try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey(), categoryKey: KernelCrypto.randomKey())
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3), grant: grant)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     thumbnails: KernelThumbnailCache(), backgroundTasks: RecordingBackgroundTasks(),
                                     keptAvailability: KernelKeptVaultTests.availability())
        await model.refresh()
        let announcer = Announcer()
        let accounts = Empty<String?, Never>(completeImmediately: false).eraseToAnyPublisher()
        let keeper = KernelBackgroundKeep(announcer: announcer, retry: { _ in }, center: NotificationCenter(), owner: { owner },
                                          accounts: accounts, sessionEnding: nil)
        return Bench(model: model, service: service, keeper: keeper, announcer: announcer, accounts: accounts)
    }

    private func scene(_ items: [KernelIncoming], message: KernelKeptParcel? = nil, isStillAsked: @escaping @MainActor () -> Bool = { false }) async throws -> Scene {
        let bench = try await bench(), closings = Closings()
        let sheet = KernelKeepSheet(batch: KernelKeepBatch(items: items, message: message, owner: "compte-a"), model: bench.model, accounts: bench.accounts,
                                    keeper: bench.keeper, onClose: { closings.count += 1 }, isStillAsked: isStillAsked)
        let screen = RenderedScreen(Color.clear.sheet(isPresented: .constant(true)) { sheet }.environment(\.scenePhase, .active),
                                    size: CGSize(width: 402, height: 874))
        try await Task.sleep(for: .milliseconds(1_200))
        return Scene(screen: screen, model: bench.model, service: bench.service, keeper: bench.keeper, announcer: bench.announcer, closings: closings, items: items, message: message)
    }
}
