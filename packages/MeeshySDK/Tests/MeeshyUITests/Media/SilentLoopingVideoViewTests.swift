import XCTest
import AVFoundation
@testable import MeeshyUI

/// #26356 — une vidéo de fond est muette par CONSTRUCTION : elle ne porte aucune piste audio, donc rien ne réclame
/// la session audio et la musique en cours continue. Un seul lecteur, qui tourne en boucle et se libère.
@MainActor
final class SilentLoopingVideoViewTests: XCTestCase {

    func test_alone_keepsTheImage_andLeavesTheSoundBehind() async throws {
        let source = try await Self.filmWithSound()
        let sounds = try await source.loadTracks(withMediaType: .audio)
        XCTAssertEqual(sounds.count, 1, "le témoin part d'un film sonore")

        let film = await SilentVideoTrack.alone(from: source)
        let silent = try XCTUnwrap(film)

        let images = try await silent.loadTracks(withMediaType: .video)
        let kept = try await silent.loadTracks(withMediaType: .audio)
        XCTAssertEqual(images.count, 1)
        XCTAssertTrue(kept.isEmpty)
    }

    func test_show_loopsOneMutedPlayer_pausesItOnTheSameFile_andTearDownFreesIt() async throws {
        let url = try await Self.movie()
        let view = SilentLoopingVideoUIView()
        view.show(url, plays: true)
        try await Self.waitUntil { view.player != nil }
        let player = try XCTUnwrap(view.player)
        XCTAssertTrue(player.isMuted)
        XCTAssertFalse(player.allowsExternalPlayback)
        XCTAssertFalse(player.preventsDisplaySleepDuringVideoPlayback, "un décor ne tient pas l'écran allumé")
        XCTAssertNotEqual(player.rate, 0)

        view.show(url, plays: false)
        XCTAssertEqual(player.rate, 0)
        XCTAssertTrue(view.player === player, "le même fichier garde son lecteur")

        view.tearDown()
        XCTAssertNil(view.player)
    }

    func test_show_anUnreadableFile_mountsNoPlayer() async throws {
        let url = Self.temporary("txt")
        try Data("pas une vidéo".utf8).write(to: url)
        let film = await SilentVideoTrack.alone(from: AVURLAsset(url: url))
        XCTAssertNil(film)
    }

    // MARK: - Fixtures

    private static func temporary(_ ext: String) -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("fond-\(UUID().uuidString).\(ext)")
    }

    private static func waitUntil(_ condition: () -> Bool) async throws {
        for _ in 0..<300 where !condition() { try await Task.sleep(nanoseconds: 10_000_000) }
    }

    private static func movie() async throws -> URL {
        let url = temporary("mp4")
        try await PosterFixture.write(to: url, segments: [(seconds: 0.5, bgra: (0, 0, 255, 255))])
        return url
    }

    private static func tone() throws -> URL {
        let url = temporary("caf")
        let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 44_100, channels: 1))
        let file = try AVAudioFile(forWriting: url, settings: format.settings)
        let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 22_050))
        buffer.frameLength = 22_050
        try file.write(from: buffer)
        return url
    }

    private static func filmWithSound() async throws -> AVMutableComposition {
        let film = AVMutableComposition()
        try await add(.video, of: try await movie(), to: film)
        try await add(.audio, of: try tone(), to: film)
        return film
    }

    private static func add(_ mediaType: AVMediaType, of url: URL, to film: AVMutableComposition) async throws {
        let asset = AVURLAsset(url: url)
        let loaded = try await asset.loadTracks(withMediaType: mediaType).first
        let track = try XCTUnwrap(loaded)
        let range = try await track.load(.timeRange)
        let target = try XCTUnwrap(film.addMutableTrack(withMediaType: mediaType, preferredTrackID: kCMPersistentTrackID_Invalid))
        try target.insertTimeRange(range, of: track, at: .zero)
    }
}
