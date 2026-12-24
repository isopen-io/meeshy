import Combine
import MeeshySDK
import XCTest
@testable import Meeshy

/// « Transcrire », une seule porte (#26306) : l'invite sur refus, UNE reprise
/// après l'accord, et l'appareil seul en bout en bout.
@MainActor
final class VoiceTranscriptionDeskTests: XCTestCase {

    private struct ServerDown: Error {}

    private final class Gate: VoiceConsentGateProviding {
        var grantError: (any Error)?
        private(set) var grantCount = 0
        var isKnownGranted: Bool { false }
        func fetchMissing() async -> Bool { true }
        func grant() async throws {
            grantCount += 1
            if let grantError { throw grantError }
        }
    }

    private final class Server {
        var answers: [Result<Void, any Error>]
        private(set) var asked: [String] = []
        init(_ answers: [Result<Void, any Error>]) { self.answers = answers }
        func ask(_ id: String) throws {
            asked.append(id)
            if !answers.isEmpty { try answers.removeFirst().get() }
        }
    }

    private struct Fixture {
        let sut: VoiceTranscriptionDesk
        let server: Server
        let gate: Gate
        let engine: MockVoiceNoteTranscriptionEngine
        let toast: MockFeedbackToast
    }

    private static let refused = AttachmentConsentError(
        code: "AUDIO_TRANSCRIPTION_NOT_ENABLED", message: "", requiredConsents: ["voice-data"]
    )
    private let file = URL(fileURLWithPath: "/tmp/voix.m4a")
    private let thread = VoiceTranscriptionSurface.thread(conversationId: "conv-1")

    private func makeFixture(
        _ answers: [Result<Void, any Error>] = [], sealedConversations: Set<String> = [], now: @escaping () -> Date = Date.init
    ) -> Fixture {
        let server = Server(answers), gate = Gate()
        let engine = MockVoiceNoteTranscriptionEngine(), toast = MockFeedbackToast()
        let file = self.file
        let sut = VoiceTranscriptionDesk(
            askServer: { try server.ask($0) }, gate: gate, engine: engine,
            remembersEndToEnd: { sealedConversations.contains($0) },
            localFile: { $0 == file.absoluteString ? file : nil }, toast: toast, now: now
        )
        return Fixture(sut: sut, server: server, gate: gate, engine: engine, toast: toast)
    }

    private func voice(_ id: String = "att-1", language: String = "fr", sealed: Bool = false) -> TranscribableVoice {
        TranscribableVoice(
            attachmentId: id, messageId: "msg-1", conversationId: "conv-1", fileUrl: file.absoluteString,
            durationMs: 900, languageCode: language, isSealed: sealed
        )
    }

    private func recordEnded(_ sut: VoiceTranscriptionDesk) -> (ids: () -> [String], token: AnyCancellable) {
        final class Box { var ids: [String] = [] }
        let box = Box()
        return ({ box.ids }, sut.ended.sink { box.ids.append($0) })
    }

    // MARK: - En clair

    func test_transcribe_acceptedByTheServer_opensNoInvite() async {
        let f = makeFixture()

        let underway = await f.sut.transcribe(voice(), on: thread).value

        XCTAssertTrue(underway)
        XCTAssertEqual(f.server.asked, ["att-1"])
        XCTAssertNil(f.sut.refusal)
        XCTAssertTrue(f.engine.onDeviceOnlyFiles.isEmpty)
    }

    func test_transcribe_refusedForConsent_asksOnTheScreenThatAsked() async {
        let f = makeFixture([.failure(Self.refused)])

        let underway = await f.sut.transcribe(voice(), on: .page(attachmentId: "att-1")).value

        XCTAssertFalse(underway)
        XCTAssertTrue(f.sut.isAsking(on: .page(attachmentId: "att-1")))
        XCTAssertFalse(f.sut.isAsking(on: thread))
    }

    func test_transcribe_otherFailure_givesTheButtonBack_withoutInvite() async {
        let f = makeFixture([.failure(ServerDown())])
        let ended = recordEnded(f.sut)

        _ = await f.sut.transcribe(voice(), on: thread).value

        XCTAssertNil(f.sut.refusal)
        XCTAssertEqual(ended.ids(), ["att-1"])
    }

    func test_accept_grantsThenAsksAgainOnce() async {
        let f = makeFixture([.failure(Self.refused)])
        _ = await f.sut.transcribe(voice(), on: thread).value

        await f.sut.accept()?.value

        XCTAssertEqual(f.gate.grantCount, 1)
        XCTAssertEqual(f.server.asked, ["att-1", "att-1"])
        XCTAssertNil(f.sut.refusal)
        XCTAssertTrue(f.toast.errorMessages.isEmpty)
    }

    func test_accept_refusedAgain_failsWithoutReopeningTheInvite() async {
        let f = makeFixture([.failure(Self.refused), .failure(Self.refused)])
        let ended = recordEnded(f.sut)
        _ = await f.sut.transcribe(voice(), on: thread).value

        await f.sut.accept()?.value

        XCTAssertEqual(f.server.asked.count, 2)
        XCTAssertNil(f.sut.refusal)
        XCTAssertEqual(ended.ids(), ["att-1"])
        XCTAssertEqual(f.toast.errorMessages.count, 1)
    }

    func test_accept_grantFails_neverAsksTheServerAgain() async {
        let f = makeFixture([.failure(Self.refused)])
        f.gate.grantError = ServerDown()
        _ = await f.sut.transcribe(voice(), on: thread).value

        await f.sut.accept()?.value

        XCTAssertEqual(f.server.asked.count, 1)
        XCTAssertEqual(f.toast.errorMessages.count, 1)
    }

    func test_decline_grantsNothing_andGivesTheButtonBack() async {
        let f = makeFixture([.failure(Self.refused)])
        let ended = recordEnded(f.sut)
        _ = await f.sut.transcribe(voice(), on: thread).value

        f.sut.decline()

        XCTAssertNil(f.sut.refusal)
        XCTAssertEqual(f.gate.grantCount, 0)
        XCTAssertEqual(f.server.asked.count, 1)
        XCTAssertEqual(ended.ids(), ["att-1"])
    }

    func test_leave_closesTheQuestionOfThatScreenOnly() async {
        let f = makeFixture([.failure(Self.refused)])
        let ended = recordEnded(f.sut)
        _ = await f.sut.transcribe(voice(), on: thread).value

        f.sut.leave(.mediaHub)
        XCTAssertTrue(f.sut.isAsking(on: thread))

        f.sut.leave(thread)
        XCTAssertNil(f.sut.refusal)
        XCTAssertEqual(ended.ids(), ["att-1"])
    }

    // MARK: - De bout en bout

    func test_transcribe_sealed_usesTheDecryptedFile_andNeverTheServer() async {
        let f = makeFixture()
        var heard: [MessageTranscription] = []
        let token = f.sut.heard.sink { heard.append($0.transcription) }

        let underway = await f.sut.transcribe(voice(sealed: true), on: thread).value

        XCTAssertTrue(underway)
        XCTAssertEqual(f.engine.onDeviceOnlyFiles, [file])
        XCTAssertEqual(f.engine.transcribeCallCount, 0, "la reconnaissance ouverte peut passer par un service distant")
        XCTAssertEqual(heard.map(\.text), ["Bonjour à tous"])
        XCTAssertTrue(f.server.asked.isEmpty)
        token.cancel()
    }

    func test_transcribe_sealed_failure_neverFallsBackToTheServer() async {
        let f = makeFixture()
        f.engine.transcribeResult = .failure(ServerDown())
        let ended = recordEnded(f.sut)

        let underway = await f.sut.transcribe(voice(sealed: true), on: thread).value

        XCTAssertFalse(underway)
        XCTAssertTrue(f.server.asked.isEmpty)
        XCTAssertNil(f.sut.refusal)
        XCTAssertEqual(ended.ids(), ["att-1"])
    }

    func test_transcribe_conversationRememberedEndToEnd_neverAsksTheServer() async {
        let f = makeFixture(sealedConversations: ["conv-1"])

        _ = await f.sut.transcribe(voice(), on: thread).value

        XCTAssertTrue(f.server.asked.isEmpty)
        XCTAssertEqual(f.engine.onDeviceOnlyFiles, [file])
    }

    func test_action_sealed_languageTheDeviceLacks_isAbsent() {
        let f = makeFixture()

        XCTAssertNil(f.sut.action(for: voice(language: "ln", sealed: true), on: thread))
        XCTAssertNotNil(f.sut.action(for: voice(language: "fr", sealed: true), on: thread))
        XCTAssertNotNil(f.sut.action(for: voice(language: "ln"), on: thread))
    }

    func test_offers_missingLanguage_isAskedAgainOnlyAfterAWhile() {
        final class Clock { var date = Date(timeIntervalSince1970: 0) }
        let clock = Clock()
        let f = makeFixture(now: { clock.date })
        let sealed = voice(language: "ln", sealed: true)

        XCTAssertFalse(f.sut.offers(sealed))
        f.engine.onDeviceLanguages.insert("ln")
        XCTAssertFalse(f.sut.offers(sealed))
        XCTAssertEqual(f.engine.onDeviceLocaleCallCount, 1)

        clock.date = clock.date.addingTimeInterval(VoiceTranscriptionDesk.unavailableMemory + 1)
        XCTAssertTrue(f.sut.offers(sealed))
    }
}
