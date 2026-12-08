import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Un sticker qui a un film, dans une conversation** (#22856) — l'image jointe
/// d'abord, puis son FILM dès qu'il est sur l'appareil.
///
/// Le film d'un sticker du catalogue Meeshy (`cat.…`) vient de l'index des
/// films ; celui d'un sticker de pack de créateur (`pack.…`, #22862) est
/// annoncé par son pack. `StickerFilmSources` répond pour les deux : cette vue
/// demande le film d'un `templateId`, sans savoir d'où il vient.
///
/// L'image est le message : elle s'affiche tout de suite, comme hier, et rien
/// n'attend le film pour la montrer. Le film est ce qui s'ajoute : il vient du
/// magasin (`StickerFilmStore`, le disque d'abord, le réseau une fois), se lit
/// hors du fil principal, et prend la place de l'image quand il est prêt.
///
/// Sans film — sticker que le tournage n'a pas su filmer, appareil hors ligne,
/// « Réduire les animations », surface figée (`animates: false`) — l'image
/// reste : le sticker perd son mouvement, pas son intention.
///
/// Une FUSION n'a pas d'image jointe : son film est son seul dessin. Avec
/// `holdsFilmAtRest`, le film se monte quand même là où rien ne doit bouger, et
/// se tient à son image de repos (#22858).
///
/// L'orchestration vit ici, côté app : c'est elle qui nomme le magasin et qui
/// décide QUAND monter un film. `StickerFilmPlayer` ne fait que le jouer.
struct CatalogueStickerArtwork<Still: View>: View {

    let templateId: String
    let side: CGFloat
    let animates: Bool
    let holdsFilmAtRest: Bool
    let store: any StickerFilmStoreProviding
    let readerLanguages: @MainActor () -> [String]
    let still: () -> Still

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var userForcedReduceMotion
    @State private var film: PlayableFilm?

    init(
        templateId: String,
        side: CGFloat,
        animates: Bool,
        holdsFilmAtRest: Bool = false,
        store: any StickerFilmStoreProviding = StickerFilmSources.shared,
        readerLanguages: @escaping @MainActor () -> [String] = { ReaderPrism.resolve(for: AuthManager.shared.currentUser) },
        @ViewBuilder still: @escaping () -> Still
    ) {
        self.templateId = templateId
        self.side = side
        self.animates = animates
        self.holdsFilmAtRest = holdsFilmAtRest
        self.store = store
        self.readerLanguages = readerLanguages
        self.still = still
    }

    private struct PlayableFilm {
        let source: LottieFilmSource
        let loopFrom: Int
    }

    private var plays: Bool {
        CatalogueStickerFilmRule.plays(
            animates: animates,
            systemReduceMotion: systemReduceMotion,
            userForcedReduceMotion: userForcedReduceMotion
        )
    }

    private var mounts: Bool {
        CatalogueStickerFilmRule.mounts(plays: plays, holdsFilmAtRest: holdsFilmAtRest)
    }

    var body: some View {
        ZStack {
            if let film, mounts {
                StickerFilmPlayer(film: film.source, loopFrom: film.loopFrom, isPlaying: plays)
            } else {
                still()
            }
        }
        .frame(width: side, height: side)
        .task(id: "\(templateId)|\(mounts)") {
            guard mounts else {
                film = nil
                return
            }
            // Une bulle qui ne fait que PASSER pendant un lancer ne monte rien :
            // sa tâche est annulée avant la fin de ce délai. Un sticker écrit se
            // joue dans la langue du lecteur (#22995).
            let languages = readerLanguages()
            guard await cancellableSleep(for: .milliseconds(CatalogueStickerFilmRule.mountDelayMilliseconds)),
                  let file = await store.film(forTemplateId: templateId, readerLanguages: languages),
                  let source = await LottieFilm.load(url: file.url),
                  !Task.isCancelled else { return }
            film = PlayableFilm(source: source, loopFrom: file.loopFrom)
        }
        .onDisappear { film = nil }
    }
}

/// Quand le film d'un sticker du catalogue se monte — la règle, pure.
nonisolated enum CatalogueStickerFilmRule {

    /// Le temps qu'une bulle reste à l'écran avant que son film se monte : le
    /// même que celui d'un Mee, pour que deux stickers voisins s'animent
    /// ensemble.
    static let mountDelayMilliseconds = 150

    /// Le film ne joue que si la surface anime ET qu'aucun « Réduire les
    /// animations » — celui du système ou celui de Meeshy — ne s'y oppose.
    static func plays(animates: Bool, systemReduceMotion: Bool, userForcedReduceMotion: Bool) -> Bool {
        animates && !MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: userForcedReduceMotion)
    }

    /// Le film se MONTE quand il joue, et aussi quand il est le seul dessin du
    /// sticker : il se tient alors à l'arrêt.
    static func mounts(plays: Bool, holdsFilmAtRest: Bool) -> Bool {
        plays || holdsFilmAtRest
    }
}
