import XCTest
import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI
@testable import Meeshy

@MainActor
final class CoordinatedAudioPlayerTests: XCTestCase {

    private func makeQueued(_ id: String) -> QueuedAudio {
        QueuedAudio(attachmentId: id, messageId: "post-1", conversationId: "post-1",
                    fileUrl: "https://x/\(id).m4a", durationMs: 1000,
                    senderName: "Ashley", senderAvatarURL: nil, receivedAt: Date())
    }

    private func makeSUT(
        attachmentId: String, coordinator: ConversationAudioCoordinator
    ) -> CoordinatedAudioPlayer<EmptyView> {
        CoordinatedAudioPlayer(
            attachmentId: attachmentId,
            nowPlayingName: "Ashley",
            nowPlayingArtworkURL: nil,
            coordinatorForTesting: coordinator,
            makeQueuedAudio: { self.makeQueued(attachmentId) }
        ) { _, _ in EmptyView() }
    }

    func test_inactive_whenCoordinatorPlaysAnotherAttachment() {
        let coordinator = ConversationAudioCoordinator(engine: MockAudioPlaybackEngine())
        coordinator.test_setActiveContext(attachmentId: "other")
        let sut = makeSUT(attachmentId: "mine", coordinator: coordinator)
        XCTAssertFalse(sut.isActiveForTesting)
    }

    func test_active_whenCoordinatorPlaysThisAttachment() {
        let coordinator = ConversationAudioCoordinator(engine: MockAudioPlaybackEngine())
        coordinator.test_setActiveContext(attachmentId: "mine")
        let sut = makeSUT(attachmentId: "mine", coordinator: coordinator)
        XCTAssertTrue(sut.isActiveForTesting)
    }

    func test_playRequest_startsSingleItemQueueOnCoordinator() {
        let engine = MockAudioPlaybackEngine()
        let coordinator = ConversationAudioCoordinator(engine: engine)
        let sut = makeSUT(attachmentId: "mine", coordinator: coordinator)

        sut.requestPlayForTesting()

        XCTAssertEqual(coordinator.queueCount, 1)
        XCTAssertEqual(coordinator.activeContext?.attachmentId, "mine")
        XCTAssertEqual(coordinator.activeContext?.conversationName, "Ashley")
        XCTAssertEqual(engine.lastPlayedUrl, "https://x/mine.m4a")
    }

    // MARK: - Re-render isolation from engine ticks (mirrors AudioBubbleRouterTests)

    /// Mirror of `AudioBubbleRouterTests.test_router_onlyReactsToActiveContextChanges_notEngineTicks`
    /// for the standalone-surface routeur: `isActiveForTesting` reads
    /// `coordinator.activeContext?.attachmentId` directly, so tick-rate
    /// publishers (currentTime/progress/isPlaying) that don't mutate
    /// `activeContext` must never flip the routing decision.
    func test_isActiveForTesting_onlyReactsToActiveContextChanges_notEngineTicks() async {
        let engine = MockAudioPlaybackEngine()
        let coordinator = ConversationAudioCoordinator(engine: engine)
        let sut = makeSUT(attachmentId: "mine", coordinator: coordinator)

        XCTAssertFalse(sut.isActiveForTesting)

        // Engine ticks flow through the coordinator's @Published properties
        // via `wireEngineForwarding`, but none of them mutate `activeContext`.
        engine.currentTime = 0.5
        engine.progress = 0.1
        engine.isPlaying = true
        engine.currentTime = 1.0
        engine.progress = 0.2
        await Task.yield()
        XCTAssertFalse(sut.isActiveForTesting,
                       "engine tick must NOT flip the routing decision")

        // Genuine activeContext change — decision flips true.
        coordinator.test_setActiveContext(attachmentId: "mine")
        await Task.yield()
        XCTAssertTrue(sut.isActiveForTesting,
                      "activeContext change MUST flip the routing decision")

        // More ticks while active — still no flip back to false.
        engine.currentTime = 2.0
        engine.progress = 0.4
        await Task.yield()
        XCTAssertTrue(sut.isActiveForTesting,
                      "engine tick while active must NOT flip back to inactive")
    }

    // MARK: - #24648 — un vocal se relit autant de fois qu'on veut, d'affilée

    func test_rendered_commentVoice_pausedThenPlayed_resumesAndReplaysAfterItsEnd() throws {
        let (coordinator, engine) = makeRealCoordinator()
        let file = try ReplayVoiceFixture.file(seconds: 2)
        let attachment = ReplayVoiceFixture.attachment(id: "comment-voice-pause", fileUrl: file.absoluteString, duration: 2_000)
        let screen = RenderedScreen(makeCommentPlayer(attachment: attachment, coordinator: coordinator))
        defer { screen.dismount() }

        XCTAssertTrue(screen.activate(labeled: ReplayVoiceFixture.playLabel))
        XCTAssertTrue(pump { coordinator.activeContext?.attachmentId == attachment.id && engine.isPlaying })
        XCTAssertTrue(screen.activate(labeled: ReplayVoiceFixture.pauseLabel), "la pause doit être offerte pendant la lecture")
        XCTAssertTrue(pump { !engine.isPlaying }, "le toucher doit mettre en pause")
        XCTAssertTrue(screen.activate(labeled: ReplayVoiceFixture.playLabel))
        XCTAssertTrue(pump { coordinator.activeContext?.attachmentId == attachment.id && engine.isPlaying },
                      "après une pause, le toucher doit reprendre la lecture")
        XCTAssertTrue(pump(timeout: 6) { coordinator.activeContext == nil && !engine.isPlaying }, "le vocal doit aller à son terme")
        XCTAssertTrue(screen.activate(labeled: ReplayVoiceFixture.playLabel))
        XCTAssertTrue(pump { coordinator.activeContext?.attachmentId == attachment.id && engine.isPlaying },
                      "après son terme, le toucher doit relancer le vocal")
    }

    func test_rendered_commentVoice_playedToItsEnd_replaysOnEveryTap() throws {
        let (coordinator, engine) = makeRealCoordinator()
        let file = try ReplayVoiceFixture.file()
        let attachment = ReplayVoiceFixture.attachment(id: "comment-voice", fileUrl: file.absoluteString)
        let screen = RenderedScreen(makeCommentPlayer(attachment: attachment, coordinator: coordinator))
        defer { screen.dismount() }

        assertReplays(screen: screen, coordinator: coordinator, engine: engine, attachmentId: attachment.id)
    }

    func test_rendered_conversationVoice_playedToItsEnd_replaysOnEveryTap() throws {
        let (coordinator, engine) = makeRealCoordinator()
        let file = try ReplayVoiceFixture.file()
        let attachment = ReplayVoiceFixture.attachment(id: "conversation-voice", fileUrl: file.absoluteString)
        let queued = QueuedAudio(attachmentId: attachment.id, messageId: "m-1", conversationId: "c-1",
                                 fileUrl: file.absoluteString, durationMs: 400, senderName: "Ashley",
                                 senderAvatarURL: nil, receivedAt: Date())
        let screen = RenderedScreen(AudioBubbleRouter(
            attachmentId: attachment.id,
            attachment: attachment,
            accentColorHex: "FF6B6B",
            onPlayRequest: {
                coordinator.play(current: queued, tail: [], conversationName: "C", conversationArtworkURL: nil)
            },
            coordinatorForTesting: coordinator
        ))
        defer { screen.dismount() }

        assertReplays(screen: screen, coordinator: coordinator, engine: engine, attachmentId: attachment.id)
    }

    private func assertReplays(
        screen: RenderedScreen,
        coordinator: ConversationAudioCoordinator,
        engine: AudioPlaybackManager,
        attachmentId: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        for pass in 1...3 {
            XCTAssertTrue(screen.activate(labeled: ReplayVoiceFixture.playLabel),
                          "passe \(pass) : le bouton de lecture doit être offert", file: file, line: line)
            XCTAssertTrue(pump { coordinator.activeContext?.attachmentId == attachmentId && engine.isPlaying },
                          "passe \(pass) : le toucher doit relancer le vocal PAR le coordinateur", file: file, line: line)
            XCTAssertTrue(pump { coordinator.activeContext == nil && !engine.isPlaying },
                          "passe \(pass) : le vocal doit aller à son terme", file: file, line: line)
        }
    }

    /// Le lecteur d'un commentaire, tel que `CommentMediaView` le monte : la file d'un seul vocal,
    /// qui joue par-dessus le média tenu.
    private func makeCommentPlayer(
        attachment: MeeshyMessageAttachment, coordinator: ConversationAudioCoordinator
    ) -> CoordinatedAudioPlayer<AudioPlayerView> {
        CoordinatedAudioPlayer(
            attachmentId: attachment.id,
            nowPlayingName: "Ashley",
            coordinatorForTesting: coordinator,
            makeQueuedAudio: {
                QueuedAudio(attachmentId: attachment.id, messageId: "post-1", conversationId: "post-1",
                            fileUrl: attachment.fileUrl, durationMs: attachment.duration ?? 0, senderName: "Ashley",
                            senderAvatarURL: nil, receivedAt: Date(), playsOverMedia: true)
            }
        ) { external, onPlay in
            AudioPlayerView(attachment: attachment, context: .feedPost,
                            externalPlayer: external, onPlayRequest: onPlay)
        }
    }

    private func makeRealCoordinator() -> (ConversationAudioCoordinator, AudioPlaybackManager) {
        let engine = AudioPlaybackManager(registerWithCoordinator: false)
        let coordinator = ConversationAudioCoordinator(engine: engine, authentication: Just(true).eraseToAnyPublisher())
        return (coordinator, engine)
    }

    private func pump(timeout: TimeInterval = 4, until condition: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if condition() { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.02))
        }
        return condition()
    }
}

/// Un vocal court et lisible, sur le disque, pour les témoins de relecture (#24648).
enum ReplayVoiceFixture {
    static func file(seconds: Double = 0.4) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("replay-\(UUID().uuidString).wav")
        try wav(seconds: seconds).write(to: url)
        return url
    }

    static func attachment(id: String, fileUrl: String, duration: Int = 400) -> MeeshyMessageAttachment {
        MeeshyMessageAttachment(
            id: id, messageId: nil, fileName: "\(id).wav", originalName: "\(id).wav",
            mimeType: "audio/wav", fileSize: 6_444, filePath: "", fileUrl: fileUrl,
            duration: duration, uploadedBy: "sender", createdAt: Date(timeIntervalSince1970: 1_700_000_000)
        )
    }

    /// Les noms du bouton de lecture, lus dans le catalogue de MeeshyUI pour la langue du poste.
    static var playLabel: String { uiString("media.audio.play", fallback: "Lire l'audio") }
    static var pauseLabel: String { uiString("media.audio.pause", fallback: "Mettre l'audio en pause") }

    private static func uiString(_ key: String, fallback: String) -> String {
        let bundle = Bundle.main.url(forResource: "MeeshySDK_MeeshyUI", withExtension: "bundle").flatMap(Bundle.init(url:))
        return bundle?.localizedString(forKey: key, value: fallback, table: nil) ?? fallback
    }

    /// Du silence PCM 16 bits mono 8 kHz, 0,4 s par défaut.
    static func wav(seconds: Double = 0.4) -> Data {
        let samples = Int(seconds * 8_000), dataSize = samples * 2
        var data = Data()
        func u32(_ v: UInt32) { withUnsafeBytes(of: v.littleEndian) { data.append(contentsOf: $0) } }
        func u16(_ v: UInt16) { withUnsafeBytes(of: v.littleEndian) { data.append(contentsOf: $0) } }
        data.append(contentsOf: Array("RIFF".utf8)); u32(UInt32(36 + dataSize)); data.append(contentsOf: Array("WAVE".utf8))
        data.append(contentsOf: Array("fmt ".utf8)); u32(16); u16(1); u16(1); u32(8_000); u32(16_000); u16(2); u16(16)
        data.append(contentsOf: Array("data".utf8)); u32(UInt32(dataSize)); data.append(Data(count: dataSize))
        return data
    }
}
