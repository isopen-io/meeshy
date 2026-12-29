import XCTest
import MeeshySDK
@testable import Meeshy

/// #26782 — « Lecture automatique » du plein écran audio : désactivée par défaut, retenue par compte ; activée, la fin
/// d'un vocal passe au suivant ; désactivée, elle arrête. Un vocal qui s'efface ne part jamais seul.
@MainActor
final class AudioFullscreenAutoplayTests: XCTestCase {

    private func makeDefaults() -> UserDefaults {
        let suite = "AudioFullscreenAutoplayTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        addTeardownBlock { UserDefaults.standard.removePersistentDomain(forName: suite) }
        return defaults
    }

    private func voice(_ id: String, mayStartAlone: Bool = true) -> QueuedAudio {
        QueuedAudio(attachmentId: id, messageId: "m-\(id)", conversationId: "conv-1", fileUrl: "https://cdn/\(id).m4a",
                    durationMs: 5_000, senderName: "Ashley", senderAvatarURL: nil,
                    receivedAt: Date(timeIntervalSince1970: 1_700_000_000), mayStartAlone: mayStartAlone)
    }

    private func makePlaying(_ tail: [QueuedAudio], autoplay: AudioFullscreenAutoplay?) -> (ConversationAudioCoordinator, MockAudioPlaybackEngine) {
        let engine = MockAudioPlaybackEngine()
        let coordinator = ConversationAudioCoordinator(engine: engine)
        coordinator.trackEndDecider = autoplay
        coordinator.play(current: voice("a"), tail: tail, conversationName: "Équipe", conversationArtworkURL: nil)
        return (coordinator, engine)
    }

    private func makeAutoplay(isOn: Bool) -> AudioFullscreenAutoplay {
        let autoplay = AudioFullscreenAutoplay(memory: AudioFullscreenAutoplayMemory(defaults: makeDefaults(), account: "u1"))
        if isOn { autoplay.set(true) }
        return autoplay
    }

    private func finish(_ engine: MockAudioPlaybackEngine) async {
        engine.simulateFinishPlayback()
        for _ in 0..<5 { await Task.yield() }
    }

    // MARK: - La loi

    func test_upcoming_switchOff_isNothing() {
        XCTAssertEqual(AudioFullscreenAutoplayLaw.upcoming([voice("b"), voice("c")], isOn: false), [])
    }

    func test_upcoming_switchOn_isTheNextVoices() {
        XCTAssertEqual(AudioFullscreenAutoplayLaw.upcoming([voice("b"), voice("c")], isOn: true).map(\.attachmentId), ["b", "c"])
    }

    func test_upcoming_atTheLastVoice_isNothing() {
        XCTAssertEqual(AudioFullscreenAutoplayLaw.upcoming([], isOn: true), [])
    }

    func test_upcoming_switchOn_passesOverAVoiceThatVanishes() {
        let tail = [voice("flame", mayStartAlone: false), voice("c"), voice("d", mayStartAlone: false)]
        XCTAssertEqual(AudioFullscreenAutoplayLaw.upcoming(tail, isOn: true).map(\.attachmentId), ["c"])
    }

    func test_startsOnArrival_onlyTheTouchedPage_whenTheVoiceVanishes() {
        XCTAssertTrue(AudioFullscreenAutoplayLaw.startsOnArrival(mayStartAlone: true, isOpening: false))
        XCTAssertTrue(AudioFullscreenAutoplayLaw.startsOnArrival(mayStartAlone: false, isOpening: true), "on l'a touché pour l'écouter")
        XCTAssertFalse(AudioFullscreenAutoplayLaw.startsOnArrival(mayStartAlone: false, isOpening: false))
    }

    // MARK: - Ce qui s'efface ne part jamais seul

    private func message(flags: MessageEffectFlags = [], expiresAt: Date? = nil) -> Message {
        Message(id: "m1", conversationId: "conv-1", senderId: "u2", content: "", originalLanguage: "fr", expiresAt: expiresAt,
                effects: MessageEffects(flags: flags), createdAt: Date(), updatedAt: Date(),
                attachments: [MessageAttachment(id: "a1", fileName: "a.m4a", originalName: "a.m4a", mimeType: "audio/m4a",
                                                fileSize: 100, fileUrl: "https://cdn/a.m4a", width: nil, height: nil, duration: 4_200)])
    }

    func test_mayStartAlone_ordinaryVoice_only() {
        XCTAssertTrue(AudioFullscreenAutoplayLaw.mayStartAlone(message()))
        XCTAssertFalse(AudioFullscreenAutoplayLaw.mayStartAlone(message(flags: .viewOnce)))
        XCTAssertFalse(AudioFullscreenAutoplayLaw.mayStartAlone(message(flags: .ephemeral)))
        XCTAssertFalse(AudioFullscreenAutoplayLaw.mayStartAlone(message(flags: .ephemeralAfterRead)))
        XCTAssertFalse(AudioFullscreenAutoplayLaw.mayStartAlone(message(flags: .blurred)))
        XCTAssertFalse(AudioFullscreenAutoplayLaw.mayStartAlone(message(expiresAt: Date().addingTimeInterval(60))))
    }

    /// Le plein écran remplace la file du fil par la sienne : un vocal qui s'efface y reste protégé, donc muet sur
    /// l'écran verrouillé.
    func test_fullscreenQueue_keepsAVanishingVoiceProtected() {
        func queued(_ message: Message) -> QueuedAudio {
            let item = ConversationViewModel.AudioItem(id: "a1", attachment: message.attachments[0], message: message,
                                                       transcription: nil, translatedAudios: [])
            return AudioFullscreenSource(from: item).queuedAudio(urlString: "https://cdn/a.m4a")
        }
        XCTAssertFalse(queued(message()).isProtected)
        XCTAssertTrue(queued(message(flags: .viewOnce)).isProtected)
        XCTAssertTrue(queued(message(flags: .blurred)).isProtected)
        XCTAssertTrue(queued(message(expiresAt: Date().addingTimeInterval(60))).isProtected)
    }

    // MARK: - Le choix retenu

    func test_choice_isOffByDefault() {
        XCTAssertFalse(makeAutoplay(isOn: false).isOn)
    }

    func test_choice_survivesTheNextOpening() {
        let defaults = makeDefaults()
        AudioFullscreenAutoplay(memory: .init(defaults: defaults, account: "u1")).set(true)
        XCTAssertTrue(AudioFullscreenAutoplay(memory: .init(defaults: defaults, account: "u1")).isOn)

        AudioFullscreenAutoplay(memory: .init(defaults: defaults, account: "u1")).set(false)
        XCTAssertFalse(AudioFullscreenAutoplay(memory: .init(defaults: defaults, account: "u1")).isOn)
    }

    func test_choice_belongsToItsAccount() {
        let defaults = makeDefaults()
        AudioFullscreenAutoplay(memory: .init(defaults: defaults, account: "u1")).set(true)
        XCTAssertFalse(AudioFullscreenAutoplay(memory: .init(defaults: defaults, account: "u2")).isOn)
    }

    // MARK: - Le lecteur partagé

    func test_trackEnd_switchOff_stopsAtTheEnd() async {
        let autoplay = makeAutoplay(isOn: false)
        let (coordinator, engine) = makePlaying([voice("b")], autoplay: autoplay)

        await finish(engine)

        XCTAssertNil(coordinator.activeContext)
        XCTAssertEqual(engine.playCallCount, 1)
    }

    func test_trackEnd_switchOn_playsTheNextVoice() async {
        let autoplay = makeAutoplay(isOn: true)
        let (coordinator, engine) = makePlaying([voice("b")], autoplay: autoplay)

        await finish(engine)

        XCTAssertEqual(coordinator.activeContext?.attachmentId, "b")
        XCTAssertEqual(engine.lastPlayedUrl, "https://cdn/b.m4a")
    }

    func test_trackEnd_switchOn_neverLaunchesAVoiceThatVanishes() async {
        let autoplay = makeAutoplay(isOn: true)
        let (coordinator, engine) = makePlaying([voice("flame", mayStartAlone: false)], autoplay: autoplay)

        await finish(engine)

        XCTAssertNil(coordinator.activeContext)
        XCTAssertEqual(engine.playCallCount, 1)
    }

    func test_trackEnd_switchTurnedOffWhilePlaying_stopsAtTheEnd() async {
        let autoplay = makeAutoplay(isOn: true)
        let (coordinator, engine) = makePlaying([voice("b")], autoplay: autoplay)

        autoplay.set(false)
        await finish(engine)

        XCTAssertNil(coordinator.activeContext)
    }

    /// « Suivant » (écran verrouillé, AirPods) est un geste : l'interrupteur ne le retient pas.
    func test_playNext_switchOff_stillReachesTheNextVoice() {
        let autoplay = makeAutoplay(isOn: false)
        let (coordinator, _) = makePlaying([voice("b")], autoplay: autoplay)

        coordinator.playNext()

        XCTAssertEqual(coordinator.activeContext?.attachmentId, "b")
    }

    /// Le fil (#14899) et le mini-lecteur ne posent personne : leur file s'enchaîne comme avant.
    func test_trackEnd_withoutTheFullscreen_theThreadQueueStillAdvances() async {
        let (coordinator, engine) = makePlaying([voice("b", mayStartAlone: false)], autoplay: nil)

        await finish(engine)

        XCTAssertEqual(coordinator.activeContext?.attachmentId, "b")
    }

    func test_coordinator_neverKeepsTheFullscreenAlive() async {
        let coordinator = ConversationAudioCoordinator(engine: MockAudioPlaybackEngine())
        autoreleasepool {
            let autoplay = makeAutoplay(isOn: false)
            coordinator.trackEndDecider = autoplay
        }
        XCTAssertNil(coordinator.trackEndDecider)
    }

    func test_playingAnotherLanguage_keepsWhetherTheVoiceMayStartAlone() {
        XCTAssertFalse(voice("flame", mayStartAlone: false).playing(url: "https://cdn/x.m4a", language: "fr", isTranslated: true).mayStartAlone)
    }

    // MARK: - Le câblage

    func test_fullscreen_offersTheSwitch_andDecidesWhatFollows() throws {
        let view = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/AudioFullscreenView.swift"))
        XCTAssertTrue(view.contains("coordinator.trackEndDecider = autoplay"))
        XCTAssertTrue(view.contains("allAudioItems.count > 1"), "rien à enchaîner ⇒ pas d'interrupteur")
        let page = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/AudioFullscreenPage.swift"))
        XCTAssertTrue(page.contains("AudioFullscreenAutoplayToggle("))
        XCTAssertTrue(page.contains("lhs.autoplay?.isOn == rhs.autoplay?.isOn"))
        XCTAssertTrue(page.contains("arrive()"), "une page rejointe ne lance pas elle-même ce qui s'efface")
    }
}
