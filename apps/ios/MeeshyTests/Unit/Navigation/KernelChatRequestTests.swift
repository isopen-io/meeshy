import MeeshySDK
import SwiftUI
import XCTest
@testable import Meeshy

/// **Toucher une notification mène au FIL, même quand la conversation est rangée dans le Kernel** (#26802, directive porteur
/// du 2026-12-29). Le routeur demande le Kernel pour ce chat ; le Kernel ouvert — son code, s'il est fermé — remet aussitôt
/// l'ouverture demandée, avec tout ce qu'elle portait. Refermé sans être ouvert, il n'ouvre rien et rien ne reste armé.
@MainActor
final class KernelChatRequestTests: XCTestCase {

    private let chat = "0000000000000000000000d1"
    private let other = "0000000000000000000000d2"

    private func conversation(_ id: String) -> Conversation {
        Conversation(id: id, identifier: id, type: .group, title: "Rangée", lastMessageAt: Date(), createdAt: Date(), updatedAt: Date())
    }

    /// Un vrai verrou : `chat` est à code, puis rangé dans le Kernel.
    private func makeLocks() -> ConversationLockManager {
        let locks = ConversationLockManager(
            vault: InMemoryConversationLockVault(), defaults: UserDefaults(suiteName: "kernel-request-\(UUID().uuidString)")!,
            biometrics: StubBiometricUnlocker(), iterations: 1_000, purgeDeliveredBanners: { _ in },
            isProtectedDataAvailable: { true }, hasKernel: { true }, notificationCenter: NotificationCenter(),
            knownAccounts: { ["alice"] }, account: { "alice" }
        )
        locks.setLock(conversationId: chat, pin: "1234")
        XCTAssertTrue(locks.moveToKernel(chat))
        return locks
    }

    /// Ce que le routeur a demandé au Kernel. La feuille est seule à tenir la demande : ici, c'est ce témoin.
    @MainActor private final class Kernel {
        nonisolated deinit {}
        var requests: [KernelChatRequest] = []
        private(set) var steps: [String] = []
        let locks: ConversationLockManager

        init(_ locks: ConversationLockManager) { self.locks = locks }

        /// Le code du Kernel est juste : il s'ouvre, et sert ce qu'on lui demandait.
        func unlock() {
            KernelChatOpening(admit: { self.steps.append("admit"); self.locks.admitFromKernel($0) },
                              leaveKernel: { self.steps.append("leave") },
                              closeHost: { self.steps.append("close") }).serve(requests.last)
        }
    }

    private func makeSUT(registry: PresentedSurfaceRegistry = PresentedSurfaceRegistry()) -> (Router, Kernel) {
        let kernel = Kernel(makeLocks())
        let router = Router(surfaces: registry, locks: kernel.locks, opensInKernel: { kernel.requests.append($0) },
                            surfaceHandoff: .milliseconds(40))
        return (router, kernel)
    }

    private func openedId(_ router: Router) -> String? {
        guard case .conversation(let conversation) = router.path.last else { return nil }
        return conversation.id
    }

    // MARK: - La demande

    func test_navigateToConversation_aChatInTheKernel_asksTheKernelForIt_andNotItsOwnCode() {
        let (router, kernel) = makeSUT()

        router.navigateToConversation(conversation(chat), highlightMessageId: "m1")

        XCTAssertEqual(kernel.requests.map(\.conversationId), [chat])
        XCTAssertNil(openedId(router), "rien ne s'ouvre avant le code du Kernel")
        XCTAssertNil(router.pendingLockedOpening, "la feuille du code du chat ne se pose pas sous le Kernel")
        XCTAssertNil(router.pendingHighlightMessageId)
    }

    /// Le Kernel est ouvert : le fil, sur le message visé — jamais la liste des chats rangés.
    func test_theKernelOpens_theThreadOpensOnTheMessage() {
        let (router, kernel) = makeSUT()
        router.navigateToConversation(conversation(chat), highlightMessageId: "m1")

        kernel.unlock()

        XCTAssertEqual(openedId(router), chat)
        XCTAssertEqual(router.pendingHighlightMessageId, "m1")
        XCTAssertEqual(router.pendingHighlightConversationId, chat)
        XCTAssertEqual(kernel.steps, ["admit", "leave", "close"], "le Kernel se referme avant que le fil ne s'ouvre")
        XCTAssertEqual(kernel.requests.count, 1, "le Kernel ne se redemande pas")
    }

    /// Notification, lien profond, Siri : tout ce qui s'ouvre par identifiant.
    func test_openById_fromANotification_reachesTheThread() {
        let (router, kernel) = makeSUT()
        let known = conversation(chat)
        RootConversationOpener(router: router, knownConversations: { [known] })
            .navigateToConversationById(chat, highlightMessageId: "m9")

        kernel.unlock()

        XCTAssertEqual(openedId(router), chat)
        XCTAssertEqual(router.pendingHighlightMessageId, "m9")
    }

    /// iPad deux colonnes : la conversation arrive dans la colonne de détail, une fois le Kernel ouvert seulement.
    func test_onTablet_theThreadReachesTheDetailColumn_onlyOnceTheKernelIsOpen() {
        let (router, kernel) = makeSUT()
        var placed: [Route] = []
        router.onRouteRequested = { placed.append($0); return true }

        router.navigateToConversation(conversation(chat))
        XCTAssertTrue(placed.isEmpty)

        kernel.unlock()
        guard case .conversation(let shown) = placed.last else { return XCTFail("aucune conversation posée") }
        XCTAssertEqual(shown.id, chat)
    }

    /// La réponse à une story, la caméra d'une ligne d'ami : ce que l'appelant avait armé arrive avec le fil.
    func test_whatTheCallerHadArmed_waitsForTheKernel_andArrivesWithTheThread() {
        let (router, kernel) = makeSUT()
        router.pendingReplyContext = .status(statusId: "s1", authorId: "u1", authorName: "Lina", emoji: "🌊", content: nil)
        router.pendingComposerDoor = ConversationComposerDoorRequest(conversationId: chat, door: .camera)

        router.navigateToConversation(conversation(chat))
        XCTAssertNil(router.pendingReplyContext)
        XCTAssertNil(router.pendingComposerDoor)

        kernel.unlock()
        XCTAssertEqual(router.pendingReplyContext?.authorId, "u1")
        XCTAssertEqual(router.consumePendingComposerDoor(for: chat), .camera)
    }

    // MARK: - Ce qui n'ouvre rien

    /// Le Kernel refermé sans son code : rien ne s'ouvre, et la prochaine conversation ne reçoit rien de celle-ci.
    func test_theKernelIsClosedWithoutItsCode_nothingOpens_andNothingStaysArmed() {
        let (router, kernel) = makeSUT()
        router.pendingReplyContext = .status(statusId: "s1", authorId: "u1", authorName: "Lina", emoji: "🌊", content: nil)
        router.navigateToConversation(conversation(chat), highlightMessageId: "m1")
        kernel.requests.removeAll()

        router.navigateToConversation(conversation(other))

        XCTAssertEqual(openedId(router), other)
        XCTAssertNil(router.pendingReplyContext)
        XCTAssertNil(router.pendingHighlightMessageId)
    }

    /// Le Kernel n'existe plus : le chat est redevenu un chat protégé, il redemande SON code et ne reste pas introuvable.
    func test_theKernelIsGone_theChatAsksForItsOwnCode() {
        let (router, kernel) = makeSUT()
        router.navigateToConversation(conversation(chat), highlightMessageId: "m1")
        kernel.locks.releaseKernelConversations()

        kernel.unlock()

        XCTAssertNil(openedId(router))
        XCTAssertEqual(router.pendingLockedOpening?.conversation.id, chat)

        XCTAssertEqual(kernel.locks.attemptLock(conversationId: chat, pin: "1234"), .granted)
        router.resumeLockedOpening()
        XCTAssertEqual(openedId(router), chat)
        XCTAssertEqual(router.pendingHighlightMessageId, "m1")
    }

    /// Une demande vaut une fois : rouvrir le Kernel ensuite ne ramène pas au chat, et le chat redemande le Kernel.
    func test_aRequest_isServedOnce() {
        let (router, kernel) = makeSUT()
        router.navigateToConversation(conversation(chat))
        kernel.unlock()
        router.path = []

        kernel.unlock()
        XCTAssertNil(openedId(router))
        XCTAssertEqual(kernel.steps, ["admit", "leave", "close"])

        router.navigateToConversation(conversation(chat))
        XCTAssertNil(openedId(router), "le laissez-passer du Kernel a servi deux fois")
        XCTAssertEqual(kernel.requests.count, 2)
    }

    /// Une feuille est ouverte quand la notification est touchée : le Kernel ne se présente pas sur elle, elle l'emporterait.
    func test_underASheet_theKernelIsAskedOnceTheSheetHasLeft() async throws {
        let registry = PresentedSurfaceRegistry()
        let (router, kernel) = makeSUT(registry: registry)
        let sheet = registry.declare(.sheet, answer: { .closes }, close: {})

        router.navigateToConversation(conversation(chat))
        XCTAssertTrue(kernel.requests.isEmpty)

        registry.retire(sheet)
        for _ in 0..<100 where kernel.requests.isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(kernel.requests.map(\.conversationId), [chat])
    }

    /// Le code d'une autre conversation est demandé quand la notification du chat rangé est touchée : cette feuille part, et
    /// son code n'ouvre plus rien. Restée là, elle se retrouvait devant le fil.
    func test_overAnotherChatsCode_thatSheetLeaves_beforeTheKernelIsAsked() async throws {
        let (router, kernel) = makeSUT()
        kernel.locks.setLock(conversationId: other, pin: "4321")
        router.navigateToConversation(conversation(other))
        XCTAssertEqual(router.pendingLockedOpening?.conversation.id, other)

        router.navigateToConversation(conversation(chat))

        XCTAssertNil(router.pendingLockedOpening)
        XCTAssertTrue(kernel.requests.isEmpty, "le Kernel se présente sur la feuille qui part")
        for _ in 0..<100 where kernel.requests.isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        kernel.unlock()
        XCTAssertEqual(openedId(router), chat)
        XCTAssertNil(router.pendingLockedOpening)
    }

    /// La fenêtre a changé de racine pendant que le code se tapait : la nouvelle reçoit le chat, et l'admission du Kernel sert
    /// à elle au lieu de rester valable pour l'ouverture suivante.
    func test_theRootWasReplacedMeanwhile_theChatIsHandedToTheNewOne() async {
        let kernel = Kernel(makeLocks())
        weak var replaced: Router?
        do {
            let router = Router(surfaces: PresentedSurfaceRegistry(), locks: kernel.locks, opensInKernel: { kernel.requests.append($0) })
            router.navigateToConversation(conversation(chat))
            replaced = router
        }
        XCTAssertNil(replaced)
        let expected = chat
        let relayed = expectation(forNotification: .meeshyNavigateToConversation, object: nil) { $0.object as? String == expected }

        kernel.unlock()

        await fulfillment(of: [relayed], timeout: 2)
    }

    // MARK: - Le Kernel ouvert pour lui-même

    /// Sans demande, le Kernel ouvert montre son accueil : il ne se referme pas tout seul.
    func test_aKernelOpenedForItself_staysOpen() {
        let kernel = Kernel(makeLocks())

        kernel.unlock()

        XCTAssertEqual(kernel.steps, [])
    }

    /// La demande atteint la feuille : sans elle, le Kernel s'ouvrirait sur ses chats et la notification s'arrêterait là.
    func test_thePresenter_handsTheRequestToItsSheet() {
        var received: [KernelChatRequest?] = []
        let presenter = KernelOpenPresenter(presentsSheet: { received.append($0) })
        let request = KernelChatRequest(conversationId: chat) {}

        presenter.open(on: .chats, for: request)
        presenter.open(on: .chats)

        XCTAssertEqual(received.count, 2)
        XCTAssertTrue(received.first.flatMap { $0 } === request)
        XCTAssertNil(received.last.flatMap { $0 })
    }

    /// Ce que la feuille UIKit reçoit, sans la monter : la demande doit être dans son environnement.
    func test_sources_thePresenterPutsTheRequestInTheSheet() throws {
        let presenter = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Kernel/KernelSettingsEntry.swift"))
        XCTAssertTrue(presenter.contains(".environment(\\.kernelChatRequest, request)"))
    }

    // MARK: - L'écran du Kernel

    func test_theKernelScreen_open_handsOverTheChat_andCloses() async throws {
        let exportKey = Data(repeating: 1, count: 64)
        let grant = try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey())
        let model = KernelVaultModel(service: MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3), grant: grant),
                                     opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()), backgroundTasks: RecordingBackgroundTasks())
        await model.refresh()
        let outcome = await model.unlock(code: "code-du-kernel-1")
        XCTAssertEqual(outcome, .opened)

        let shown = try await show(model)

        XCTAssertEqual(shown.openings, 1)
        XCTAssertEqual(shown.departures, 1, "le Kernel ne reste pas devant le fil")
    }

    /// Fermé, il attend son code : rien ne s'ouvre avant.
    func test_theKernelScreen_locked_keepsTheChat() async throws {
        let model = await makeModel(status: try KernelVaultModelTests.status(failures: 0, before: 3))

        let shown = try await show(model, patience: 15)

        XCTAssertEqual(shown.openings, 0)
        XCTAssertEqual(shown.departures, 0)
    }

    /// Jamais créé, ou absent de ce serveur : le Kernel ne s'ouvrira pas, le chat part redemander son propre code.
    func test_theKernelScreen_withoutAKernel_handsOverTheChat() async throws {
        let neverCreated = await makeModel(status: try KernelKeptVaultTests.bareStatus("NONE", keeps: false))
        let notServed = await makeModel(status: try KernelVaultModelTests.status(failures: 0, before: 3), failing: KernelServiceError.unavailable)
        XCTAssertEqual(notServed.phase, .unavailable)

        for model in [neverCreated, notServed] {
            let shown = try await show(model)
            XCTAssertEqual(shown.openings, 1, "\(model.phase)")
        }
    }

    /// Une panne passagère laisse le chat dans le Kernel : il ne part pas, et l'écran offre de réessayer.
    func test_handsOver_aPassingFailure_keepsTheChat() {
        XCTAssertFalse(KernelChatOpening.handsOver(phase: .unavailable, keepsChat: true))
        XCTAssertTrue(KernelChatOpening.handsOver(phase: .unavailable, keepsChat: false))
        XCTAssertTrue(KernelChatOpening.handsOver(phase: .open, keepsChat: true))
        for phase in [KernelPhase.loading, .intro, .destroyed(at: nil, cause: .request), .failed("panne")] {
            XCTAssertFalse(KernelChatOpening.handsOver(phase: phase, keepsChat: true), "\(phase)")
        }
    }

    func test_theKernelScreen_unavailable_offersToTryAgain() async throws {
        let model = await makeModel(status: try KernelVaultModelTests.status(failures: 0, before: 3), failing: KernelServiceError.unavailable)
        let screen = RenderedScreen(KernelRootView(model: model, onLeave: {}).environment(\.scenePhase, .active))
        defer { screen.dismount() }
        let retry = String(localized: "kernel.retry", defaultValue: "Réessayer")
        for _ in 0..<100 where !screen.says(retry) { try await Task.sleep(for: .milliseconds(20)) }

        XCTAssertTrue(screen.says(retry), "\(screen.labels)")
    }

    private func makeModel(status: KernelStatus, failing error: KernelServiceError? = nil) async -> KernelVaultModel {
        let service = MockKernelService(status: status)
        if let error { await service.failStatusReads(with: error) }
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(), backgroundTasks: RecordingBackgroundTasks())
        await model.refresh()
        return model
    }

    /// Le vrai écran du Kernel, monté pour ce chat : combien de fois il l'a remis, combien de fois il s'est refermé.
    private func show(_ model: KernelVaultModel, patience: Int = 100) async throws -> (openings: Int, departures: Int) {
        var openings = 0
        var departures = 0
        let request = KernelChatRequest(conversationId: chat) { openings += 1 }
        let screen = RenderedScreen(KernelRootView(model: model, onLeave: { departures += 1 })
            .environment(\.kernelChatRequest, request).environment(\.scenePhase, .active))
        defer { screen.dismount() }
        for _ in 0..<patience where openings == 0 { try await Task.sleep(for: .milliseconds(20)) }
        return (openings, departures)
    }
}
