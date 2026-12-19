import XCTest
import Combine
import MeeshySDK
@testable import Meeshy

@MainActor
final class ConversationAudioInterruptionTests: XCTestCase {

    private func makeSUT() -> (sut: ConversationAudioCoordinator, engine: MockAudioPlaybackEngine) {
        let engine = MockAudioPlaybackEngine()
        let sut = ConversationAudioCoordinator(engine: engine)
        sut.test_setActiveContext(attachmentId: "att-1")
        return (sut, engine)
    }

    /// Laisse le pipeline `isPlayingPublisher → @Published isPlaying` se vider.
    private func drainMainQueue() async {
        for _ in 0..<3 { await Task.yield() }
    }

    func test_interruptionBegan_whilePlaying_pausesEngine() async {
        let (sut, engine) = makeSUT()
        engine.isPlaying = true
        await drainMainQueue()

        sut.handleSessionEvent(.interruptionBegan)

        XCTAssertEqual(engine.pauseCallCount, 1)
    }

    func test_interruptionEndedShouldResume_afterBegan_resumesEngine() async {
        let (sut, engine) = makeSUT()
        engine.isPlaying = true
        await drainMainQueue()
        sut.handleSessionEvent(.interruptionBegan)
        await drainMainQueue()

        sut.handleSessionEvent(.interruptionEndedShouldResume)

        XCTAssertEqual(engine.resumeFromInterruptionCallCount, 1)
    }

    func test_interruptionEndedShouldResume_withoutBegan_doesNotResume() async {
        let (sut, engine) = makeSUT()

        sut.handleSessionEvent(.interruptionEndedShouldResume)

        XCTAssertEqual(engine.resumeFromInterruptionCallCount, 0)
    }

    func test_routeChangedOldDeviceUnavailable_pausesWithoutArmedResume() async {
        let (sut, engine) = makeSUT()
        engine.isPlaying = true
        await drainMainQueue()

        sut.handleSessionEvent(.routeChangedOldDeviceUnavailable)
        await drainMainQueue()
        sut.handleSessionEvent(.interruptionEndedShouldResume)

        XCTAssertEqual(engine.pauseCallCount, 1)
        XCTAssertEqual(engine.resumeFromInterruptionCallCount, 0)
    }

    func test_eventsIgnored_whileSuspendedByMeeshyCall() async {
        let (sut, engine) = makeSUT()
        engine.isPlaying = true
        await drainMainQueue()
        sut.suspendForSystemCall()

        sut.handleSessionEvent(.interruptionBegan)

        XCTAssertEqual(engine.pauseCallCount, 0)
    }

    func test_callEndedShouldResume_isIgnored_noDoubleResume() async {
        let (sut, engine) = makeSUT()
        engine.isPlaying = true
        await drainMainQueue()

        sut.handleSessionEvent(.callEndedShouldResume)

        XCTAssertEqual(engine.resumeFromInterruptionCallCount, 0)
        XCTAssertEqual(engine.pauseCallCount, 0)
    }

    /// Une interruption armée AVANT le retrait des AirPods ne doit pas survivre à
    /// ce retrait : `.routeChangedOldDeviceUnavailable` doit désarmer
    /// inconditionnellement, sinon `.interruptionEndedShouldResume` relance la
    /// lecture alors que les AirPods sont débranchés.
    func test_routeChangedDuringInterruption_disarmsResume() async {
        let (sut, engine) = makeSUT()
        engine.isPlaying = true
        await drainMainQueue()
        sut.handleSessionEvent(.interruptionBegan)
        await drainMainQueue()

        sut.handleSessionEvent(.routeChangedOldDeviceUnavailable)
        sut.handleSessionEvent(.interruptionEndedShouldResume)

        XCTAssertEqual(engine.resumeFromInterruptionCallCount, 0)
    }

    /// Une interruption armée avant un appel Meeshy (CallKit) ne doit pas
    /// survivre à la frontière de suspension : sinon un `.interruptionEndedShouldResume`
    /// tardif renverserait la décision de `resumeAfterSystemCall()`.
    func test_interruptionArmedFlag_clearedBySuspendForSystemCall() async {
        let (sut, engine) = makeSUT()
        engine.isPlaying = true
        await drainMainQueue()
        sut.handleSessionEvent(.interruptionBegan)

        sut.suspendForSystemCall()
        sut.resumeAfterSystemCall()
        sut.handleSessionEvent(.interruptionEndedShouldResume)

        XCTAssertEqual(engine.resumeFromInterruptionCallCount, 0)
    }

    // MARK: - #11040 — la décision de l'utilisateur, et le retour sans signal

    func test_userRelaunchDuringInterruption_leavesNothingToResume() async {
        let (sut, engine) = makeSUT()
        engine.isPlaying = true
        await drainMainQueue()
        sut.handleSessionEvent(.interruptionBegan)
        await drainMainQueue()

        sut.togglePlayPause()
        sut.handleSessionEvent(.interruptionEndedShouldResume)

        XCTAssertEqual(engine.resumeFromInterruptionCallCount, 0)
    }

    func test_returnToForeground_onceTheOtherSoundStopped_resumes() async {
        let (sut, engine) = makeSUT()
        sut.otherAudioIsPlaying = { false }
        engine.isPlaying = true
        await drainMainQueue()
        sut.handleSessionEvent(.interruptionBegan)
        await drainMainQueue()

        sut.handleReturnToForeground()

        XCTAssertEqual(engine.resumeFromInterruptionCallCount, 1)
    }

    func test_returnToForeground_whileTheOtherSoundStillPlays_waits() async {
        let (sut, engine) = makeSUT()
        sut.otherAudioIsPlaying = { true }
        engine.isPlaying = true
        await drainMainQueue()
        sut.handleSessionEvent(.interruptionBegan)
        await drainMainQueue()

        sut.handleReturnToForeground()

        XCTAssertEqual(engine.resumeFromInterruptionCallCount, 0)
    }

    func test_returnToForeground_withoutInterruption_resumesNothing() async {
        let (sut, engine) = makeSUT()
        sut.otherAudioIsPlaying = { false }

        sut.handleReturnToForeground()

        XCTAssertEqual(engine.resumeFromInterruptionCallCount, 0)
    }

    // MARK: - #24148 — un vocal écouté par-dessus un post, un réel ou une story

    private final class FakeListening: MeeshyListeningProviding {
        nonisolated deinit {}
        var steps: [String] = []
        var playsWhenPaused: [Int] = []
        weak var engine: MockAudioPlaybackEngine?
        func pauseListening() {
            steps.append("pause")
            playsWhenPaused.append(engine?.playCallCount ?? -1)
        }
        func resumeListening() { steps.append("resume") }
    }

    private func makeHeldSUT() -> (sut: ConversationAudioCoordinator, engine: MockAudioPlaybackEngine, media: FakeListening) {
        let engine = MockAudioPlaybackEngine()
        let sut = ConversationAudioCoordinator(engine: engine)
        let media = FakeListening()
        media.engine = engine
        sut.mediaHold = MediaUnderVoiceHold(listening: media)
        return (sut, engine, media)
    }

    private func voice(overMedia: Bool, id: String = "voice-1") -> QueuedAudio {
        QueuedAudio(
            attachmentId: id, messageId: "comment-1", conversationId: "comment-1",
            fileUrl: "https://cdn/\(id).m4a", durationMs: 4_000, senderName: "Alice",
            senderAvatarURL: nil, receivedAt: Date(timeIntervalSince1970: 1_700_000_000),
            playsOverMedia: overMedia
        )
    }

    func test_aCommentVoice_pausesTheMediaUnderneath_beforeItStarts() {
        let (sut, engine, media) = makeHeldSUT()

        sut.play(current: voice(overMedia: true), tail: [], conversationName: "Alice", conversationArtworkURL: nil)

        XCTAssertEqual(media.steps, ["pause"])
        XCTAssertEqual(media.playsWhenPaused, [0], "la story se fige AVANT que le vocal prenne la parole")
        XCTAssertTrue(engine.playsOverHeldMedia, "le moteur ne détruit pas ce que l'hôte a mis en pause")
    }

    func test_anOrdinaryVoiceNote_neverHoldsTheMedia() {
        let (sut, engine, media) = makeHeldSUT()

        sut.play(current: voice(overMedia: false), tail: [], conversationName: "Team", conversationArtworkURL: nil)

        XCTAssertEqual(media.steps, [])
        XCTAssertFalse(engine.playsOverHeldMedia)
    }

    func test_theCommentVoiceEnding_resumesTheMedia() async {
        let (sut, engine, media) = makeHeldSUT()
        sut.play(current: voice(overMedia: true), tail: [], conversationName: "Alice", conversationArtworkURL: nil)

        engine.onPlaybackFinished?()
        await drainMainQueue()

        XCTAssertEqual(media.steps, ["pause", "resume"])
    }

    func test_pausingTheCommentVoice_resumesTheMedia_andPlayingAgainHoldsItAgain() {
        let (sut, engine, media) = makeHeldSUT()
        sut.play(current: voice(overMedia: true), tail: [], conversationName: "Alice", conversationArtworkURL: nil)

        engine.togglePlayPause()
        XCTAssertEqual(media.steps, ["pause", "resume"])

        engine.togglePlayPause()
        XCTAssertEqual(media.steps, ["pause", "resume", "pause"])
    }

    func test_closingTheCommentVoice_resumesTheMedia() {
        let (sut, _, media) = makeHeldSUT()
        sut.play(current: voice(overMedia: true), tail: [], conversationName: "Alice", conversationArtworkURL: nil)

        sut.close()

        XCTAssertEqual(media.steps, ["pause", "resume"])
    }

    /// Changer de langue recharge la piste : le moteur retombe à l'arrêt le
    /// temps du chargement. La story ne doit pas repartir dans cet intervalle —
    /// elle reprendrait le son et couperait le vocal qui arrive.
    func test_switchingTheVoiceLanguage_keepsTheMediaHeldWhileTheTrackLoads() {
        let (sut, engine, media) = makeHeldSUT()
        sut.play(current: voice(overMedia: true), tail: [], conversationName: "Alice", conversationArtworkURL: nil)
        engine.autoPlayOnPlayCall = false

        sut.playVariant(urlString: "https://cdn/voice-1-en.m4a", language: "en", isTranslated: true)
        engine.isPlaying = false
        engine.isPlaying = true

        XCTAssertEqual(media.steps, ["pause"])
        XCTAssertTrue(sut.activeTrack?.playsOverMedia == true, "la variante garde la nature de la voix")
    }

    func test_aVoiceThatNeverLoads_stillGivesTheMediaBack() async {
        let (sut, engine, media) = makeHeldSUT()
        engine.autoPlayOnPlayCall = false
        sut.play(current: voice(overMedia: true), tail: [], conversationName: "Alice", conversationArtworkURL: nil)

        engine.onPlaybackFinished?()
        await drainMainQueue()

        XCTAssertEqual(media.steps, ["pause", "resume"])
    }

    /// L'interruption que le vocal vient d'émettre lui revient par les
    /// événements de la session : elle ne doit pas le mettre en pause. Une
    /// autre (un talkie qui parle) le peut toujours.
    func test_theVoicesOwnInterruption_doesNotPauseIt_butTheNextOneDoes() async {
        let (sut, engine, _) = makeHeldSUT()
        sut.play(current: voice(overMedia: true), tail: [], conversationName: "Alice", conversationArtworkURL: nil)
        await drainMainQueue()

        sut.handleSessionEvent(.interruptionBegan)
        XCTAssertEqual(engine.pauseCallCount, 0)

        sut.handleSessionEvent(.interruptionBegan)
        XCTAssertEqual(engine.pauseCallCount, 1)
    }
}
