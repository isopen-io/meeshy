import Combine
import XCTest
@testable import Meeshy
import MeeshySDK

/// Une demande de traduction survit à la feuille, à l'écran et à l'app (#26314).
@MainActor
final class TranslationRequestCenterTests: XCTestCase {

    private final class Host: TranslationContentHost {
        nonisolated deinit {}
        var visible: Set<String> = []
        var closed: Set<String> = []
        private(set) var arrived: [String] = []
        private(set) var displayed: [String: String] = [:]

        func shows(contentId: String) -> Bool { visible.contains(contentId) }
        func isClosedToReader(contentId: String) -> Bool { closed.contains(contentId) }
        func translationArrived(_ entry: TranslationRequestLedger.Entry) async { arrived.append(entry.contentId) }
        func display(language: String, contentId: String) { displayed[contentId] = language }
    }

    @MainActor
    private final class Session {
        nonisolated deinit {}
        var account: String? = "a"
    }

    private let target = TranslationRequest.Target(kind: .message, id: "m1")
    private let place = TranslationRequestLedger.Place.message(conversationId: "c1", messageId: "m1")
    private var key: String { TranslationRequestLedger.key(target, language: "fr") }

    private func makeStorage() -> UserDefaults {
        UserDefaults(suiteName: "meeshy.tests.translation.\(UUID().uuidString)")!
    }

    private func eventually(_ what: String, until isDone: () -> Bool) async throws {
        for _ in 0..<200 where !isDone() { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(isDone(), what)
    }

    func test_ask_twice_sendsOneRequest() async throws {
        let service = MockTranslationRequestsService()
        let sut = TranslationRequestCenter.isolated(service: service)

        sut.ask(target, language: "fr", place: place)
        sut.ask(target, language: "fr", place: place)
        try await eventually("la demande part") { !sut.ledger.unsent.contains { $0.key == key } }

        XCTAssertEqual(service.asked, [.init(target: target, language: "fr")])
    }

    /// #26658 — une suite de messages traduite d'un geste part en un envoi ; un refus ne touche que son message.
    func test_ask_severalAtOnce_leaveTogether_andARefusalConcernsItsOwnContent() async throws {
        let service = MockTranslationRequestsService()
        service.refused = ["m3"]
        let sut = TranslationRequestCenter.isolated(service: service)
        let targets = (1...5).map { TranslationRequest.Target(kind: .message, id: "m\($0)") }

        for target in targets { sut.ask(target, language: "fr", place: .message(conversationId: "c1", messageId: target.id)) }
        try await eventually("les cinq sont répondues") { sut.ledger.unsent.isEmpty }

        XCTAssertEqual(service.envelopes, [5])
        XCTAssertEqual(service.asked.map(\.target), targets)
        XCTAssertEqual(sut.ledger.entries[TranslationRequestLedger.key(targets[2], language: "fr")]?.request.failure, .contentGone)
        XCTAssertEqual(sut.ledger.entries[TranslationRequestLedger.key(targets[0], language: "fr")]?.request.state, .pending)
    }

    func test_ask_moreThanAnEnvelopeHolds_leavesInSeveral() async throws {
        let service = MockTranslationRequestsService()
        let sut = TranslationRequestCenter.isolated(service: service)

        for index in 0..<23 { sut.ask(.init(kind: .message, id: "m\(index)"), language: "fr", place: place) }
        try await eventually("tout part") { sut.ledger.unsent.isEmpty }

        XCTAssertEqual(service.envelopes.sorted(), [3, 20])
    }

    func test_sync_sendsWhatWaitsTogether() async throws {
        let service = MockTranslationRequestsService()
        service.answer = .failure(URLError(.notConnectedToInternet))
        let sut = TranslationRequestCenter.isolated(service: service)
        for id in ["m1", "m2"] { sut.ask(.init(kind: .message, id: id), language: "fr", place: place) }
        try await eventually("l'envoi est tenté") { service.envelopes == [2] }

        service.answer = .success(.pending)
        await sut.sync()

        XCTAssertEqual(service.envelopes, [2, 2])
        XCTAssertEqual(sut.ledger.unsent, [])
    }

    func test_ask_signedOut_keepsAndSendsNothing() {
        let sut = TranslationRequestCenter.isolated(account: { nil })
        sut.ask(target, language: "fr", place: place)
        XCTAssertTrue(sut.ledger.entries.isEmpty)
    }

    func test_ask_offline_isKeptAcrossARelaunch_andLeavesWithTheNetwork() async throws {
        let service = MockTranslationRequestsService()
        service.answer = .failure(URLError(.notConnectedToInternet))
        let storage = makeStorage()
        let before = TranslationRequestCenter.isolated(service: service, storage: storage)
        before.ask(target, language: "fr", place: place)
        try await eventually("l'envoi est tenté") { service.asked.count == 1 }

        service.answer = .success(.pending)
        let relaunched = TranslationRequestCenter.isolated(service: service, storage: storage)
        await relaunched.sync()

        XCTAssertEqual(service.asked.count, 2)
        XCTAssertEqual(relaunched.ledger.entries[key]?.place, place)
        XCTAssertEqual(relaunched.ledger.unsent, [])
    }

    func test_sync_withNothingUnderWay_readsNothing() async {
        let service = MockTranslationRequestsService()
        let sut = TranslationRequestCenter.isolated(service: service)

        await sut.sync()

        XCTAssertEqual(service.listings, 0)
    }

    func test_sync_whileARequestWaits_asksTheServerWhereItIs() async throws {
        let service = MockTranslationRequestsService()
        let sut = TranslationRequestCenter.isolated(service: service)
        sut.ask(target, language: "fr", place: place)
        try await eventually("la demande part") { sut.ledger.unsent.isEmpty }

        await sut.sync()

        XCTAssertEqual(service.listings, 1)
    }

    func test_ask_refusedByTheServer_saysTheFailure() async throws {
        let service = MockTranslationRequestsService()
        service.answer = .failure(MeeshyError.server(statusCode: 422, message: ""))
        let announcer = RecordingTranslationAnnouncer()
        let sut = TranslationRequestCenter.isolated(service: service, announcer: announcer)

        sut.ask(target, language: "fr", place: place)
        try await eventually("l'échec est dit") { !announcer.said.isEmpty }

        XCTAssertEqual(sut.ledger.entries[key]?.request.failure, .unsupportedPair)
        XCTAssertEqual(announcer.said.map(\.state), [.failed])
    }

    /// #26658 : un 429 ne dit rien de la demande, et rien d'autre que le temps ne la fera repartir.
    func test_ask_throttled_staysUnderWay_thenLeavesAgainOnItsOwn() async throws {
        let service = MockTranslationRequestsService()
        service.answer = .failure(MeeshyError.server(statusCode: 429, message: ""))
        let announcer = RecordingTranslationAnnouncer()
        let servedAt = TranslationRequest.fixture(target, state: .pending).updatedAt
        let sut = TranslationRequestCenter.isolated(service: service, now: { servedAt }, announcer: announcer, sleep: { delay in
            service.answer = .success(.pending)
            return delay == .seconds(60)
        })

        sut.ask(target, language: "fr", place: place)
        try await eventually("la demande repart après la minute") { sut.ledger.unsent.isEmpty }

        XCTAssertEqual(service.asked.count, 2)
        XCTAssertEqual(sut.ledger.entries[key]?.request.state, .pending)
        XCTAssertEqual(announcer.said, [], "aucun échec n'est annoncé")
    }

    func test_ask_throttled_severalAtOnce_waitTogether() async throws {
        let service = MockTranslationRequestsService()
        service.answer = .failure(MeeshyError.server(statusCode: 429, message: ""))
        let waits = Locked(0)
        let sut = TranslationRequestCenter.isolated(service: service, sleep: { _ in
            waits.mutate { $0 += 1 }
            return false
        })

        for language in ["fr", "en", "es"] { sut.ask(target, language: language, place: place) }
        try await eventually("les trois demandes sont freinées") { service.asked.count == 3 }
        try await eventually("l'attente commence") { waits.read { $0 } > 0 }

        XCTAssertEqual(waits.read { $0 }, 1)
        XCTAssertEqual(sut.ledger.unsent.count, 3)
    }

    func test_receive_ready_isAnnouncedOnce() {
        let announcer = RecordingTranslationAnnouncer()
        let sut = TranslationRequestCenter.isolated(announcer: announcer)
        sut.ask(target, language: "fr", place: place)

        sut.receive(.fixture(target, state: .ready))
        sut.receive(.fixture(target, state: .ready))

        XCTAssertEqual(announcer.said, [.init(contentId: "m1", state: .ready, isVisible: false, isProtected: false)])
    }

    func test_receive_settledRequestOfAnotherDevice_staysSilent() {
        let announcer = RecordingTranslationAnnouncer()
        TranslationRequestCenter.isolated(announcer: announcer).receive(.fixture(target, state: .ready))
        XCTAssertEqual(announcer.said, [])
    }

    func test_receive_tellsTheAnnouncerWhatIsProtected() {
        let announcer = RecordingTranslationAnnouncer()
        let sut = TranslationRequestCenter.isolated(announcer: announcer)
        let host = Host()
        host.closed = ["m1"]
        sut.attach(host)
        sut.ask(target, language: "fr", place: place)

        sut.receive(.fixture(target, state: .ready))

        XCTAssertEqual(announcer.said.map(\.isProtected), [true])
    }

    func test_pillTouched_opensTheContentInThatLanguage_evenOnAScreenOpenedLater() {
        let announcer = RecordingTranslationAnnouncer()
        let sut = TranslationRequestCenter.isolated(announcer: announcer)
        sut.ask(target, language: "fr", place: place)
        sut.receive(.fixture(target, state: .ready))
        let opened = expectation(forNotification: .meeshyOpenTranslatedContent, object: nil)

        announcer.see?()
        wait(for: [opened], timeout: 1)
        let host = Host()
        sut.attach(host)

        XCTAssertEqual(host.displayed, ["m1": "fr"])
        sut.adopted(contentId: "m1")
        XCTAssertEqual(sut.awaitedLanguages, [:])
    }

    func test_failurePillTouched_opensTheSheetOfTheContent() {
        let announcer = RecordingTranslationAnnouncer()
        let sut = TranslationRequestCenter.isolated(announcer: announcer)
        sut.ask(target, language: "fr", place: place)
        sut.receive(.fixture(target, state: .failed, failure: .timeout))

        announcer.retry?()

        XCTAssertEqual(sut.sheetContentId, "m1")
    }

    // MARK: - L'appareil d'abord

    func test_follow_deviceSucceeds_asksNothingOfTheServer() async {
        let service = MockTranslationRequestsService()
        let sut = TranslationRequestCenter.isolated(service: service)

        await sut.follow(target, language: "fr", place: place, mayLeaveDevice: true) { true }

        XCTAssertEqual(service.asked, [])
        XCTAssertEqual(sut.ledger.entries[key]?.request.state, .ready)
    }

    func test_follow_deviceFails_onContentThatMayLeave_asksMeeshy() async {
        let service = MockTranslationRequestsService()
        let sut = TranslationRequestCenter.isolated(service: service)

        await sut.follow(target, language: "fr", place: place, mayLeaveDevice: true) { false }

        XCTAssertEqual(service.asked, [.init(target: target, language: "fr")])
    }

    func test_follow_deviceFails_onEncryptedContent_neverAsksTheServer() async {
        let service = MockTranslationRequestsService()
        let sut = TranslationRequestCenter.isolated(service: service)

        await sut.follow(target, language: "fr", place: place, mayLeaveDevice: false) { false }
        await sut.sync()

        XCTAssertEqual(service.asked, [])
        XCTAssertEqual(sut.ledger.entries[key]?.request.state, .failed)
    }

    /// L'app fermée pendant que l'appareil traduisait un contenu chiffré : l'échec se dit, rien ne part.
    func test_sync_deviceWentSilent_onEncryptedContent_failsWithoutTheServer() async {
        let service = MockTranslationRequestsService()
        let storage = makeStorage()
        let start = Date(timeIntervalSince1970: 1_000)
        let before = TranslationRequestCenter.isolated(service: service, storage: storage, now: { start })
        let relaunched = TranslationRequestCenter.isolated(
            service: service, storage: storage, now: { start.addingTimeInterval(TranslationRequestCenter.deviceSilence + 1) }
        )
        await before.follow(target, language: "fr", place: place, mayLeaveDevice: false) {
            await relaunched.sync()
            return true
        }

        XCTAssertEqual(service.asked, [])
        XCTAssertEqual(relaunched.ledger.entries[key]?.request.state, .failed)
    }

    // MARK: - Le compte

    func test_anotherAccount_neverReadsTheRequestsOfTheFirst() {
        let session = Session()
        let sut = TranslationRequestCenter.isolated(account: { session.account })
        sut.ask(target, language: "fr", place: place)

        session.account = "b"
        sut.receive(.fixture(.init(kind: .message, id: "m2"), state: .pending))

        XCTAssertNil(sut.ledger.entries[key])
    }

    /// Un changement de compte pendant un envoi arrête la suite : elle ne part pas sous le jeton de l'autre.
    func test_sync_accountChangesBetweenTwoEnvelopes_sendsNothingMore() async throws {
        let service = MockTranslationRequestsService()
        service.answer = .failure(URLError(.notConnectedToInternet))
        let sut = TranslationRequestCenter.isolated(service: service, account: { service.envelopes.count >= 3 ? "b" : "a" })
        for index in 0..<23 { sut.ask(.init(kind: .message, id: "m\(index)"), language: "fr", place: place) }
        try await eventually("les deux envois sont tentés") { service.envelopes.count == 2 }

        await sut.sync()

        XCTAssertEqual(service.envelopes.count, 3)
        XCTAssertEqual(service.listings, 0)
    }

    /// Un geste fait juste avant le changement de compte ne part pas sous le jeton de l'autre.
    func test_ask_accountChangesBeforeTheDeparture_sendsNothing() async {
        let service = MockTranslationRequestsService()
        let session = Session()
        let sut = TranslationRequestCenter.isolated(service: service, account: { session.account })

        sut.ask(target, language: "fr", place: place)
        session.account = "b"
        for _ in 0..<50 { await Task.yield() }

        XCTAssertEqual(service.asked, [])
    }

    func test_resetForLogout_leavesNothingOnTheDevice() {
        let storage = makeStorage()
        let sut = TranslationRequestCenter.isolated(storage: storage)
        sut.ask(target, language: "fr", place: place)
        XCTAssertNotNil(storage.data(forKey: TranslationRequestCenter.storageKey))

        sut.resetForLogout()

        XCTAssertNil(storage.data(forKey: TranslationRequestCenter.storageKey))
        XCTAssertTrue(sut.ledger.entries.isEmpty)
    }

    /// #26426 — le fil reçoit, par message, les demandes entières et le réseau : l'un comme l'autre redessine la rangée.
    func test_underWay_carriesTheRequestsOfTheConversation_andTheNetwork() {
        let sut = TranslationRequestCenter.isolated()
        let online = CurrentValueSubject<Bool, Never>(true)
        var last: [String: TranslationUnderWay] = [:]
        let following = sut.underWay(inConversation: "c1", online: online.eraseToAnyPublisher()).sink { last = $0 }
        defer { following.cancel() }

        sut.ask(target, language: "fr", place: place)
        sut.ask(.init(kind: .message, id: "m9"), language: "fr", place: .message(conversationId: "c9", messageId: "m9"))
        XCTAssertEqual(Set(last.keys), ["m1"])
        XCTAssertEqual(last["m1"]?.requests.map(\.isUnsent), [true])
        XCTAssertEqual(last["m1"]?.isOnline, true)

        online.send(false)
        XCTAssertEqual(last["m1"]?.isOnline, false)

        sut.receive(.fixture(target, state: .failed, failure: .timeout))
        XCTAssertEqual(last["m1"]?.requests.map(\.request.failure), [.timeout], "un échec reste dit")
    }

    /// #26426 — le modèle du fil est observé par tout l'écran : une bascule du réseau ne lui dit rien quand aucune demande
    /// n'attend de partir.
    func test_underWay_withNothingLeftToSend_ignoresTheNetwork() {
        let sut = TranslationRequestCenter.isolated()
        let online = CurrentValueSubject<Bool, Never>(true)
        var received = 0
        let following = sut.underWay(inConversation: "c1", online: online.eraseToAnyPublisher()).sink { _ in received += 1 }
        defer { following.cancel() }

        online.send(false)
        online.send(true)
        XCTAssertEqual(received, 1, "un fil sans demande")

        sut.ask(target, language: "fr", place: place)
        sut.receive(.fixture(target, state: .running))
        let before = received
        online.send(false)
        online.send(true)
        XCTAssertEqual(received, before, "la demande est chez Meeshy : le réseau n'y change rien")
    }
}
