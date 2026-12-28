import XCTest
import Lottie
import SwiftUI
import UIKit
@testable import MeeshyUI

/// #22856 — ce qu'un film de sticker joue : la boucle entière, ou l'entrée une
/// fois puis la boucle seule.
@MainActor
final class StickerFilmPlaybackTests: XCTestCase {

    // MARK: - La loi

    func test_resolve_withoutEntrance_loopsTheWholeFilm() {
        let playback = StickerFilmPlayback.resolve(loopFrom: 0, startFrame: 0, endFrame: 90, entered: false)

        XCTAssertEqual(playback, StickerFilmPlayback(fromFrame: 0, toFrame: 90, loops: true))
    }

    func test_resolve_withEntrance_playsTheWholeFilmOnceFirst() {
        let playback = StickerFilmPlayback.resolve(loopFrom: 48, startFrame: 0, endFrame: 108, entered: false)

        XCTAssertEqual(playback, StickerFilmPlayback(fromFrame: 0, toFrame: 108, loops: false))
    }

    func test_resolve_onceEntered_loopsFromTheLoopStart() {
        let playback = StickerFilmPlayback.resolve(loopFrom: 48, startFrame: 0, endFrame: 108, entered: true)

        XCTAssertEqual(playback, StickerFilmPlayback(fromFrame: 48, toFrame: 108, loops: true))
    }

    func test_resolve_countsTheLoopStartFromTheFirstFrameOfTheFilm() {
        let playback = StickerFilmPlayback.resolve(loopFrom: 48, startFrame: 10, endFrame: 118, entered: true)

        XCTAssertEqual(playback.fromFrame, 58)
        XCTAssertEqual(playback.toFrame, 118)
    }

    func test_resolve_loopStartOutsideTheFilm_loopsTheWholeFilm() {
        for loopFrom in [-5, 0, 90, 400] {
            let playback = StickerFilmPlayback.resolve(loopFrom: loopFrom, startFrame: 0, endFrame: 90, entered: false)

            XCTAssertEqual(playback, StickerFilmPlayback(fromFrame: 0, toFrame: 90, loops: true), "loopFrom \(loopFrom)")
        }
    }

    func test_restFrame_isWhereTheLoopStarts() {
        XCTAssertEqual(StickerFilmPlayback.restFrame(loopFrom: 48, startFrame: 0, endFrame: 108), 48)
        XCTAssertEqual(StickerFilmPlayback.restFrame(loopFrom: 0, startFrame: 0, endFrame: 108), 0)
        XCTAssertEqual(StickerFilmPlayback.restFrame(loopFrom: 400, startFrame: 0, endFrame: 108), 0)
    }

    // MARK: - Ce que le lecteur demande à Lottie

    /// Repris au milieu, le film garde sa boucle entière : les bornes se disent, jamais « depuis l'image courante ».
    func test_mode_wholeFilm_loopsBetweenItsTwoEnds() {
        let playback = StickerFilmPlayback.resolve(loopFrom: 0, startFrame: 0, endFrame: 90, entered: false)

        XCTAssertEqual(StickerFilmPlayer.mode(playback), .playing(.fromFrame(0, toFrame: 90, loopMode: .loop)))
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

/// #23136 — un sticker que personne ne voit ne coûte rien : son film s'arrête, puis reprend où il en était.
@MainActor
final class StickerFilmPauseTests: XCTestCase {

    func test_inTheBackground_theFilmStops_andResumesFromTheSameFrame() async throws {
        let stage = Stage(StickerFilmPlayer(film: try film()))
        defer { stage.close() }
        let player = try await stage.player()
        XCTAssertTrue(player.isAnimationPlaying)

        NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        XCTAssertFalse(player.isAnimationPlaying, "en arrière-plan, le film s'arrête")
        let held = player.currentFrame
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(player.currentFrame, held, "il tient son image")

        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        XCTAssertTrue(player.isAnimationPlaying, "au retour, il reprend")
        XCTAssertEqual(player.currentPlaybackMode, .playing(.fromFrame(0, toFrame: 60, loopMode: .loop)))
    }

    func test_reducedMotion_holdsTheRestFrame_andTheFilmPlaysAgainAfterwards() async throws {
        let film = try film()
        let stage = Stage(StickerFilmPlayer(film: film, loopFrom: 20))
        defer { stage.close() }
        let player = try await stage.player()

        stage.show(StickerFilmPlayer(film: film, loopFrom: 20, isPlaying: false))
        await stage.wait { !player.isAnimationPlaying }
        XCTAssertFalse(player.isAnimationPlaying)
        XCTAssertEqual(player.currentFrame, 20, "l'image de repos")

        stage.show(StickerFilmPlayer(film: film, loopFrom: 20))
        await stage.wait { player.isAnimationPlaying }
        XCTAssertTrue(player.isAnimationPlaying)
    }

    func test_scrolledAway_theFilmStops_andPlaysAgainWhenItReturns() async throws {
        let film = try film()
        let stage = Stage(ScrollView {
            LazyVStack(spacing: 0) {
                StickerFilmPlayer(film: film).frame(width: 100, height: 100)
                ForEach(0..<60, id: \.self) { row in Text(verbatim: "\(row)").frame(height: 100) }
            }
        })
        defer { stage.close() }
        let player = try await stage.player()
        XCTAssertTrue(player.isAnimationPlaying)

        try stage.scroll(to: 5_000)
        await stage.wait { !player.isAnimationPlaying && stage.players.isEmpty }
        XCTAssertFalse(player.isAnimationPlaying, "hors écran, aucun film ne joue")
        XCTAssertEqual(stage.players.count, 0, "et aucun lecteur n'est monté")

        try stage.scroll(to: 0)
        await stage.wait { stage.players.contains { $0.isAnimationPlaying } }
        XCTAssertTrue(stage.players.contains { $0.isAnimationPlaying }, "revenu, il joue")
    }

    /// Le fil d'une conversation recycle ses cellules sans remettre à zéro l'état de leurs stickers : une rangée sortie, puis
    /// rendue à un autre sticker, montre son film.
    func test_inAConversation_everyRowThatComesBackShowsItsFilm() async throws {
        let stage = Stage(Conversation(film: try film()))
        defer { stage.close() }
        await stage.wait { stage.everyVisibleRowPlays }
        XCTAssertTrue(stage.everyVisibleRowPlays, "à l'ouverture")

        for offset in [CGFloat(2_000), 5_000, 0] {
            try stage.scroll(to: offset)
            await stage.wait { stage.everyVisibleRowPlays }
            XCTAssertTrue(stage.everyVisibleRowPlays, "à \(offset) points du début")
        }
    }

    func test_aStickerThatLeavesItsScreen_leavesNoPlayerInMemory() async throws {
        let film = try film()
        let stage = Stage(Shelf(film: film, isFilled: true))
        defer { stage.close() }
        weak var player = try await stage.player()
        XCTAssertNotNil(player)

        stage.show(Shelf(film: film, isFilled: false))
        await stage.wait { player == nil }
        XCTAssertNil(player)
    }

    // MARK: - Fabriques

    private func film() throws -> LottieFilmSource {
        try XCTUnwrap(LottieLayerSource.film(data: Data(LottieLayerTests.reference.utf8)))
    }

    private struct Shelf: View {
        let film: LottieFilmSource
        let isFilled: Bool

        var body: some View {
            if isFilled { StickerFilmPlayer(film: film) } else { Color.clear }
        }
    }

    /// Des stickers dans les cellules d'une `UICollectionView`, comme dans le fil.
    private struct Conversation: UIViewRepresentable {
        let film: LottieFilmSource

        func makeCoordinator() -> Rows { Rows(film: film) }

        func makeUIView(context: Context) -> UICollectionView {
            let layout = UICollectionViewFlowLayout()
            layout.itemSize = CGSize(width: 280, height: 100)
            let list = UICollectionView(frame: .zero, collectionViewLayout: layout)
            list.register(UICollectionViewCell.self, forCellWithReuseIdentifier: Rows.cell)
            list.dataSource = context.coordinator
            return list
        }

        func updateUIView(_ list: UICollectionView, context: Context) {}

        @MainActor
        final class Rows: NSObject, UICollectionViewDataSource {
            nonisolated deinit {}
            static let cell = "sticker"
            private let film: LottieFilmSource

            init(film: LottieFilmSource) {
                self.film = film
                super.init()
            }

            func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int { 60 }

            func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
                let cell = collectionView.dequeueReusableCell(withReuseIdentifier: Self.cell, for: indexPath)
                cell.contentConfiguration = UIHostingConfiguration { StickerFilmPlayer(film: film).frame(width: 80, height: 80) }
                return cell
            }
        }
    }

    /// Une fenêtre et ce qu'elle porte.
    @MainActor
    private final class Stage<Content: View> {
        nonisolated deinit {}
        private let window: UIWindow
        private let host: UIHostingController<Content>

        init(_ content: Content) {
            host = UIHostingController(rootView: content)
            window = UIWindow(frame: CGRect(x: 0, y: 0, width: 300, height: 600))
            window.rootViewController = host
            window.makeKeyAndVisible()
            host.view.layoutIfNeeded()
        }

        func show(_ content: Content) {
            host.rootView = content
            host.view.setNeedsLayout()
            host.view.layoutIfNeeded()
        }

        var players: [LottieAnimationView] { found(in: host.view) }

        /// Chaque cellule visible montre un film en marche : aucune n'est vide.
        var everyVisibleRowPlays: Bool {
            let lists: [UICollectionView] = found(in: host.view)
            let rows = lists.flatMap { $0.visibleCells }
            return !rows.isEmpty && rows.allSatisfy { row in
                let films: [LottieAnimationView] = found(in: row)
                return films.contains { $0.isAnimationPlaying }
            }
        }

        func player() async throws -> LottieAnimationView {
            await wait { !players.isEmpty }
            return try XCTUnwrap(players.first, "aucun film à l'écran")
        }

        func scroll(to offset: CGFloat) throws {
            let scrolls: [UIScrollView] = found(in: host.view)
            try XCTUnwrap(scrolls.first, "aucune liste à l'écran").setContentOffset(CGPoint(x: 0, y: offset), animated: false)
            host.view.layoutIfNeeded()
        }

        func wait(until condition: () -> Bool) async {
            for _ in 0..<60 where !condition() { try? await Task.sleep(for: .milliseconds(50)) }
        }

        func close() {
            window.isHidden = true
            window.rootViewController = nil
        }

        private func found<Kind: UIView>(in view: UIView) -> [Kind] {
            ((view as? Kind).map { [$0] } ?? []) + view.subviews.flatMap { found(in: $0) }
        }
    }
}
