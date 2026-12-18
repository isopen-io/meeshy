import XCTest
import MeeshySDK
@testable import MeeshyUI

/// #24148 — un vocal écouté PAR-DESSUS un post, un réel ou une story : son
/// hôte a déjà mis ces médias en pause (`PlaybackInterruption` et
/// `interruptMeeshyPlayback`), et le moteur ne doit pas les détruire en
/// démarrant. Détruits, ils se relançaient aussitôt et coupaient le vocal.
@MainActor
final class PlaybackCoordinatorHeldMediaTests: XCTestCase {

    private final class PlainPlayer: StoppablePlayer {
        nonisolated deinit {}
        var stopped = 0
        func stop() { stopped += 1 }
    }

    private func loadedVideo() -> SharedAVPlayerManager {
        let manager = SharedAVPlayerManager.shared
        manager.activeURL = "https://cdn.example/held-video.mp4"
        addTeardownBlock { @MainActor in manager.stop() }
        return manager
    }

    private func registered(_ player: StoppablePlayer) {
        PlaybackCoordinator.shared.registerExternal(player)
        addTeardownBlock { @MainActor in PlaybackCoordinator.shared.unregisterExternal(player) }
    }

    func test_aVoiceOverHeldMedia_leavesTheVideoLoaded() {
        let video = loadedVideo()
        let voice = AudioPlaybackManager()
        voice.playsOverHeldMedia = true

        PlaybackCoordinator.shared.willStartPlaying(audio: voice)

        XCTAssertEqual(video.activeURL, "https://cdn.example/held-video.mp4",
                       "la vidéo en pause reste chargée : elle reprendra en place")
    }

    func test_aVoiceOverHeldMedia_leavesTheFrozenSceneAudioAlone() {
        let scene = PlainPlayer()
        registered(scene)
        let voice = AudioPlaybackManager()
        voice.playsOverHeldMedia = true

        PlaybackCoordinator.shared.willStartPlaying(audio: voice)

        XCTAssertEqual(scene.stopped, 0, "le son de la scène est gelé par l'interruption, pas arrêté")
    }

    func test_aVoiceOverHeldMedia_stillSilencesAnotherVoice() {
        let other = AudioPlaybackManager()
        PlaybackCoordinator.shared.register(other)
        addTeardownBlock { @MainActor in PlaybackCoordinator.shared.unregister(other) }
        other.isPlaying = true
        let voice = AudioPlaybackManager()
        voice.playsOverHeldMedia = true

        PlaybackCoordinator.shared.willStartPlaying(audio: voice)

        XCTAssertFalse(other.isPlaying, "deux vocaux ne parlent jamais ensemble")
    }

    func test_anOrdinaryVoice_stillTakesOverTheVideoAndTheScene() {
        let video = loadedVideo()
        let scene = PlainPlayer()
        registered(scene)
        let voice = AudioPlaybackManager()

        PlaybackCoordinator.shared.willStartPlaying(audio: voice)

        XCTAssertEqual(video.activeURL, "")
        XCTAssertEqual(scene.stopped, 1)
    }
}
