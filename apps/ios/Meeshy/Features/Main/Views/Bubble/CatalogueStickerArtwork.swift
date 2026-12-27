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
    @State private var film: CatalogueStickerFilm?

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
        // Un film déjà lu revient avec la case, au premier rendu : ni image de repos, ni attente (#23119).
        _film = State(initialValue: CatalogueStickerMemory.films.film(
            for: StickerFilmRecall<CatalogueStickerFilm>.key(templateId: templateId, languages: readerLanguages())))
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
            // joue dans la langue du lecteur (#22995). Un film déjà en mémoire
            // n'attend rien : il revient tel quel (#23119).
            let languages = readerLanguages()
            let key = StickerFilmRecall<CatalogueStickerFilm>.key(templateId: templateId, languages: languages)
            if let remembered = CatalogueStickerMemory.films.film(for: key) {
                film = remembered
                return
            }
            guard await cancellableSleep(for: .milliseconds(CatalogueStickerFilmRule.mountDelayMilliseconds)),
                  let file = await store.film(forTemplateId: templateId, readerLanguages: languages),
                  let source = await LottieFilm.load(url: file.url),
                  !Task.isCancelled else { return }
            let loaded = CatalogueStickerFilm(source: source, loopFrom: file.loopFrom)
            CatalogueStickerMemory.films.keep(loaded, for: key)
            film = loaded
            await CatalogueStickerMemory.keepStill(of: loaded, for: key)
        }
    }
}

/// Un film de sticker prêt à jouer : sa source Lottie et l'image où sa boucle commence.
struct CatalogueStickerFilm {
    let source: LottieFilmSource
    let loopFrom: Int
}

/// La mémoire des stickers du catalogue (#23119) : les films lus (bornée), et l'image fixe de chacun, rendue une fois
/// depuis son film et gardée sur le disque des vignettes — c'est elle, et plus l'emoji, qui tient la place du film.
@MainActor
enum CatalogueStickerMemory {
    static let films = StickerFilmRecall<CatalogueStickerFilm>(limit: 48)

    static func keepStill(of film: CatalogueStickerFilm, for key: String) async {
        guard StickerStillShelf.shared.still(for: key) == nil,
              let still = LottieFilm.restStill(film.source, loopFrom: film.loopFrom, pixelSize: StickerStillShelf.pixelSide)
        else { return }
        await StickerStillShelf.shared.keep(UIImage(cgImage: still), for: key)
    }

    /// La clé d'un sticker pour le lecteur courant : la même que celle de son film.
    static func key(templateId: String) -> String {
        StickerFilmRecall<CatalogueStickerFilm>.key(templateId: templateId,
                                                    languages: ReaderPrism.resolve(for: AuthManager.shared.currentUser))
    }
}

/// **L'image fixe d'un sticker du catalogue** (#23119) tant que son film n'est pas monté : celle gardée en mémoire
/// tout de suite, sinon celle du disque dès qu'elle est relue ; l'emoji ne tient la place qu'au tout premier passage.
struct CatalogueStickerStill: View {
    let templateId: String
    let emoji: String?
    let emojiSize: CGFloat

    @State private var image: UIImage?

    init(templateId: String, emoji: String?, emojiSize: CGFloat) {
        self.templateId = templateId
        self.emoji = emoji
        self.emojiSize = emojiSize
        _image = State(initialValue: StickerStillShelf.shared.still(for: CatalogueStickerMemory.key(templateId: templateId)))
    }

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable().scaledToFit()
            } else {
                Text(emoji ?? "")
                    .font(MeeshyFont.relative(emojiSize))
                    .minimumScaleFactor(0.5)
                    .opacity(MeeshyOpacity.medium)
            }
        }
        .task(id: templateId) {
            guard image == nil else { return }
            image = await StickerStillShelf.shared.restore(CatalogueStickerMemory.key(templateId: templateId))
        }
    }
}

/// **Ce qui tient la place du film d'un sticker du catalogue SANS image jointe, dans un fil (#26351)** : son image
/// de repos, celle de la mémoire dès l'`init`, sinon celle du disque. Le repli de l'hôte (l'emoji) ne paraît
/// qu'une fois le disque relu sans rien y trouver : un sticker déjà joué sur l'appareil ne montre plus son emoji
/// avant son dessin, et la place reste réservée pendant la relecture.
struct CatalogueRestStill<Fallback: View>: View {
    let templateId: String
    let fallback: () -> Fallback

    @State private var image: UIImage?
    @State private var hasReadTheDisk = false

    init(templateId: String, @ViewBuilder fallback: @escaping () -> Fallback) {
        self.templateId = templateId
        self.fallback = fallback
        _image = State(initialValue: StickerStillShelf.shared.still(for: CatalogueStickerMemory.key(templateId: templateId)))
    }

    var body: some View {
        ZStack {
            if let image {
                Image(uiImage: image).resizable().scaledToFit()
            } else if hasReadTheDisk {
                fallback()
            } else {
                Color.clear
            }
        }
        .task(id: templateId) {
            let key = CatalogueStickerMemory.key(templateId: templateId)
            let restored = await StickerStillShelf.shared.restore(key)
            guard !Task.isCancelled else { return }
            image = restored
            hasReadTheDisk = true
        }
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
