import SwiftUI
import MeeshySDK

/// **Un sticker de pack de créateur qui a un film, joué** (#22862) — building
/// block : il reçoit le film que le pack annonce et l'image qui tient sa
/// place, jamais une décision « quel sticker ».
///
/// L'image s'affiche tout de suite, comme hier : elle est l'affiche du film, et
/// rien n'attend le film pour la montrer. Le film vient du magasin vérifié
/// (le disque d'abord, le réseau une fois), se lit hors du fil principal, et
/// prend la place de l'image quand il est prêt. Il ne se monte que si la case
/// reste à l'écran.
///
/// « Réduire les animations » (celui du système ou celui de Meeshy), une
/// surface figée (`animates: false`), un film qui ne répond pas ou dont les
/// octets ne sont pas ceux annoncés : l'image reste. Le sticker perd son
/// mouvement, pas son intention.
public struct StickerPackFilmView<Still: View>: View {

    let film: StickerPackItemFilm
    let animates: Bool
    let store: any StickerPackFilmFileProviding
    let still: () -> Still

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var userForcedReduceMotion
    @State private var playable: Playable?

    private struct Playable {
        let source: LottieFilmSource
        let loopFrom: Int
    }

    public init(
        film: StickerPackItemFilm,
        animates: Bool = true,
        store: any StickerPackFilmFileProviding = StickerPackFilmStore.shared,
        @ViewBuilder still: @escaping () -> Still
    ) {
        self.film = film
        self.animates = animates
        self.store = store
        self.still = still
    }

    private var plays: Bool {
        StickerPackFilmRule.plays(
            animates: animates,
            systemReduceMotion: systemReduceMotion,
            userForcedReduceMotion: userForcedReduceMotion
        )
    }

    public var body: some View {
        ZStack {
            if let playable, plays {
                StickerFilmPlayer(film: playable.source, loopFrom: playable.loopFrom)
            } else {
                still()
            }
        }
        .task(id: "\(film.sha256)|\(plays)") {
            guard plays else {
                playable = nil
                return
            }
            // Une case qui ne fait que PASSER pendant un lancer ne monte rien :
            // sa tâche est annulée avant la fin de ce délai.
            guard await cancellableSleep(for: .milliseconds(StickerPackFilmRule.mountDelayMilliseconds)),
                  let file = await store.file(for: film),
                  let source = await LottieFilm.load(url: file.url),
                  !Task.isCancelled else { return }
            playable = Playable(source: source, loopFrom: file.loopFrom)
        }
        .onDisappear { playable = nil }
    }
}

/// Quand le film d'un sticker de pack se monte — la règle, pure.
nonisolated public enum StickerPackFilmRule {

    /// Le temps qu'une case reste à l'écran avant que son film se monte : le
    /// même que celui d'un Mee, pour que deux stickers voisins s'animent
    /// ensemble.
    public static let mountDelayMilliseconds = 150

    /// Le film ne joue que si la surface anime ET qu'aucun « Réduire les
    /// animations » ne s'y oppose.
    public static func plays(animates: Bool, systemReduceMotion: Bool, userForcedReduceMotion: Bool) -> Bool {
        animates && !MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: userForcedReduceMotion)
    }
}
