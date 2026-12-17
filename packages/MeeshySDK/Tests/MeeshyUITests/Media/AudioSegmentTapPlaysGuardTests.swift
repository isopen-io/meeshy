import XCTest

/// **Toucher un segment de transcription LANCE la lecture (#24125).**
///
/// `AudioPlaybackManager.seekToTime` est muet tant qu'aucun moteur n'est chargé
/// (`guard let player`). Les segments appelaient `seekToTime` directement : un
/// segment touché avant le premier play ne faisait rien, et « lire depuis ce
/// passage » n'existait qu'après avoir lancé l'audio à la main. Le moteur réel
/// n'est pas atteignable sans média : ces gardes lisent la source.
final class AudioSegmentTapPlaysGuardTests: XCTestCase {

    private func source(_ relativePath: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // Media/
            .deletingLastPathComponent()   // MeeshyUITests/
            .deletingLastPathComponent()   // Tests/
            .deletingLastPathComponent()   // MeeshySDK/
            .appendingPathComponent(relativePath)
        return try String(contentsOf: url, encoding: .utf8)
    }

    private func body(of signature: String, in text: String) throws -> String {
        let start = try XCTUnwrap(text.range(of: signature), "\(signature) introuvable")
        let rest = text[start.upperBound...]
        let end = rest.range(of: "\n    }\n")?.lowerBound ?? rest.endIndex
        return String(rest[..<end])
    }

    func test_lesSegments_passentParPlayFromSegment_jamaisParSeekToTimeSeul() throws {
        let transcription = try source("Sources/MeeshyUI/Media/AudioPlayerView+Transcription.swift")
        XCTAssertTrue(transcription.contains("playFromSegment(segment.startTime)"))
        XCTAssertTrue(transcription.contains("playFromSegment(single.startTime)"))
        XCTAssertFalse(transcription.contains("player.seekToTime(segment.startTime)"),
                       "un segment touché avant le premier play redeviendrait muet")
        XCTAssertFalse(transcription.contains("player.seekToTime(single.startTime)"))
    }

    func test_playFromSegment_lanceLaLecture_quandLaPisteNestPasChargee() throws {
        let view = try source("Sources/MeeshyUI/Media/AudioPlayerView.swift")
        let play = try body(of: "func playFromSegment(_ start: Double) {", in: view)
        XCTAssertTrue(play.contains("pendingSegmentStart = start"))
        XCTAssertTrue(play.contains("handlePlayTap()"),
                      "le toucher doit passer par le même chemin que le bouton play (file, disponibilité)")
    }

    func test_laPositionEnAttente_sAppliqueQuandLaLecturePart() throws {
        let view = try source("Sources/MeeshyUI/Media/AudioPlayerView.swift")
        let follow = try body(of: "private func followPlayback(_ playing: Bool) {", in: view)
        XCTAssertTrue(follow.contains("player.seekToTime(start)"))
        XCTAssertTrue(follow.contains("pendingSegmentStart = nil"),
                      "une position appliquée une fois ne doit pas resauter à chaque reprise")
    }
}
