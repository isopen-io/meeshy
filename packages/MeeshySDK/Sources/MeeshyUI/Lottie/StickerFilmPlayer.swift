import SwiftUI
import MeeshySDK
@preconcurrency import Lottie

// MARK: - Un film de sticker, joué (#22856)

/// **Un film de sticker en mouvement** — building block AGNOSTIQUE : il prend
/// un film déjà lu et l'image où sa boucle commence, jamais une décision
/// « quel sticker, quand l'animer ». Celle-là est à qui le monte.
///
/// Le `.lottie` est joué par `LottieView` sur le moteur Core Animation : le
/// mouvement tourne dans le serveur de rendu, à la cadence de l'écran, sans
/// aucune image à décoder ni à garder en mémoire.
///
/// - `loopFrom == 0` : le film boucle en entier (un Mee, un sticker simple).
/// - `loopFrom > 0` : l'entrée se joue une fois, puis la boucle seule reprend
///   (`StickerFilmPlayback`).
/// - `isPlaying == false` : le film se tient à son image de repos
///   (`StickerFilmPlayback.restFrame`), sans bouger : c'est ce que montre un
///   sticker qui n'a pas d'autre dessin que son film quand rien ne doit
///   s'animer.
/// - Hors écran, aucun lecteur n'est monté ; en arrière-plan, le film s'arrête
///   où il en est et reprend de là au retour (#23136).
/// - Transparent aux touchers : un sticker animé ne change pas la bulle qui le
///   porte — appui long, double tap, glisser-répondre partent comme sur une
///   image.
/// - Coupé à son cadre (#23999) : un film qui dessine hors de sa toile (un train
///   qui traverse, une pluie qui tombe d'en haut, un bras levé) ne déborde jamais
///   sur la bulle ni sur la scène — comme lottie-android et le web le font déjà.
public struct StickerFilmPlayer: View {

    let film: LottieFilmSource
    let loopFrom: Int
    let isPlaying: Bool

    @State private var entered = false
    @State private var isOffScreen = false

    public init(film: LottieFilmSource, loopFrom: Int = 0, isPlaying: Bool = true) {
        self.film = film
        self.loopFrom = loopFrom
        self.isPlaying = isPlaying
    }

    private var playback: StickerFilmPlayback {
        StickerFilmPlayback.resolve(
            loopFrom: loopFrom,
            startFrame: film.animation.startFrame,
            endFrame: film.animation.endFrame,
            entered: entered
        )
    }

    /// Les bornes sont toujours dites : Lottie reprend à l'image où il s'est arrêté si elle est dedans, et la boucle
    /// reste entière. Partir de « l'image courante » la raccourcirait à chaque reprise.
    static func mode(_ playback: StickerFilmPlayback) -> LottiePlaybackMode {
        .playing(.fromFrame(
            playback.fromFrame,
            toFrame: playback.toFrame,
            loopMode: playback.loops ? .loop : .playOnce
        ))
    }

    private var playbackMode: LottiePlaybackMode {
        guard isPlaying else {
            return .paused(at: .frame(StickerFilmPlayback.restFrame(
                loopFrom: loopFrom,
                startFrame: film.animation.startFrame,
                endFrame: film.animation.endFrame
            )))
        }
        return Self.mode(playback)
    }

    public var body: some View {
        ZStack {
            if isOffScreen { Color.clear } else { player }
        }
        .onAppear { isOffScreen = false }
        .onDisappear { isOffScreen = true }
        .allowsHitTesting(false)
    }

    private var player: some View {
        LottieView(animation: film.animation)
            .configuration(LottieConfiguration(renderingEngine: .automatic))
            .backgroundBehavior(.pauseAndRestore)
            .playbackMode(playbackMode)
            .animationDidFinish { finished in
                guard finished, !entered else { return }
                entered = true
            }
            .resizable()
            .clipped()
    }
}
