import MediaPlayer
import XCTest
@testable import Meeshy

/// **Un vocal ne nomme pas sa conversation protégée hors d'elle** (#26800) : ni l'écran verrouillé, ni l'activité en
/// direct, ni le mini-lecteur quand elle est rangée dans le Kernel.
@MainActor
final class ProtectedAudioNamesTests: XCTestCase {

    override func tearDown() async throws {
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        try await super.tearDown()
    }

    private func context(title: String? = nil) -> ActiveAudioContext {
        ActiveAudioContext(
            attachmentId: "att-1", messageId: "msg-1", conversationId: "conv-1",
            conversationName: "Famille", conversationArtworkURL: "https://cdn/famille.jpg",
            senderName: "Alice", senderAvatarURL: "https://cdn/alice.jpg", durationMs: 5_000,
            receivedAt: Date(timeIntervalSince1970: 1_700_000_000), title: title
        )
    }

    private func makePlayingSUT(locks: DeclaredKernelChats) -> ConversationAudioCoordinator {
        let engine = MockAudioPlaybackEngine()
        let sut = ConversationAudioCoordinator(engine: engine)
        sut.conversationLocks = locks
        sut.play(
            current: QueuedAudio(
                attachmentId: "att-1", messageId: "msg-1", conversationId: "conv-1", fileUrl: "https://cdn/a1.m4a",
                durationMs: 5_000, senderName: "Alice", senderAvatarURL: nil,
                receivedAt: Date(timeIntervalSince1970: 1_700_000_000)),
            tail: [], conversationName: "Famille", conversationArtworkURL: nil
        )
        engine.isPlaying = true
        return sut
    }

    private func card(_ isExpected: ([String: Any]) -> Bool) async -> [String: Any]? {
        let deadline = Date().addingTimeInterval(5)
        while Date() < deadline {
            if let info = MPNowPlayingInfoCenter.default().nowPlayingInfo, isExpected(info) { return info }
            try? await Task.sleep(for: .milliseconds(20))
        }
        return MPNowPlayingInfoCenter.default().nowPlayingInfo
    }

    private func words(of info: [String: Any]?) -> String {
        [MPMediaItemPropertyTitle, MPMediaItemPropertyArtist, MPMediaItemPropertyAlbumTitle]
            .compactMap { info?[$0] as? String }.joined(separator: " | ")
    }

    // MARK: - Ce qui se tait

    func test_onLockScreen_anOrdinaryChat_keepsItsNames() {
        XCTAssertEqual(context().onLockScreen(DeclaredKernelChats()), context())
    }

    func test_onLockScreen_aChatWithACode_tellsNeitherChatNorPersonNorPhoto() {
        let shown = context().onLockScreen(DeclaredKernelChats(["conv-1"]))

        XCTAssertEqual(shown.conversationName, ProtectedConversationName.neutral)
        XCTAssertEqual(shown.senderName, MediaKindLabel.voiceMessageTitle())
        XCTAssertNil(shown.senderAvatarURL)
        XCTAssertNil(shown.conversationArtworkURL)
        XCTAssertEqual(shown.conversationId, "conv-1", "le toucher mène toujours au fil")
    }

    func test_onLockScreen_aSoundFile_losesItsFileNameToo() {
        let shown = context(title: "Réunion licenciements.mp3").onLockScreen(DeclaredKernelChats(["conv-1"]))

        XCTAssertNil(shown.title)
        XCTAssertEqual(shown.senderName, MediaKindLabel.name(.audio))
    }

    func test_outsideKernel_onlyAChatInTheKernelLosesItsName() {
        XCTAssertEqual(context().outsideKernel(DeclaredKernelChats()), context())

        let shown = context().outsideKernel(DeclaredKernelChats(["conv-1"]))
        XCTAssertEqual(shown.displayLines.primary, MediaKindLabel.voiceMessageTitle())
        XCTAssertEqual(shown.displayLines.secondary, ProtectedConversationName.neutral)
        let spoken = MiniAudioPlayerBar.nowPlayingAccessibilityLabel(for: shown)
        XCTAssertFalse(spoken.contains("Alice") || spoken.contains("Famille"))
    }

    func test_aRecordingInProgress_namesOnlyAnOrdinaryChat() {
        XCTAssertEqual(ProtectedConversationName.onLockScreen("Famille", of: "conv-1", locks: DeclaredKernelChats()), "Famille")
        XCTAssertEqual(ProtectedConversationName.onLockScreen("Famille", of: "conv-1", locks: DeclaredKernelChats(["conv-1"])),
                       ProtectedConversationName.neutral)
    }

    // MARK: - Où cela se lit

    func test_theSystemCard_neverNamesAProtectedChat() async {
        let sut = makePlayingSUT(locks: DeclaredKernelChats(["conv-1"]))
        sut.activateNowPlayingBridge()

        let shown = words(of: await card { _ in true })

        XCTAssertTrue(shown.contains(ProtectedConversationName.neutral), shown)
        XCTAssertFalse(shown.contains("Famille") || shown.contains("Alice"), shown)
    }

    func test_theSystemCard_losesTheNames_whenTheChatGetsItsCodeWhilePlaying() async {
        let locks = DeclaredKernelChats()
        let sut = makePlayingSUT(locks: locks)
        sut.activateNowPlayingBridge()
        let before = words(of: await card { _ in true })
        XCTAssertTrue(before.contains("Famille"), before)

        locks.ids = ["conv-1"]
        NotificationCenter.default.post(name: .conversationContentLocksDidChange, object: nil)

        let after = words(of: await card { !self.words(of: $0).contains("Famille") })
        XCTAssertFalse(after.contains("Famille") || after.contains("Alice"), after)
    }

    func test_theLiveActivity_tellsNeitherChatNorPerson() throws {
        let sut = makePlayingSUT(locks: DeclaredKernelChats(["conv-1"]))

        let track = try XCTUnwrap(VoicePlaybackLiveActivityCoordinator.track(from: sut))

        XCTAssertEqual(track.conversationName, ProtectedConversationName.neutral)
        XCTAssertEqual(track.senderName, MediaKindLabel.voiceMessageTitle())
        XCTAssertNil(VoicePlaybackActivityLaw.avatar(for: track))
    }
}
