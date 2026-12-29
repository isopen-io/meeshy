import MeeshySDK
import XCTest
@testable import Meeshy

/// **Toucher une notification mène au FIL, même quand la conversation est rangée dans le Kernel** (#26802, directive porteur
/// du 2026-12-29). Le routeur demande le Kernel pour ce chat ; le Kernel ouvert — son code, s'il est fermé — remet aussitôt
/// l'ouverture demandée, avec tout ce qu'elle portait. Refermé sans être ouvert, il n'ouvre rien et rien ne reste armé.
@MainActor
final class KernelConversationRequestTests: XCTestCase {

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
            isProtectedDataAvailable: { true }, hasKernel: { true }, notificationCenter: NotificationCenter()
        )
        locks.setLock(conversationId: chat, pin: "1234")
        XCTAssertTrue(locks.moveToKernel(chat))
        return locks
    }

    /// Ce que le routeur a demandé au Kernel. La feuille est seule à tenir la demande : ici, c'est ce témoin.
    @MainActor private final class Kernel {
        nonisolated deinit {}
        var requests: [KernelConversationRequest] = []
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

    // MARK: - Le Kernel ouvert pour lui-même

    /// Sans demande, le Kernel ouvert montre son accueil : il ne se referme pas tout seul.
    func test_aKernelOpenedForItself_staysOpen() {
        let kernel = Kernel(makeLocks())

        kernel.unlock()

        XCTAssertEqual(kernel.steps, [])
    }

    /// La demande atteint la feuille : sans elle, le Kernel s'ouvrirait sur ses chats et la notification s'arrêterait là.
    func test_thePresenter_handsTheRequestToItsSheet() {
        var received: [KernelConversationRequest?] = []
        let presenter = KernelOpenPresenter(presentsSheet: { received.append($0) })
        let request = KernelConversationRequest(conversationId: chat) {}

        presenter.open(on: .chats, for: request)
        presenter.open(on: .chats)

        XCTAssertEqual(received.count, 2)
        XCTAssertTrue(received.first.flatMap { $0 } === request)
        XCTAssertNil(received.last.flatMap { $0 })
    }

    /// La racine du Kernel sert la demande dès qu'elle est ouverte, et quand le Kernel n'existe plus.
    func test_sources_theKernelRootServesTheRequest() throws {
        let root = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Kernel/KernelRootView.swift"))
        XCTAssertTrue(root.contains("adaptiveOnChange(of: model.isOpen, initial: true) { _, isOpen in if isOpen { openAskedChat() } }"))
        XCTAssertTrue(root.contains("ConversationLockManager.shared.releaseKernelConversations()\n                openAskedChat()"))
        let presenter = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Kernel/KernelSettingsEntry.swift"))
        XCTAssertTrue(presenter.contains(".environment(\\.kernelConversationRequest, request)"))
    }
}
