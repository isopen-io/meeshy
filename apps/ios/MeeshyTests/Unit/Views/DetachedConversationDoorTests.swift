import MeeshySDK
import UIKit
import XCTest
@testable import Meeshy

/// **Une fenêtre détachée ne montre pas le fil d'une conversation à code avant ce code** (#26803). iPadOS la restaure à la
/// relance, et un code se pose aussi pendant qu'elle est ouverte : la question ne se posait qu'au moment de détacher.
@MainActor
final class DetachedConversationDoorTests: XCTestCase {

    private let chat = "0000000000000000000000f1"
    private let other = "0000000000000000000000f2"

    @MainActor private final class ProtectedData {
        nonisolated deinit {}
        var isAvailable = true
    }

    @MainActor private struct Fixture {
        let locks: ConversationLockManager
        let center: NotificationCenter
        let protectedData: ProtectedData

        func makeDoor() -> DetachedConversationDoor { DetachedConversationDoor(locks: locks, center: center) }
    }

    /// Une liste de verrous déjà écrite, vide : un appareil où rien n'est protégé.
    private func makeFixture(isProtectedDataAvailable: Bool = true,
                             vault: InMemoryConversationLockVault = InMemoryConversationLockVault()) -> Fixture {
        let suite = "detached-door-\(UUID().uuidString)", defaults = UserDefaults(suiteName: suite)!
        defaults.set([String](), forKey: ConversationLockDevice.lockedIdsKey("alice"))
        addTeardownBlock { UserDefaults().removePersistentDomain(forName: suite) }
        let center = NotificationCenter(), protectedData = ProtectedData()
        protectedData.isAvailable = isProtectedDataAvailable
        let locks = ConversationLockManager(
            vault: vault, defaults: defaults,
            biometrics: StubBiometricUnlocker(), iterations: 1_000, purgeDeliveredBanners: { _ in },
            isProtectedDataAvailable: { protectedData.isAvailable }, hasKernel: { true }, notificationCenter: center,
            knownAccounts: { ["alice"] }, account: { "alice" }
        )
        return Fixture(locks: locks, center: center, protectedData: protectedData)
    }

    private func conversation(_ id: String) -> Conversation {
        Conversation(id: id, identifier: id, type: .group, title: "Secret", lastMessageAt: Date(), createdAt: Date(), updatedAt: Date())
    }

    // MARK: - La loi

    func test_access_everyCase() {
        typealias Access = DetachedConversationAccess
        XCTAssertEqual(Access.resolve(mayBeLocked: false, isLocked: false, isInKernel: false, isAdmitted: false), .thread)
        XCTAssertEqual(Access.resolve(mayBeLocked: true, isLocked: true, isInKernel: false, isAdmitted: false), .code)
        XCTAssertEqual(Access.resolve(mayBeLocked: true, isLocked: true, isInKernel: false, isAdmitted: true), .thread)
        XCTAssertEqual(Access.resolve(mayBeLocked: true, isLocked: false, isInKernel: false, isAdmitted: false), .locksUnread)
        XCTAssertEqual(Access.resolve(mayBeLocked: true, isLocked: true, isInKernel: true, isAdmitted: false), .kernel)
        XCTAssertEqual(Access.resolve(mayBeLocked: true, isLocked: true, isInKernel: true, isAdmitted: true), .kernel,
                       "un code donné avant de la ranger ne l'ouvre plus")
    }

    // MARK: - La restauration

    func test_beforeAnyConversation_nothingShows() {
        XCTAssertEqual(makeFixture().makeDoor().access, .locksUnread)
    }

    func test_restoredOnAProtectedConversation_asksItsCode() {
        let fixture = makeFixture()
        fixture.locks.setLock(conversationId: chat, pin: "1234")
        let door = fixture.makeDoor()

        door.watch(chat)

        XCTAssertEqual(door.access, .code)
    }

    func test_restoredOnAnOrdinaryConversation_showsTheThread() {
        let fixture = makeFixture()
        fixture.locks.setLock(conversationId: other, pin: "1234")
        let door = fixture.makeDoor()

        door.watch(chat)

        XCTAssertEqual(door.access, .thread)
    }

    func test_restoredOnAConversationOfTheKernel_doesNotShowIt_andAsksNoCode() {
        let fixture = makeFixture()
        fixture.locks.setLock(conversationId: chat, pin: "1234")
        XCTAssertTrue(fixture.locks.moveToKernel(chat))
        let door = fixture.makeDoor()

        door.watch(chat)

        XCTAssertEqual(door.access, .kernel)
    }

    /// La liste des verrous ne se lit pas encore : elle vaut posée. Lue, une conversation ordinaire se montre d'elle-même.
    func test_unreadableLocks_coverEveryConversation_untilTheyAreRead() async throws {
        let fixture = makeFixture(isProtectedDataAvailable: false)
        let door = fixture.makeDoor()
        door.watch(chat)
        XCTAssertEqual(door.access, .locksUnread)

        fixture.protectedData.isAvailable = true
        fixture.center.post(name: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil)

        try await wait { door.access == .thread }
        XCTAssertEqual(door.access, .thread)
    }

    /// Le trousseau sait déjà que la conversation a un code : il se demande sans attendre la liste.
    func test_unreadableLocks_aCodeInTheVault_isAsked() {
        let vault = InMemoryConversationLockVault()
        vault.write("code", for: "alice/meeshy_lock_\(chat)")
        let door = makeFixture(isProtectedDataAvailable: false, vault: vault).makeDoor()

        door.watch(chat)

        XCTAssertEqual(door.access, .code)
    }

    // MARK: - Fenêtre ouverte

    func test_aCodeSetWhileTheWindowIsOpen_coversItAtOnce() {
        let fixture = makeFixture()
        let door = fixture.makeDoor()
        door.watch(chat)
        XCTAssertEqual(door.access, .thread)

        fixture.locks.setLock(conversationId: chat, pin: "1234")

        XCTAssertEqual(door.access, .code)
    }

    func test_aCodeSetOnAnotherConversation_leavesTheThread() {
        let fixture = makeFixture()
        let door = fixture.makeDoor()
        door.watch(chat)

        fixture.locks.setLock(conversationId: other, pin: "1234")

        XCTAssertEqual(door.access, .thread)
    }

    // MARK: - Le code, par la porte du routeur

    /// Le bon code ouvre le fil ; un autre verrou posé ensuite ne le redemande pas.
    func test_theRouterGate_opensTheThread_andTheWindowKeepsIt() throws {
        let fixture = makeFixture()
        fixture.locks.setLock(conversationId: chat, pin: "1234")
        let door = fixture.makeDoor(), router = Router(surfaces: PresentedSurfaceRegistry(), locks: fixture.locks)
        door.watch(chat)

        askCode(router, door)
        XCTAssertEqual(router.pendingLockedOpening?.conversation.id, chat)
        XCTAssertEqual(door.access, .code, "le fil s'est montré sans le code")

        guard case .granted = fixture.locks.attemptLock(conversationId: chat, pin: "1234") else { return XCTFail("le code est le bon") }
        router.resumeLockedOpening()
        XCTAssertEqual(door.access, .thread)

        fixture.locks.setLock(conversationId: other, pin: "5678")
        XCTAssertEqual(door.access, .thread)
    }

    func test_theCodeIsAbandoned_theWindowStaysCovered() {
        let fixture = makeFixture()
        fixture.locks.setLock(conversationId: chat, pin: "1234")
        let door = fixture.makeDoor(), router = Router(surfaces: PresentedSurfaceRegistry(), locks: fixture.locks)
        door.watch(chat)

        askCode(router, door)
        router.abandonLockedOpening()
        router.resumeLockedOpening()

        XCTAssertEqual(door.access, .code)
    }

    /// Levé puis reposé, le verrou n'est plus celui qu'on a ouvert.
    func test_theLockIsLiftedThenSetAgain_theCodeIsAskedAgain() {
        let fixture = makeFixture()
        fixture.locks.setLock(conversationId: chat, pin: "1234")
        let door = fixture.makeDoor()
        door.watch(chat)
        door.admit(chat)
        XCTAssertEqual(door.access, .thread)

        fixture.locks.removeLock(conversationId: chat)
        XCTAssertEqual(door.access, .thread)
        fixture.locks.setLock(conversationId: chat, pin: "4321")

        XCTAssertEqual(door.access, .code)
    }

    func test_movedToTheKernelWhileOpen_isCovered_andItsOldAdmissionIsForgotten() {
        let fixture = makeFixture()
        fixture.locks.setLock(conversationId: chat, pin: "1234")
        let door = fixture.makeDoor()
        door.watch(chat)
        door.admit(chat)

        fixture.locks.moveToKernel(chat)
        XCTAssertEqual(door.access, .kernel)

        fixture.locks.removeFromKernel(chat)
        XCTAssertEqual(door.access, .code)
    }

    /// « Changer de compte » laisse la fenêtre ouverte : au retour, le fil redemande son code (#20761).
    func test_theSessionExits_theCodeIsAskedAgain() {
        let fixture = makeFixture()
        fixture.locks.setLock(conversationId: chat, pin: "1234")
        let door = fixture.makeDoor()
        door.watch(chat)
        door.admit(chat)
        XCTAssertEqual(door.access, .thread)

        fixture.center.post(name: .conversationLockSessionDidExit, object: nil)

        XCTAssertEqual(door.access, .code)
    }

    /// Une autre conversation glissée dans la même fenêtre ne profite pas du code de la première.
    func test_theWindowChangesConversation_theCodeOfTheFirstIsNotWorthTheSecond() {
        let fixture = makeFixture()
        [chat, other].forEach { fixture.locks.setLock(conversationId: $0, pin: "1234") }
        let door = fixture.makeDoor()
        door.watch(chat)
        door.admit(chat)

        door.watch(other)
        XCTAssertEqual(door.access, .code)
        door.admit(chat)
        XCTAssertEqual(door.access, .code)
    }

    // MARK: - L'image du sélecteur d'apps

    func test_refreshBackgroundSnapshots_spareTheWindowsInFront() {
        XCTAssertFalse(DetachedWindowOpener.keepsAnOldSnapshot(.foregroundActive))
        XCTAssertFalse(DetachedWindowOpener.keepsAnOldSnapshot(.foregroundInactive))
        XCTAssertTrue(DetachedWindowOpener.keepsAnOldSnapshot(.background))
        XCTAssertTrue(DetachedWindowOpener.keepsAnOldSnapshot(.unattached))
        XCTAssertTrue(DetachedWindowOpener.keepsAnOldSnapshot(nil), "une scène débranchée ne laisse que son image")
    }

    // MARK: - La fenêtre lit la porte

    /// Sans ce câblage, tout ce qui précède resterait vert sur une fenêtre qui monte le fil et son titre d'emblée.
    func test_theWindow_mountsTheThreadAndItsNameBehindTheDoor() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/AdaptiveRootView.swift"))
        let window = try XCTUnwrap(DeclarationBodyScanner.body(containing: "struct DetachedWindowView", in: source))
        let sheets = try XCTUnwrap(DeclarationBodyScanner.body(containing: "struct DetachedWindowSheets", in: source))

        XCTAssertEqual(window.components(separatedBy: " ConversationView(").count - 1, 1)
        let thread = try XCTUnwrap(window.range(of: "else if let conversation, door.access == .thread {"))
        let mount = try XCTUnwrap(window.range(of: " ConversationView("))
        XCTAssertLessThan(thread.upperBound, mount.lowerBound)
        XCTAssertTrue(window[thread.upperBound..<mount.lowerBound].allSatisfy(\.isWhitespace), "le fil se monte hors de la porte")

        XCTAssertTrue(window.contains("guard door.access == .thread, let conversation else { return \"\" }"))
        XCTAssertFalse(window.contains("scene?.title = conversation.name"), "le nom paraît avant le code")
        XCTAssertTrue(window.contains("door.watch(id)"))
        XCTAssertTrue(sheets.contains("ConversationLockGateLayer(router: router)"),
                      "sans cette feuille, le code demandé par le routeur ne paraît nulle part")
    }

    // MARK: - Outils

    /// Ce que fait « Déverrouiller » dans la fenêtre.
    private func askCode(_ router: Router, _ door: DetachedConversationDoor) {
        router.admitConversation(conversation(chat)) { door.admit(self.chat) }
    }

    private func wait(until condition: () -> Bool) async throws {
        for _ in 0..<100 where !condition() { try await Task.sleep(for: .milliseconds(20)) }
    }
}
