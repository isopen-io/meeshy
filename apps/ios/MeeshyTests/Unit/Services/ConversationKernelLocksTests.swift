import XCTest
@testable import Meeshy

/// Un chat protégé rangé dans le Kernel (#26777) : il garde son code, quitte les chats protégés, et ne s'ouvre que depuis le
/// Kernel. Le trousseau de cet appareil en tient la liste ; sans Kernel, les chats redeviennent protégés.
@MainActor
final class ConversationKernelLocksTests: XCTestCase {

    private let chat = "0000000000000000000000e1"
    private let other = "0000000000000000000000e2"

    private final class Capability {
        var hasKernel = true
        var account: String? = "alice"
    }

    /// Un miroir ABSENT, comme à la première installation : la liste des codes est alors connue, vide. Sans fichier du tout,
    /// elle serait illisible, et tout chat se tiendrait pour protégé.
    private func makeSUT(vault: InMemoryConversationLockVault = InMemoryConversationLockVault(), defaults: UserDefaults? = nil,
                         capability: Capability? = nil, purge: @escaping @MainActor (String) -> Void = { _ in },
                         isProtectedDataAvailable: Bool = true, container: URL? = nil) -> ConversationLockManager {
        let capability = capability ?? Capability()
        let mirror = ConversationLockMirror(container: container ?? makeContainer(), sharedDefaults: nil)
        return ConversationLockManager(vault: vault, defaults: defaults ?? UserDefaults(suiteName: "kernel-locks-\(UUID().uuidString)")!,
                                       biometrics: StubBiometricUnlocker(), iterations: 1_000, mirror: mirror, purgeDeliveredBanners: purge,
                                       isProtectedDataAvailable: { isProtectedDataAvailable }, hasKernel: { capability.hasKernel },
                                       notificationCenter: NotificationCenter(), knownAccounts: { ["alice", "bob"] },
                                       account: { capability.account })
    }

    private func makeContainer() -> URL {
        let container = FileManager.default.temporaryDirectory.appendingPathComponent("kernel-locks-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: container, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: container) }
        return container
    }

    private func protect(_ ids: String..., in sut: ConversationLockManager) {
        ids.forEach { sut.setLock(conversationId: $0, pin: "1234") }
    }

    func test_moveToKernel_aProtectedChat_leavesTheProtectedOnes_andStaysMasked() {
        let sut = makeSUT()
        protect(chat, other, in: sut)

        XCTAssertTrue(sut.moveToKernel(chat))

        XCTAssertEqual(sut.kernelConversationIds, [chat])
        XCTAssertEqual(sut.protectedConversationIds, [other])
        XCTAssertTrue(sut.isLocked(chat), "rangé, il garde son code : tout ce qui masque un contenu protégé le masque encore")
        XCTAssertTrue(sut.opensThroughKernel(chat))
        XCTAssertFalse(sut.opensThroughKernel(other))
    }

    // MARK: - Son code d'abord (#26897)

    func test_moveToKernelBehindCode_withoutTheCode_movesNothing() {
        let sut = makeSUT()
        protect(chat, in: sut)

        XCTAssertFalse(sut.moveToKernelBehindCode(chat))
        guard case .rejected = sut.attemptLock(conversationId: chat, pin: "0000") else { return XCTFail("le code est faux") }
        XCTAssertFalse(sut.moveToKernelBehindCode(chat))

        XCTAssertEqual(sut.protectedConversationIds, [chat])
        XCTAssertTrue(sut.kernelConversationIds.isEmpty)
    }

    func test_moveToKernelBehindCode_withTheCode_movesTheChat_andOnlyThatOne() {
        let sut = makeSUT()
        protect(chat, other, in: sut)
        XCTAssertEqual(sut.attemptLock(conversationId: chat, pin: "1234"), .granted)

        XCTAssertFalse(sut.moveToKernelBehindCode(other), "le code d'un chat n'en range pas un autre")
        XCTAssertTrue(sut.moveToKernelBehindCode(chat))

        XCTAssertEqual(sut.kernelConversationIds, [chat])
        XCTAssertFalse(sut.admitsOpening(chat), "le code a servi au rangement : il n'ouvre plus rien")
    }

    func test_moveToKernelBehindCode_aCodeServesOnce() {
        let sut = makeSUT()
        protect(chat, in: sut)
        XCTAssertEqual(sut.attemptLock(conversationId: chat, pin: "1234"), .granted)
        XCTAssertTrue(sut.moveToKernelBehindCode(chat))
        XCTAssertTrue(sut.removeFromKernel(chat))

        XCTAssertFalse(sut.moveToKernelBehindCode(chat))
        XCTAssertEqual(sut.protectedConversationIds, [chat])
    }

    func test_moveToKernel_aChatWithoutACode_isRefused() {
        let sut = makeSUT()

        XCTAssertFalse(sut.moveToKernel(chat))
        XCTAssertTrue(sut.kernelConversationIds.isEmpty)
    }

    /// Un trousseau qui refuse l'écriture : le chat n'est pas annoncé rangé alors qu'il ne le serait plus au lancement suivant.
    func test_moveToKernel_whenTheVaultRefuses_movesNothing() {
        let vault = InMemoryConversationLockVault()
        let sut = makeSUT(vault: vault)
        protect(chat, in: sut)
        vault.refusesWrites = true

        XCTAssertFalse(sut.moveToKernel(chat))
        XCTAssertEqual(sut.protectedConversationIds, [chat])
    }

    func test_moveToKernel_forgetsAnOpeningAlreadyGranted_andClearsItsBanners() {
        var purged: [String] = []
        let sut = makeSUT(purge: { purged.append($0) })
        protect(chat, in: sut)
        guard case .granted = sut.attemptLock(conversationId: chat, pin: "1234") else { return XCTFail("le code est le bon") }
        purged = []

        sut.moveToKernel(chat)

        XCTAssertFalse(sut.admitsOpening(chat), "le code tapé avant de le ranger ne l'ouvre plus")
        XCTAssertEqual(purged, [chat])
    }

    func test_theKeptChats_surviveARelaunch() {
        let vault = InMemoryConversationLockVault(), defaults = UserDefaults(suiteName: "kernel-locks-\(UUID().uuidString)")!
        let first = makeSUT(vault: vault, defaults: defaults)
        protect(chat, in: first)
        first.moveToKernel(chat)

        XCTAssertEqual(makeSUT(vault: vault, defaults: defaults).kernelConversationIds, [chat])
    }

    func test_admitFromKernel_isWorthOneOpening() {
        let sut = makeSUT()
        protect(chat, other, in: sut)
        sut.moveToKernel(chat)

        sut.admitFromKernel(chat)
        sut.admitFromKernel(other)

        XCTAssertTrue(sut.admitsOpening(chat))
        XCTAssertFalse(sut.admitsOpening(chat), "la suivante repasse par le Kernel")
        XCTAssertFalse(sut.admitsOpening(other), "le Kernel n'ouvre que ce qu'il garde")
    }

    func test_removeFromKernel_givesTheChatBackToTheProtectedOnes_withItsCode() {
        let sut = makeSUT()
        protect(chat, in: sut)
        sut.moveToKernel(chat)

        XCTAssertTrue(sut.removeFromKernel(chat))

        XCTAssertEqual(sut.protectedConversationIds, [chat])
        XCTAssertTrue(sut.verifyLock(conversationId: chat, pin: "1234"))
    }

    func test_removingItsCode_takesTheChatOutOfTheKernelToo() {
        let sut = makeSUT()
        protect(chat, in: sut)
        sut.moveToKernel(chat)

        sut.removeLock(conversationId: chat)
        protect(chat, in: sut)

        XCTAssertTrue(sut.kernelConversationIds.isEmpty, "protégé de nouveau, il n'est pas rangé à l'insu de la personne")
    }

    /// « Déverrouiller tout » demande le code maître : il n'ouvre pas le Kernel, qui a le sien.
    func test_removeLocksOutsideKernel_leavesTheKeptChats() {
        let sut = makeSUT()
        protect(chat, other, in: sut)
        sut.moveToKernel(chat)

        sut.removeLocksOutsideKernel()

        XCTAssertFalse(sut.isLocked(other))
        XCTAssertEqual(sut.kernelConversationIds, [chat])
    }

    func test_releaseKernelConversations_makesThemProtectedAgain() {
        let sut = makeSUT()
        protect(chat, other, in: sut)
        sut.moveToKernel(chat)

        sut.releaseKernelConversations()

        XCTAssertEqual(sut.protectedConversationIds, [chat, other])
    }

    /// Une version de l'app, ou un serveur, sans Kernel : le chat serait introuvable. Il se retrouve avec les protégés.
    func test_withoutAKernel_theKeptChatsAreProtectedOnes_andComeBackWithIt() {
        let capability = Capability()
        let sut = makeSUT(capability: capability)
        protect(chat, in: sut)
        sut.moveToKernel(chat)

        capability.hasKernel = false
        XCTAssertEqual(sut.protectedConversationIds, [chat])
        XCTAssertFalse(sut.opensThroughKernel(chat))
        XCTAssertFalse(sut.moveToKernel(chat))

        capability.hasKernel = true
        XCTAssertEqual(sut.kernelConversationIds, [chat])
    }

    // MARK: - Deux comptes sur le même appareil (#20764)

    /// Un groupe que les deux comptes ont protégé et rangé : ce que Bob en fait ne change rien chez Alice.
    func test_whatBobDoesWithItsKernel_neverMovesWhatAliceKeeps() {
        let capability = Capability()
        let sut = makeSUT(capability: capability)
        protect(chat, in: sut)
        XCTAssertTrue(sut.moveToKernel(chat))
        let chat = self.chat

        let gestures: [(ConversationLockManager) -> Void] = [
            { $0.removeFromKernel(chat) }, { $0.releaseKernelConversations() }, { $0.removeLock(conversationId: chat) },
            { $0.removeLocksOutsideKernel() }, { $0.removeAllLocks() },
        ]
        for gesture in gestures {
            capability.account = "bob"
            protect(chat, in: sut)
            XCTAssertTrue(sut.moveToKernel(chat))
            gesture(sut)
            capability.account = "alice"
            XCTAssertTrue(sut.isInKernel(chat))
            XCTAssertTrue(sut.isLocked(chat))
        }
    }

    /// Le serveur du second compte ne connaît pas le Kernel : celui du premier n'en perd rien.
    func test_removeLocksOutsideKernel_onAServerWithoutKernel_leavesWhatAnotherAccountKeeps() {
        let capability = Capability()
        let sut = makeSUT(capability: capability)
        protect(chat, in: sut)
        sut.moveToKernel(chat)

        capability.account = "bob"
        capability.hasKernel = false
        protect(chat, other, in: sut)
        sut.removeLocksOutsideKernel()
        XCTAssertTrue(sut.contentLockedConversationIds.isEmpty)

        capability.account = "alice"
        capability.hasKernel = true
        XCTAssertTrue(sut.isInKernel(chat))
    }

    func test_whileNobodyIsConnected_everyKeptChatStaysKept() {
        let capability = Capability()
        let sut = makeSUT(capability: capability)
        protect(chat, in: sut)
        sut.moveToKernel(chat)

        capability.account = nil

        XCTAssertTrue(sut.mayBeInKernel(chat))
    }

    // MARK: - Ce qu'un autre écran a le droit de nommer (#26800)

    /// Le partage et le widget écrivent des noms hors de l'app : la liste des codes connue par son miroir, le trousseau
    /// scellé, tout chat à code en est tenu dehors.
    func test_possibleKernelConversationIds_whileTheVaultIsSealed_isEveryProtectedChat() {
        let vault = InMemoryConversationLockVault(), container = makeContainer()
        let first = makeSUT(vault: vault, container: container)
        protect(chat, other, in: first)
        first.moveToKernel(chat)
        XCTAssertEqual(first.possibleKernelConversationIds, [chat])

        vault.sealed = true
        XCTAssertEqual(makeSUT(vault: vault, isProtectedDataAvailable: false, container: container).possibleKernelConversationIds, [chat, other])
    }

    func test_mayBeInKernel_isTrueForAKeptChat_andOnlyForIt() {
        let sut = makeSUT()
        protect(chat, other, in: sut)
        sut.moveToKernel(chat)

        XCTAssertTrue(sut.mayBeInKernel(chat))
        XCTAssertFalse(sut.mayBeInKernel(other), "un simple chat à code garde son nom")
        XCTAssertFalse(sut.mayBeInKernel("0000000000000000000000e3"), "un chat ordinaire aussi")
    }

    /// Un appel peut sonner avant que le trousseau ne s'ouvre : lequel des chats à code est rangé ne se sait pas encore.
    func test_mayBeInKernel_whileTheVaultIsSealed_silencesEveryProtectedChat() {
        let vault = InMemoryConversationLockVault(), defaults = UserDefaults(suiteName: "kernel-locks-\(UUID().uuidString)")!
        let first = makeSUT(vault: vault, defaults: defaults)
        protect(chat, other, in: first)
        first.moveToKernel(chat)

        vault.sealed = true
        let sealed = makeSUT(vault: vault, defaults: defaults, isProtectedDataAvailable: false)
        XCTAssertTrue(sealed.mayBeInKernel(chat))
        XCTAssertTrue(sealed.mayBeInKernel(other))

        vault.sealed = false
        let reopened = makeSUT(vault: vault, defaults: defaults)
        XCTAssertTrue(reopened.mayBeInKernel(chat))
        XCTAssertFalse(reopened.mayBeInKernel(other))
    }

    func test_mayBeInKernel_withoutAKernel_isAlwaysFalse() {
        let capability = Capability()
        let sut = makeSUT(capability: capability)
        protect(chat, in: sut)
        sut.moveToKernel(chat)

        capability.hasKernel = false

        XCTAssertFalse(sut.mayBeInKernel(chat), "sans Kernel, le chat se retrouve avec les protégés, sous son nom")
    }

    /// #26829 — la dernière déconnexion ne rend pas un chat rangé : il attend le compte qui l'a rangé.
    func test_loggingOut_leavesTheKeptChatsInTheKernel() {
        let vault = InMemoryConversationLockVault()
        let sut = makeSUT(vault: vault)
        protect(chat, in: sut)
        sut.moveToKernel(chat)

        sut.sessionDidExit()

        XCTAssertTrue(sut.isInKernel(chat))
        XCTAssertTrue(makeSUT(vault: vault).isInKernel(chat))
    }
}
