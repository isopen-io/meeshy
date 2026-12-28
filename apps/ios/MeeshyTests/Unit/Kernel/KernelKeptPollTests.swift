import Combine
import MeeshySDK
import XCTest
@testable import Meeshy

/// #26612 — un sondage que l'écran n'a pas en mémoire se lit AVANT de garder son message : jamais de copie sans options.
@MainActor
final class KernelKeptPollTests: XCTestCase {
    private let sent = Date(timeIntervalSince1970: 1_766_400_000)

    // MARK: - Lire avant de garder

    func test_pollMissingFromMemory_isReadBeforeTheCopyIsMade() async throws {
        let bench = Bench()
        bench.answers = [poll()]

        let parcel = try await ready(source(poll: nil, bench))

        XCTAssertEqual(bench.reads, 1)
        XCTAssertEqual(parcel.reading?.message.poll?.options.map(\.text), ["Lyon", "Lomé"])
    }

    func test_pollAlreadyOnScreen_isNotReadAgain() async throws {
        let bench = Bench()

        let parcel = try await ready(source(poll: poll(), bench))

        XCTAssertEqual(bench.reads, 0)
        XCTAssertEqual(parcel.reading?.message.poll?.options.count, 2)
    }

    func test_messageThatIsNoPoll_readsNothing() async throws {
        let bench = Bench()

        _ = try await ready(source(type: "text", poll: nil, bench))

        XCTAssertEqual(bench.reads, 0)
    }

    /// Une réponse vide ne vaut pas une réponse : la copie n'aurait pas d'options.
    func test_pollThatDoesNotCome_orComesEmpty_makesNoCopy() async {
        let answers: [PollViewerResults?] = [nil, poll(options: [])]
        for answer in answers {
            let bench = Bench()
            bench.answers = [answer]

            guard case .unread(let reason) = await prepare(source(poll: nil, bench)) else {
                XCTFail("une copie sans options")
                continue
            }
            XCTAssertEqual(reason, PollCardCopy.unavailable)
        }
    }

    // MARK: - Le dire, et relire

    func test_unreadPoll_isSaid_andRetryReadsItAgain() async throws {
        let phone = KernelPhone(KernelGatewayDouble()), bench = Bench()
        bench.answers = [nil, poll()]
        let coordinator = coordinator(of: phone)

        await keep(bench, with: coordinator, on: phone)

        XCTAssertEqual(phone.said.stops, [PollCardCopy.unavailable])
        XCTAssertNil(coordinator.kernelBatch, "aucune feuille sur une copie sans options")
        XCTAssertNil(coordinator.lastOutcome, "dit une seule fois")

        phone.said.retry?()
        await until { phone.hasRetried }

        XCTAssertEqual(bench.reads, 2)
        XCTAssertEqual(phone.around.again?.message?.reading?.message.poll?.options.count, 2)
        XCTAssertEqual(phone.said.stops.count, 1)
    }

    func test_unreadPollAgain_isSaidAgain() async {
        let phone = KernelPhone(KernelGatewayDouble()), bench = Bench()
        bench.answers = [nil, nil]

        await keep(bench, with: coordinator(of: phone), on: phone)
        phone.said.retry?()
        await until { phone.said.stops.count == 2 }

        XCTAssertEqual(phone.said.stops, [PollCardCopy.unavailable, PollCardCopy.unavailable])
        XCTAssertFalse(phone.hasRetried)
    }

    /// Une autre feuille est ouverte : le toucher ne lit rien, mais « Réessayer » reste proposé et sert une fois la feuille fermée.
    func test_retryWhileAnotherSheetIsOpen_isOfferedAgain_andWorksOnceItIsClosed() async {
        let phone = KernelPhone(KernelGatewayDouble()), bench = Bench()
        bench.answers = [nil, poll()]
        let coordinator = coordinator(of: phone)
        await keep(bench, with: coordinator, on: phone)
        coordinator.kernelBatch = KernelKeepBatch(items: [.photo("quai.jpg")], owner: phone.around.account)

        phone.said.retry?()
        await until { phone.said.stops.count == 2 }

        XCTAssertEqual(phone.said.stops, [PollCardCopy.unavailable, PollCardCopy.unavailable])
        XCTAssertEqual(bench.reads, 1)

        coordinator.kernelBatch = nil
        phone.said.retry?()
        await until { phone.hasRetried }

        XCTAssertEqual(bench.reads, 2)
        XCTAssertTrue(phone.hasRetried)
    }

    /// Le même geste, lui, reste muet : la feuille déjà ouverte dit ce qui se passe.
    func test_aFirstTryWhileAnotherSheetIsOpen_saysNothing() async {
        let phone = KernelPhone(KernelGatewayDouble()), bench = Bench()
        let coordinator = coordinator(of: phone)
        coordinator.kernelBatch = KernelKeepBatch(items: [.photo("quai.jpg")], owner: phone.around.account)

        await keep(bench, with: coordinator, on: phone)

        XCTAssertTrue(phone.said.stops.isEmpty)
        XCTAssertEqual(bench.reads, 0)
    }

    /// Le message est au compte du geste : un autre ne le relit pas.
    func test_retryUnderAnotherAccount_readsNothing() async {
        let phone = KernelPhone(KernelGatewayDouble()), bench = Bench()
        bench.answers = [nil, poll()]

        await keep(bench, with: coordinator(of: phone), on: phone)
        phone.around.account = "compte-b"
        phone.said.retry?()
        for _ in 0..<20 { await Task.yield() }

        XCTAssertEqual(bench.reads, 1)
        XCTAssertFalse(phone.hasRetried)
    }

    // MARK: - Le magasin du fil

    func test_store_servesWhatItKnows_elseReadsIt_andSaysWhenItCannot() async {
        let service = MockPollService()
        let store = ConversationPollStore(conversationId: "c1", service: service, voted: Empty().eraseToAnyPublisher(),
                                          closed: Empty().eraseToAnyPublisher())
        let missing = await store.read("m1")
        XCTAssertNil(missing)

        service.resultsResult = .success(poll())
        let served = await store.read("m1"), known = await store.read("m1")

        XCTAssertEqual(served, poll())
        XCTAssertEqual(known, poll())
        XCTAssertEqual(store.polls["m1"], poll(), "la carte du fil en profite")
        XCTAssertEqual(service.resultsCallCount, 2)
    }

    // MARK: - Fabriques

    /// Ce que la passerelle répond, lecture après lecture.
    @MainActor
    private final class Bench {
        nonisolated deinit {}
        var answers: [PollViewerResults?] = []
        private(set) var reads = 0
        func read() -> PollViewerResults? {
            reads += 1
            return answers.isEmpty ? nil : answers.removeFirst()
        }
    }

    private struct NoFile: MediaSaveSourceResolving {
        func resolveLocalFile(for request: MediaSaveRequest) async throws -> URL { throw URLError(.fileDoesNotExist) }
    }

    private func poll(options: [PollOptionResult] = [PollOptionResult(id: "a", text: "Lyon", votes: 2), PollOptionResult(id: "b", text: "Lomé", votes: 1)]) -> PollViewerResults {
        PollViewerResults(results: PollResults(pollId: "p", messageId: "m1", conversationId: "c1", question: "Où ?", multipleChoice: false,
                                               anonymous: false, totalVoters: 3, options: options), myOptionIds: ["b"])
    }

    private func source(type: String = "poll", poll: PollViewerResults?, _ bench: Bench) -> KernelKeptSource {
        var source = KernelKeptSource(account: KernelKeptVaultTests.account,
                                      message: Message(id: "m1", conversationId: "c1", senderId: "p2", content: "Où ?", createdAt: sent),
                                      messageType: type, authorName: "Awa", keptAt: sent)
        source.poll = poll
        source.readPoll = { bench.read() }
        return source
    }

    private func prepare(_ source: KernelKeptSource) async -> KernelKeptPreparation {
        await KernelKeptPreparer.prepare(source, resolver: NoFile(), recheck: { nil })
    }

    private func ready(_ source: KernelKeptSource, file: StaticString = #filePath, line: UInt = #line) async throws -> KernelKeptParcel {
        guard case .ready(let parcel) = await prepare(source) else {
            XCTFail("le message ne se prépare pas", file: file, line: line)
            throw KernelCrypto.Failure.malformed
        }
        return parcel
    }

    private func coordinator(of phone: KernelPhone) -> MediaSaveCoordinator {
        MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { _ in false }, account: { [around = phone.around] in around.account })
    }

    private func keep(_ bench: Bench, with coordinator: MediaSaveCoordinator, on phone: KernelPhone) async {
        let source = source(poll: nil, bench)
        await coordinator.keepInKernel(messageId: "m1", keeper: phone.keeper) { [self] _ in await prepare(source) }
    }

    private func until(_ isDone: @MainActor () -> Bool) async {
        for _ in 0..<500 where !isDone() { try? await Task.sleep(for: .milliseconds(2)) }
    }
}
