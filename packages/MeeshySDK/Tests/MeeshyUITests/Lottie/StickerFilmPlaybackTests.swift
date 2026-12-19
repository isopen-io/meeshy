import XCTest
import Lottie
@testable import MeeshyUI

/// #22856 — ce qu'un film de sticker joue : la boucle entière, ou l'entrée une
/// fois puis la boucle seule.
@MainActor
final class StickerFilmPlaybackTests: XCTestCase {

    // MARK: - La loi

    func test_resolve_withoutEntrance_loopsTheWholeFilm() {
        let playback = StickerFilmPlayback.resolve(loopFrom: 0, startFrame: 0, endFrame: 90, entered: false)

        XCTAssertEqual(playback, StickerFilmPlayback(fromFrame: 0, toFrame: 90, loops: true, wholeFilm: true))
    }

    func test_resolve_withEntrance_playsTheWholeFilmOnceFirst() {
        let playback = StickerFilmPlayback.resolve(loopFrom: 48, startFrame: 0, endFrame: 108, entered: false)

        XCTAssertEqual(playback, StickerFilmPlayback(fromFrame: 0, toFrame: 108, loops: false, wholeFilm: false))
    }

    func test_resolve_onceEntered_loopsFromTheLoopStart() {
        let playback = StickerFilmPlayback.resolve(loopFrom: 48, startFrame: 0, endFrame: 108, entered: true)

        XCTAssertEqual(playback, StickerFilmPlayback(fromFrame: 48, toFrame: 108, loops: true, wholeFilm: false))
    }

    func test_resolve_countsTheLoopStartFromTheFirstFrameOfTheFilm() {
        let playback = StickerFilmPlayback.resolve(loopFrom: 48, startFrame: 10, endFrame: 118, entered: true)

        XCTAssertEqual(playback.fromFrame, 58)
        XCTAssertEqual(playback.toFrame, 118)
    }

    func test_resolve_loopStartOutsideTheFilm_loopsTheWholeFilm() {
        for loopFrom in [-5, 0, 90, 400] {
            let playback = StickerFilmPlayback.resolve(loopFrom: loopFrom, startFrame: 0, endFrame: 90, entered: false)

            XCTAssertEqual(playback, StickerFilmPlayback(fromFrame: 0, toFrame: 90, loops: true, wholeFilm: true), "loopFrom \(loopFrom)")
        }
    }

    func test_restFrame_isWhereTheLoopStarts() {
        XCTAssertEqual(StickerFilmPlayback.restFrame(loopFrom: 48, startFrame: 0, endFrame: 108), 48)
        XCTAssertEqual(StickerFilmPlayback.restFrame(loopFrom: 0, startFrame: 0, endFrame: 108), 0)
        XCTAssertEqual(StickerFilmPlayback.restFrame(loopFrom: 400, startFrame: 0, endFrame: 108), 0)
    }

    // MARK: - Ce que le lecteur demande à Lottie

    func test_mode_wholeFilm_playsExactlyAsALoopingLottieView() {
        let playback = StickerFilmPlayback.resolve(loopFrom: 0, startFrame: 0, endFrame: 90, entered: false)

        XCTAssertEqual(StickerFilmPlayer.mode(playback), .playing(.fromProgress(nil, toProgress: 1, loopMode: .loop)))
    }

    func test_mode_entrance_playsOnceToTheEnd() {
        let playback = StickerFilmPlayback.resolve(loopFrom: 48, startFrame: 0, endFrame: 108, entered: false)

        XCTAssertEqual(StickerFilmPlayer.mode(playback), .playing(.fromFrame(0, toFrame: 108, loopMode: .playOnce)))
    }

    func test_mode_afterTheEntrance_loopsTheLoopOnly() {
        let playback = StickerFilmPlayback.resolve(loopFrom: 48, startFrame: 0, endFrame: 108, entered: true)

        XCTAssertEqual(StickerFilmPlayer.mode(playback), .playing(.fromFrame(48, toFrame: 108, loopMode: .loop)))
    }
}
