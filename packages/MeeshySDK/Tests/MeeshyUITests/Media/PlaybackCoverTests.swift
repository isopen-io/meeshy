import XCTest
import MeeshySDK
@testable import MeeshyUI

/// #25966 — une vue de l'hôte recouvre ce qui joue : les sons s'arrêtent, la
/// vidéo garde sa place, et les lecteurs d'une scène se gèlent au lieu de mourir.
@MainActor
final class PlaybackCoverTests: XCTestCase {

    private final class PlainPlayer: StoppablePlayer {
        nonisolated deinit {}
        var stopped = 0
        func stop() { stopped += 1 }
    }

    private final class ScenePlayer: FreezingPlayer {
        nonisolated deinit {}
        var stopped = 0
        func stop() { stopped += 1 }
    }

    private func registered<Player: StoppablePlayer>(_ player: Player) -> Player {
        PlaybackCoordinator.shared.registerExternal(player)
        addTeardownBlock { @MainActor in PlaybackCoordinator.shared.unregisterExternal(player) }
        return player
    }

    func test_quietForCover_stopsAnOrdinaryPlayer_andLeavesASceneToFreeze() {
        let preview = registered(PlainPlayer())
        let scene = registered(ScenePlayer())

        PlaybackCoordinator.shared.quietForCover()

        XCTAssertEqual(preview.stopped, 1)
        XCTAssertEqual(scene.stopped, 0, "le son d'une story se gèle avec elle et reprend en place")
    }

    func test_quietForCover_keepsTheVideoLoaded() {
        let video = SharedAVPlayerManager.shared
        video.activeURL = "https://cdn.example/covered.mp4"
        addTeardownBlock { @MainActor in video.stop() }

        PlaybackCoordinator.shared.quietForCover()

        XCTAssertEqual(video.activeURL, "https://cdn.example/covered.mp4")
        XCTAssertFalse(video.isPlaying)
    }

    func test_interruption_endsOnlyWhenEveryHolderReleasedIt() {
        let interruption = PlaybackInterruption()

        interruption.begin(by: "imager")
        interruption.begin()
        interruption.end(by: "imager")
        XCTAssertTrue(interruption.isActive, "l'appel tient encore l'interruption")

        interruption.end()
        XCTAssertFalse(interruption.isActive)
    }

    func test_interruption_releasedTwice_staysReleased() {
        let interruption = PlaybackInterruption()
        interruption.begin(by: "imager")
        interruption.end(by: "imager")
        interruption.end(by: "imager")

        XCTAssertFalse(interruption.isActive)
        interruption.begin()
        XCTAssertTrue(interruption.isActive)
    }
}
