import Combine
import CryptoKit
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #26056 — d'un message gardé à sa conversation : le Kernel se referme, tout de suite ou après le délai réglé.
@MainActor
final class KernelChatsDoorTests: XCTestCase {
    private let now = ContinuousClock.now
    private let origin = KernelKeptOrigin(conversationId: "c1", messageId: "m1", wasE2EE: false)

    // MARK: - Le délai

    func test_theStay_isImmediateByDefault_andKeptPerAccount_inTheKeychain() {
        let keychain = StayKeychain()
        XCTAssertEqual(KernelStay.stored(for: "a", in: keychain), .none)

        KernelStay.fiveMinutes.store(for: "a", in: keychain)

        XCTAssertEqual(KernelStay.stored(for: "a", in: keychain, served: KernelStay.allCases), .fiveMinutes)
        XCTAssertEqual(KernelStay.stored(for: "a", in: keychain), .none, "un délai que l'app ne sert pas encore vaut « immédiatement »")
        XCTAssertEqual(KernelStay.stored(for: "b", in: keychain, served: KernelStay.allCases), .none, "le réglage d'un compte ne vaut pas pour un autre")
        XCTAssertEqual(KernelStay.stored(for: nil, in: keychain), .none)
    }

    /// D7 : rien au-delà de cinq minutes, et une valeur qu'on ne connaît pas (un quart d'heure d'avant) ferme aussitôt.
    func test_theStay_isAtMostFiveMinutes_andAnUnknownValueMeansAtOnce() throws {
        XCTAssertEqual(KernelStay.allCases.map(\.rawValue), [0, 60, 300])
        let keychain = StayKeychain()
        for unknown in ["900", "-1", "61", "demain", ""] {
            try keychain.save(unknown, forKey: KernelStay.key, account: "a")
            XCTAssertEqual(KernelStay.stored(for: "a", in: keychain, served: KernelStay.allCases), .none, unknown)
        }
    }

    func test_aStayTheKeychainRefuses_neverLeavesALongerOneBehind() {
        let keychain = StayKeychain()
        KernelStay.fiveMinutes.store(for: "a", in: keychain)
        keychain.refusesToSave = true

        KernelStay.none.store(for: "a", in: keychain)

        XCTAssertEqual(KernelStay.stored(for: "a", in: keychain, served: KernelStay.allCases), .none)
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
        XCTAssertIdentical(lingering.resume(now: now + .seconds(59)), model)
        XCTAssertNil(lingering.resume(now: now + .seconds(59)), "un seul écran le reprend")
        lingering.hostClosed(model)
        XCTAssertFalse(model.isOpen, "repris, il se referme avec son écran comme un autre")
    }

    func test_onceTheStayIsOver_theKernelAsksForItsCode() async throws {
        let (model, _) = try await openedModel()
        let lingering = makeLingering()
        lingering.leave(model, stay: .oneMinute, now: now)

        XCTAssertNil(lingering.resume(now: now + .seconds(60)))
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

        center.post(name: .kernelStateChanged, object: KernelStateEvent(reason: "locked", epoch: 1, at: Date()))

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

    // MARK: - Ouvert sans clé maîtresse (D7)

    func test_aHeldKernel_hasNoMasterKey_butStillReadsItsFolders_evenAfterAReread() async throws {
        let (model, _) = try await openedModel()
        let lingering = makeLingering()

        lingering.leave(model, stay: .oneMinute, now: now)

        XCTAssertNil(model.masterKeyIfOpen, "la clé maîtresse ne reste pas en mémoire dehors")
        XCTAssertTrue(model.isReduced)
        XCTAssertTrue(model.isReadable(.image))
        await model.refresh()
        XCTAssertTrue(model.isOpen, "relire l'état ne l'affiche pas fermé avec des clés encore en mémoire")
    }

    func test_aResumedKernel_asksForItsCodeBeforeAnythingThatNeedsTheMasterKey() async throws {
        let (model, _) = try await openedModel()
        let lingering = makeLingering()
        lingering.leave(model, stay: .oneMinute, now: now)
        _ = lingering.resume(now: now + .seconds(10))

        guard case .error = await model.unlock(code: "code-du-dossier-1", category: .video) else { return XCTFail("le code du coffre d'abord") }
        XCTAssertTrue(model.isReduced)

        let outcome = await model.unlock(code: "code-du-kernel-1")

        XCTAssertEqual(outcome, .opened)
        XCTAssertFalse(model.isReduced)
        XCTAssertNotNil(model.masterKeyIfOpen)
    }

    /// Aller et venir sans redonner le code ne repousse pas la première échéance.
    func test_leavingAgainWithoutTheCode_neverPushesTheDeadlineBack() async throws {
        let (model, _) = try await openedModel()
        let lingering = makeLingering()
        lingering.leave(model, stay: .oneMinute, now: now)
        XCTAssertIdentical(lingering.resume(now: now + .seconds(50)), model)

        lingering.leave(model, stay: .fiveMinutes, now: now + .seconds(55))

        XCTAssertTrue(lingering.holds(model))
        XCTAssertNil(lingering.resume(now: now + .seconds(60)))
        XCTAssertFalse(model.isOpen)
    }

    func test_leavingAgainAfterTheDeadline_closesAtOnce() async throws {
        let (model, _) = try await openedModel()
        let lingering = makeLingering()
        lingering.leave(model, stay: .oneMinute, now: now)
        _ = lingering.resume(now: now + .seconds(50))

        lingering.leave(model, stay: .fiveMinutes, now: now + .seconds(90))

        XCTAssertFalse(model.isOpen)
        XCTAssertFalse(lingering.isHolding)
    }

    /// Un dossier à code propre garde sa minute, plus courte : sortir du Kernel vaut le quitter.
    func test_anOwnCodeFolder_closesAfterItsMinute_evenHeldForFive() async throws {
        let model = try await KernelPanelLockTests.openedModel(ownCode: [.video])
        let lingering = makeLingering()
        lingering.leave(model, stay: .fiveMinutes, now: now)

        model.expireCategoryGrace(now: now + .seconds(59))
        XCTAssertTrue(model.isReadable(.video))
        model.expireCategoryGrace(now: now + .seconds(60))

        XCTAssertFalse(model.isReadable(.video))
        XCTAssertTrue(model.isReadable(.image))
        XCTAssertTrue(lingering.holds(model))
    }

    func test_anOwnCodeFolderAlreadyLeft_keepsItsFirstMinute() async throws {
        let model = try await KernelPanelLockTests.openedModel(ownCode: [.video])
        model.categoryLeft(.video, now: now)
        makeLingering().leave(model, stay: .fiveMinutes, now: now + .seconds(40))

        model.expireCategoryGrace(now: now + .seconds(60))

        XCTAssertFalse(model.isReadable(.video), "quitté il y a une minute, avant même la sortie")
    }

    // MARK: - La capsule « Kernel encore ouvert »

    func test_theCapsule_livesOnlyAsLongAsTheKernelIsHeld() async throws {
        let (model, _) = try await openedModel()
        let lingering = makeLingering()
        let capsule = KernelStayCapsulePresenter()
        capsule.follow(lingering)
        XCTAssertFalse(capsule.isWindowMounted)

        lingering.leave(model, stay: .oneMinute, now: now)
        XCTAssertEqual(capsule.isWindowMounted, DeviceLayout.activeWindowScene != nil)

        lingering.drop(.left)
        XCTAssertFalse(capsule.isWindowMounted)
        XCTAssertFalse(model.isOpen, "« Fermer » referme le Kernel")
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

        lingering.pageReturned(model, now: now + .seconds(30))

        XCTAssertTrue(model.isOpen)
        XCTAssertFalse(lingering.isHolding, "repris : l'échéance ne le referme plus pendant l'usage")

        lingering.leave(model, stay: .oneMinute, now: now)
        lingering.pageReturned(model, now: now + .seconds(60))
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
        let door = KernelChatsDoor(known: { _ in true }, ask: { _ in asked += 1; return true }, holds: { _ in true })

        let answer = await door.answer(for: origin)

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
            var searched = 0
            let door = KernelChatsDoor(known: { _ in false }, ask: { _ in throw error }, holds: { _ in searched += 1; return false })
            let answer = await door.answer(for: origin)
            XCTAssertEqual(answer, expected, "\(error)")
            XCTAssertEqual(searched, 0, "sans conversation, on ne cherche pas le message")
        }
    }

    /// #26055 : la conversation existe encore, le message non. Une panne n'est jamais dite « disparu ».
    func test_answer_aMissingMessage_isGone_onlyWhenTheServerSaysSo() async {
        let served: [(Bool?, KernelChatsDoor.Answer)] = [(true, .reachable), (false, .messageGone), (nil, .reachable)]
        for isKnown in [true, false] {
            for (holds, expected) in served {
                var searched: [KernelKeptOrigin] = []
                let door = KernelChatsDoor(known: { _ in isKnown }, ask: { _ in true }, holds: { searched.append($0); return holds })

                let answer = await door.answer(for: origin)

                XCTAssertEqual(answer, expected, "\(isKnown) \(String(describing: holds))")
                XCTAssertEqual(searched, [origin])
            }
        }
    }

    // MARK: - La conversation refusée au moment de chercher le message (#26638)

    /// Le téléphone la croit encore ouverte ; le serveur la nomme dans son refus : on ne quitte pas le Kernel pour rien.
    func test_answer_aRefusalThatNamesTheConversation_isGone_knownOrNot() async {
        let named: [(String, Error)] = [
            ("404", MeeshyError.rejected(APIRejection(statusCode: 404, code: "CONVERSATION_NOT_FOUND", message: "x", isGatewayEnvelope: true))),
            ("403", MeeshyError.forbidden(reason: "x", body: Data(#"{"success":false,"error":"x","code":"CONVERSATION_ACCESS_DENIED"}"#.utf8))),
        ]
        for (status, refusal) in named {
            let onTheMessage = await KernelChatsDoor(known: { _ in true }, ask: { _ in true }, holds: { _ in throw refusal }).answer(for: origin)
            let onTheConversation = await KernelChatsDoor(known: { _ in false }, ask: { _ in throw refusal }, holds: { _ in true }).answer(for: origin)

            XCTAssertEqual(onTheMessage, .gone, status)
            XCTAssertEqual(onTheConversation, .gone, status)
        }
    }

    /// Un refus qui ne la nomme pas, ou une coupure, n'affirme rien : la conversation s'ouvre comme avant.
    func test_answer_anotherRefusal_orACut_opensTheConversationAsBefore() async {
        let unsure: [(String, Error)] = [
            ("404 sans code", MeeshyError.rejected(APIRejection(statusCode: 404, message: "x", isGatewayEnvelope: true))),
            ("404 d'un intermédiaire", MeeshyError.server(statusCode: 404, message: "404 page not found")),
            ("404 au bon code, sans la passerelle", MeeshyError.rejected(APIRejection(statusCode: 404, code: "CONVERSATION_NOT_FOUND", message: "x"))),
            ("403 sans code", MeeshyError.forbidden(reason: nil, body: nil)),
            ("403 d'une autre règle", MeeshyError.forbidden(reason: "x", body: Data(#"{"success":false,"error":"x","code":"EMAIL_NOT_VERIFIED"}"#.utf8))),
            ("panne", MeeshyError.server(statusCode: 503, message: "x")),
            ("coupure", URLError(.networkConnectionLost)),
        ]
        for (name, error) in unsure {
            let answer = await KernelChatsDoor(known: { _ in true }, ask: { _ in true }, holds: { _ in throw error }).answer(for: origin)
            XCTAssertEqual(answer, .reachable, name)
        }
    }

    /// Le Kernel reste à l'écran et le dit.
    func test_request_aConversationRefused_staysInTheKernel_andSaysIt() async {
        let refusal = MeeshyError.rejected(APIRejection(statusCode: 404, code: "CONVERSATION_NOT_FOUND", message: "x", isGatewayEnvelope: true))
        let request = KernelConversationRequest()
        var left = 0

        await request.start(for: origin, through: KernelChatsDoor(known: { _ in true }, ask: { _ in true }, holds: { _ in throw refusal })) { left += 1 }.value

        XCTAssertEqual(left, 0)
        XCTAssertEqual(request.refusal, KernelChatsCopy.refusal(.gone))
    }

    /// Le bouton le dit d'abord, sans quitter le Kernel ; touché encore, il mène à la conversation.
    func test_button_aMissingMessage_isSaidFirst_thenTheConversationStillOpens() async throws {
        var left = 0
        let door = KernelChatsDoor(known: { _ in true }, ask: { _ in true }, holds: { _ in false })
        let screen = RenderedScreen(KernelOpenConversationButton(origin: origin, onReachable: { left += 1 }, door: door))
        defer { screen.dismount() }
        let said = try XCTUnwrap(KernelChatsCopy.refusal(.messageGone))

        XCTAssertTrue(screen.activate(labeled: KernelChatsCopy.open))
        for _ in 0..<100 where !screen.says(said) { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(screen.says(said))
        XCTAssertEqual(left, 0)

        XCTAssertTrue(screen.activate(labeled: KernelChatsCopy.openConversation))
        XCTAssertEqual(left, 1)
    }

    /// Supprimée pour tous, la passerelle la sert encore : on y entrait, avec son champ de saisie.
    func test_aConversationDeletedForEveryone_isGone_evenWhenTheGatewayStillServesIt() async {
        for (active, expected) in [(false, .gone), (true, .reachable), (nil, .reachable)] as [(Bool?, KernelChatsDoor.Answer)] {
            let answer = await KernelChatsDoor(known: { _ in false }, ask: { _ in active }, holds: { _ in true })
                .answer(for: origin)
            XCTAssertEqual(answer, expected, String(describing: active))
        }
    }

    func test_aCancelledRequest_neverLeavesTheKernel() async {
        let gate = AsyncStream<Void>.makeStream()
        let door = KernelChatsDoor(known: { _ in
            for await _ in gate.stream { break }
            return true
        }, ask: { _ in true }, holds: { _ in true })
        let request = KernelConversationRequest()
        var left = 0

        let asked = request.start(for: origin, through: door) { left += 1 }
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

        await request.start(for: origin, through: KernelChatsDoor(known: { _ in true }, ask: { _ in true }, holds: { _ in true })) { left += 1 }.value
        XCTAssertEqual(left, 1)
        XCTAssertNil(request.refusal)

        let lost = KernelChatsDoor(known: { _ in false }, ask: { _ in throw URLError(.timedOut) }, holds: { _ in nil })
        await request.start(for: origin, through: lost) { left += 1 }.value
        XCTAssertEqual(left, 1)
        XCTAssertEqual(request.refusal, KernelChatsCopy.refusal(.unreachable))
    }

    func test_aRefusal_isSaid_andAReachableConversationSaysNothing() {
        XCTAssertNil(KernelChatsCopy.refusal(.reachable))
        XCTAssertEqual(Set([KernelChatsDoor.Answer.gone, .messageGone, .unreachable].compactMap(KernelChatsCopy.refusal)).count, 3)
    }

    func test_opening_aimsAtTheOriginalMessage() {
        let center = NotificationCenter()
        var place: TranslationRequestLedger.Place?
        let token = center.addObserver(forName: .meeshyOpenTranslatedContent, object: nil, queue: nil) {
            place = $0.object as? TranslationRequestLedger.Place
        }
        defer { center.removeObserver(token) }

        KernelChatsDoor.open(origin, center: center)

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

private final class StayKeychain: KeychainStoring, @unchecked Sendable {
    struct Refused: Error {}
    private let lock = NSLock()
    private var values: [String: String] = [:]
    var refusesToSave = false

    func save(_ value: String, forKey key: String, account: String?) throws {
        if refusesToSave { throw Refused() }
        lock.withLock { values["\(account ?? "")|\(key)"] = value }
    }
    func load(forKey key: String, account: String?) -> String? { lock.withLock { values["\(account ?? "")|\(key)"] } }
    func delete(forKey key: String, account: String?) { lock.withLock { values["\(account ?? "")|\(key)"] = nil } }
    func saveAsync(_ value: String, forKey key: String, account: String?) async throws { try save(value, forKey: key, account: account) }
    func loadAsync(forKey key: String, account: String?) async -> String? { load(forKey: key, account: account) }
}
