import Combine
import CryptoKit
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #26056 — d'un message gardé à sa conversation : le Kernel se referme, tout de suite ou après le délai réglé.
@MainActor
final class KernelChatsDoorTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_000)

    // MARK: - Le délai

    func test_theStay_isImmediateByDefault_andKeptPerAccount() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "kernel.stay.tests.\(UUID().uuidString)"))
        XCTAssertEqual(KernelStay.stored(for: "a", in: defaults), .none)

        KernelStay.fiveMinutes.store(for: "a", in: defaults)

        XCTAssertEqual(KernelStay.stored(for: "a", in: defaults, served: KernelStay.allCases), .fiveMinutes)
        XCTAssertEqual(KernelStay.stored(for: "a", in: defaults), .none, "un délai que l'app ne sert pas encore vaut « immédiatement »")
        XCTAssertEqual(KernelStay.stored(for: "b", in: defaults, served: KernelStay.allCases), .none, "le réglage d'un compte ne vaut pas pour un autre")
        XCTAssertEqual(KernelStay.stored(for: nil, in: defaults), .none)
    }

    func test_theStay_neverOutlivesTheServerSession() {
        XCTAssertLessThanOrEqual(KernelStay.allCases.map(\.rawValue).max() ?? 0, 5 * 60, "D7 : rien au-delà de 5 minutes")
    }

    // MARK: - Sortir vers les Chats

    func test_leavingWithoutStay_closesAtOnce() async throws {
        let (model, service) = try await openedModel()
        let lingering = makeLingering()

        lingering.leave(model, stay: .none, now: now)

        XCTAssertFalse(model.isOpen)
        XCTAssertFalse(model.isReadable(.image))
        XCTAssertNil(lingering.resume(now: now))
        await model.leave().value
        await assertRevoked(service)
    }

    func test_leavingWithAStay_theNextScreenResumesOnce_withoutCode() async throws {
        let (model, _) = try await openedModel()
        let lingering = makeLingering()

        lingering.leave(model, stay: .oneMinute, now: now)
        lingering.hostClosed(model)

        XCTAssertTrue(model.isOpen, "l'écran qui se ferme ne referme pas un Kernel tenu")
        XCTAssertIdentical(lingering.resume(now: now.addingTimeInterval(59)), model)
        XCTAssertNil(lingering.resume(now: now.addingTimeInterval(59)), "un seul écran le reprend")
        lingering.hostClosed(model)
        XCTAssertFalse(model.isOpen, "repris, il se referme avec son écran comme un autre")
    }

    func test_onceTheStayIsOver_theKernelAsksForItsCode() async throws {
        let (model, _) = try await openedModel()
        let lingering = makeLingering()
        lingering.leave(model, stay: .oneMinute, now: now)

        XCTAssertNil(lingering.resume(now: now.addingTimeInterval(60)))
        XCTAssertFalse(model.isOpen)
    }

    func test_theBackground_closesAHeldKernelAtOnce() async throws {
        let (model, _) = try await openedModel()
        let center = NotificationCenter()
        let lingering = makeLingering(center: center)
        lingering.leave(model, stay: .fiveMinutes, now: now)

        center.post(name: UIApplication.didEnterBackgroundNotification, object: nil)

        XCTAssertFalse(model.isOpen)
        XCTAssertFalse(lingering.holds(model))
    }

    func test_anotherAccount_closesAHeldKernel() async throws {
        let accounts = CurrentValueSubject<String?, Never>("a")
        let (model, _) = try await openedModel(account: { "a" })
        let lingering = makeLingering(accounts: accounts.eraseToAnyPublisher())
        lingering.leave(model, stay: .fiveMinutes, now: now)

        accounts.send("b")

        XCTAssertFalse(model.isOpen)
        XCTAssertNil(lingering.resume(now: now))
    }

    func test_aLockFromAnotherDevice_closesAHeldKernel() async throws {
        let (model, _) = try await openedModel()
        let center = NotificationCenter()
        let lingering = makeLingering(center: center)
        lingering.leave(model, stay: .fiveMinutes, now: now)

        center.post(name: .kernelStateChanged, object: KernelStateEvent(reason: "locked", epoch: 1, at: now))

        XCTAssertFalse(model.isOpen)
    }

    /// Le crochet lui-même, tel que la déconnexion le joue : retirer le branchement fait tomber ce témoin.
    func test_theSignOutHook_closesAHeldKernel() async throws {
        let (model, service) = try await openedModel()
        let hooks = SessionEndingHooks()
        let lingering = KernelLingering(center: NotificationCenter(), accounts: Empty<String?, Never>().eraseToAnyPublisher(), sessionEnding: hooks)
        lingering.leave(model, stay: .fiveMinutes, now: now)

        await hooks.runAll()

        XCTAssertFalse(model.isOpen)
        await assertRevoked(service)
    }

    /// Le panneau monte la page voisine d'avance : elle n'efface pas l'échéance d'un Kernel que personne ne regarde.
    func test_aPageMountedOffScreen_waitsToBeChosen_whileAKernelIsHeld() {
        XCTAssertFalse(MyKernelPage.mounts(isCurrent: false, wasMounted: false, isHolding: true))
        XCTAssertTrue(MyKernelPage.mounts(isCurrent: true, wasMounted: false, isHolding: true))
        XCTAssertTrue(MyKernelPage.mounts(isCurrent: false, wasMounted: false, isHolding: false))
        XCTAssertTrue(MyKernelPage.mounts(isCurrent: false, wasMounted: true, isHolding: true), "une page déjà montée le reste")
    }

    func test_thePageThatStayedMounted_takesItsKernelBack() async throws {
        let (model, _) = try await openedModel()
        let lingering = makeLingering()
        lingering.leave(model, stay: .oneMinute, now: now)

        lingering.pageReturned(model, now: now.addingTimeInterval(30))

        XCTAssertTrue(model.isOpen)
        XCTAssertFalse(lingering.isHolding, "repris : l'échéance ne le referme plus pendant l'usage")

        lingering.leave(model, stay: .oneMinute, now: now)
        lingering.pageReturned(model, now: now.addingTimeInterval(60))
        XCTAssertFalse(model.isOpen, "passé le délai, revenir ne le rouvre pas")
    }

    func test_signingOut_revokesAHeldKernelBeforeTheTokenGoes() async throws {
        let (model, service) = try await openedModel()
        let lingering = makeLingering()
        lingering.leave(model, stay: .fiveMinutes, now: now)

        await lingering.drop()?.value

        XCTAssertFalse(model.isOpen)
        await assertRevoked(service)
    }

    // MARK: - La conversation existe-t-elle encore ?

    func test_aKnownConversation_opensWithoutAsking() async {
        var asked = 0
        let door = KernelChatsDoor(known: { _ in true }, ask: { _ in asked += 1; return true })

        let answer = await door.answer(for: "c1")

        XCTAssertEqual(answer, .reachable)
        XCTAssertEqual(asked, 0)
    }

    func test_onlyTheGatewaySaysAConversationIsGone() async {
        let refusals: [(Error, KernelChatsDoor.Answer)] = [
            (MeeshyError.rejected(APIRejection(statusCode: 404, message: "x", isGatewayEnvelope: true)), .gone),
            (MeeshyError.forbidden(reason: nil, body: nil), .unreachable),
            (MeeshyError.rejected(APIRejection(statusCode: 404, message: "x")), .unreachable),
            (MeeshyError.server(statusCode: 502, message: "x"), .unreachable),
            (URLError(.notConnectedToInternet), .unreachable),
        ]
        for (error, expected) in refusals {
            let answer = await KernelChatsDoor(known: { _ in false }, ask: { _ in throw error }).answer(for: "c1")
            XCTAssertEqual(answer, expected, "\(error)")
        }
    }

    /// Supprimée pour tous, la passerelle la sert encore : on y entrait, avec son champ de saisie.
    func test_aConversationDeletedForEveryone_isGone_evenWhenTheGatewayStillServesIt() async {
        for (active, expected) in [(false, .gone), (true, .reachable), (nil, .reachable)] as [(Bool?, KernelChatsDoor.Answer)] {
            let answer = await KernelChatsDoor(known: { _ in false }, ask: { _ in active }).answer(for: "c1")
            XCTAssertEqual(answer, expected, String(describing: active))
        }
    }

    func test_aCancelledRequest_neverLeavesTheKernel() async {
        let gate = AsyncStream<Void>.makeStream()
        let door = KernelChatsDoor(known: { _ in
            for await _ in gate.stream { break }
            return true
        }, ask: { _ in true })
        let request = KernelConversationRequest()
        var left = 0

        let asked = request.start(for: "c1", through: door) { left += 1 }
        XCTAssertTrue(request.isAsking)
        request.cancel()
        gate.continuation.finish()
        await asked.value

        XCTAssertEqual(left, 0, "message fermé avant la réponse : on reste où l'on est")
        XCTAssertFalse(request.isAsking)
    }

    func test_anAnsweredRequest_leavesOnce_orSaysWhy() async {
        let request = KernelConversationRequest()
        var left = 0

        await request.start(for: "c1", through: KernelChatsDoor(known: { _ in true }, ask: { _ in true })) { left += 1 }.value
        XCTAssertEqual(left, 1)
        XCTAssertNil(request.refusal)

        let lost = KernelChatsDoor(known: { _ in false }, ask: { _ in throw URLError(.timedOut) })
        await request.start(for: "c1", through: lost) { left += 1 }.value
        XCTAssertEqual(left, 1)
        XCTAssertEqual(request.refusal, KernelChatsCopy.refusal(.unreachable))
    }

    func test_aRefusal_isSaid_andAReachableConversationSaysNothing() {
        XCTAssertNil(KernelChatsCopy.refusal(.reachable))
        XCTAssertNotNil(KernelChatsCopy.refusal(.gone))
        XCTAssertNotEqual(KernelChatsCopy.refusal(.gone), KernelChatsCopy.refusal(.unreachable))
    }

    func test_opening_aimsAtTheOriginalMessage() {
        let center = NotificationCenter()
        var place: TranslationRequestLedger.Place?
        let token = center.addObserver(forName: .meeshyOpenTranslatedContent, object: nil, queue: nil) {
            place = $0.object as? TranslationRequestLedger.Place
        }
        defer { center.removeObserver(token) }

        KernelChatsDoor.open(KernelKeptOrigin(conversationId: "c1", messageId: "m1", wasE2EE: false), center: center)

        XCTAssertEqual(place, .message(conversationId: "c1", messageId: "m1"))
    }

    // MARK: - Fabrique

    private func makeLingering(center: NotificationCenter = NotificationCenter(),
                               accounts: AnyPublisher<String?, Never>? = nil) -> KernelLingering {
        KernelLingering(center: center, accounts: accounts ?? Empty<String?, Never>().eraseToAnyPublisher(), sessionEnding: nil)
    }

    private func openedModel(account: @escaping @MainActor () -> String? = { "a" }) async throws -> (KernelVaultModel, MockKernelService) {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3),
                                        grant: try KernelPanelLockTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey(),
                                                                              ownCode: [], target: "VAULT"))
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks(), account: account)
        let outcome = await model.unlock(code: "code-du-kernel-1")
        XCTAssertEqual(outcome, .opened)
        return (model, service)
    }

    private func assertRevoked(_ service: MockKernelService, file: StaticString = #filePath, line: UInt = #line) async {
        for _ in 0..<200 {
            if await !service.lockedSessions.isEmpty { return }
            await Task.yield()
        }
        XCTFail("la session du serveur doit être révoquée", file: file, line: line)
    }
}
