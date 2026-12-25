import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce qu'un Instant du catalogue demande pour s'écrire** (#23591) : ce que le relevé a lu de ses lignes, le côté
/// de son dessin, les polices de ses lignes, et son film SANS donnée. `templateId` est le dessin JOUÉ : dans une
/// échelle (#23608), celui du palier de la valeur, qui n'est pas forcément celui que l'auteur a choisi.
struct CatalogueInstantPieces {
    let templateId: String
    let instant: StickerCatalogueInstant
    let box: CGFloat
    let faces: [String: StickerCatalogueInstantFace]
    let film: CatalogueStickerFilm
}

/// **Les pièces des Instants du catalogue, en mémoire** : l'orchestration vit ici, côté app — c'est elle qui nomme
/// les magasins. Les polices se lisent une fois par fichier et se gardent (dix-sept au plus) ; les films, comme
/// ceux du catalogue, dans une mémoire bornée.
@MainActor
final class CatalogueInstantLoader {
    nonisolated deinit {}
    static let shared = CatalogueInstantLoader()

    private let store: any StickerCatalogueInstantProviding
    private let films: any StickerFilmStoreProviding
    private var faces: [String: StickerCatalogueInstantFace] = [:]
    private let recall = StickerFilmRecall<CatalogueStickerFilm>(limit: 32)
    /// Le dernier index servi : une case qui revient s'écrit depuis son `init`, sans redemander le magasin.
    private var knownIndex: StickerCatalogueInstantIndex?

    init(store: any StickerCatalogueInstantProviding = StickerCatalogueInstantStore.shared,
         films: any StickerFilmStoreProviding = StickerFilmStore.instants) {
        self.store = store
        self.films = films
    }

    /// Les pièces déjà en mémoire, sans attendre : une case qui revient à l'écran s'écrit au premier rendu.
    func remembered(templateId: String, index: StickerCatalogueInstantIndex?) -> CatalogueInstantPieces? {
        guard let index, let instant = index.instant(forTemplateId: templateId),
              let film = recall.film(for: Self.key(templateId)),
              let faces = knownFaces(of: instant) else { return nil }
        return CatalogueInstantPieces(templateId: templateId, instant: instant, box: CGFloat(index.box), faces: faces, film: film)
    }

    /// Les pièces du dessin que ces valeurs jouent, si tout est déjà en mémoire — index compris (#26351).
    func remembered(templateId: String, slots: [String: String]) -> CatalogueInstantPieces? {
        guard let knownIndex else { return nil }
        return remembered(templateId: knownIndex.drawnTemplateId(templateId, slots: slots), index: knownIndex)
    }

    /// L'index des Instants, tel que le magasin le sert.
    func index() async -> StickerCatalogueInstantIndex? {
        let served = await store.instantIndex()
        if let served { knownIndex = served }
        return served
    }

    /// Les pièces d'un Instant ; `nil` quand l'une manque — l'image jointe reste alors le dessin.
    func pieces(templateId: String) async -> CatalogueInstantPieces? {
        guard let index = await store.instantIndex(), let instant = index.instant(forTemplateId: templateId) else { return nil }
        guard let faces = await loadFaces(of: instant, fonts: index.fonts),
              let film = await film(templateId: templateId) else { return nil }
        return CatalogueInstantPieces(templateId: templateId, instant: instant, box: CGFloat(index.box), faces: faces, film: film)
    }

    /// **Le dessin à jouer pour ces valeurs** (#23608) : dans une échelle, le palier de la valeur reçue — la pile
    /// qu'on dit à 5 % se dessine presque vide et rouge. Sans index, le dessin choisi.
    func drawn(templateId: String, slots: [String: String]) async -> String {
        await store.instantIndex()?.drawnTemplateId(templateId, slots: slots) ?? templateId
    }

    private func film(templateId: String) async -> CatalogueStickerFilm? {
        let key = Self.key(templateId)
        if let known = recall.film(for: key) { return known }
        // Le dessin ne se lit que dans sa langue d'écriture : les lignes relevées sont les siennes.
        guard let file = await films.film(forTemplateId: templateId, readerLanguages: []),
              let source = await LottieFilm.load(url: file.url) else { return nil }
        let loaded = CatalogueStickerFilm(source: source, loopFrom: file.loopFrom)
        recall.keep(loaded, for: key)
        return loaded
    }

    private func loadFaces(of instant: StickerCatalogueInstant,
                           fonts: [String: StickerCatalogueInstantFont]) async -> [String: StickerCatalogueInstantFace]? {
        for key in Set(instant.lines.map(\.font)) where faces[key] == nil {
            guard let font = fonts[key], let data = await store.fontData(font),
                  let face = StickerCatalogueInstantFace(data: data, weight: font.weight) else { return nil }
            faces[key] = face
        }
        return knownFaces(of: instant)
    }

    private func knownFaces(of instant: StickerCatalogueInstant) -> [String: StickerCatalogueInstantFace]? {
        let keys = Set(instant.lines.map(\.font))
        let known = faces.filter { keys.contains($0.key) }
        return known.count == keys.count ? known : nil
    }

    private static func key(_ templateId: String) -> String {
        StickerFilmRecall<CatalogueStickerFilm>.key(templateId: templateId, languages: ["instant"])
    }
}

/// **Un Instant du catalogue, dans une bulle ou une case** (#23591) : son film SANS donnée, et par-dessus, en
/// natif, ce que l'auteur a écrit, dans la police, la taille, la couleur, le halo et l'inclinaison du dessin.
///
/// L'image jointe (`still`) tient la place tant que les pièces ne sont pas là, et la garde si l'une manque :
/// elle porte déjà la valeur écrite. Sous « Réduire les animations » ou sur une surface figée, le film se tient
/// à son image de repos et l'heure en direct ne bouge plus.
struct CatalogueInstantArtwork<Still: View>: View {

    let templateId: String
    let slots: [String: String]
    let side: CGFloat
    let animates: Bool
    let live: StickerLive?
    let loader: CatalogueInstantLoader
    let still: () -> Still

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var userForcedReduceMotion
    @State private var pieces: CatalogueInstantPieces?

    init(templateId: String, slots: [String: String], side: CGFloat, animates: Bool, live: StickerLive?,
         loader: CatalogueInstantLoader = .shared, @ViewBuilder still: @escaping () -> Still) {
        self.templateId = templateId
        self.slots = slots
        self.side = side
        self.animates = animates
        self.live = live
        self.loader = loader
        self.still = still
        // Des pièces déjà lues reviennent avec la case, au premier rendu : ni image jointe, ni attente (#26351).
        _pieces = State(initialValue: loader.remembered(templateId: templateId, slots: slots))
    }

    /// Le rendu se refait quand le dessin OU les valeurs changent : une valeur peut changer de palier.
    private struct Request: Hashable {
        let templateId: String
        let slots: [String: String]
    }

    private var plays: Bool {
        CatalogueStickerFilmRule.plays(animates: animates, systemReduceMotion: systemReduceMotion,
                                       userForcedReduceMotion: userForcedReduceMotion)
    }

    var body: some View {
        ZStack {
            if let pieces {
                StickerFilmPlayer(film: pieces.film.source, loopFrom: pieces.film.loopFrom, isPlaying: plays)
                    .id(pieces.templateId)
                StickerCatalogueInstantText(instant: pieces.instant, faces: pieces.faces, slots: slots,
                                            box: pieces.box, side: side, live: plays ? live : nil)
            } else {
                still()
            }
        }
        .frame(width: side, height: side)
        .task(id: Request(templateId: templateId, slots: slots)) {
            let index = await loader.index()
            let drawn = index?.drawnTemplateId(templateId, slots: slots) ?? templateId
            guard pieces?.templateId != drawn else { return }
            if let known = loader.remembered(templateId: drawn, index: index) {
                pieces = known
                return
            }
            guard await cancellableSleep(for: .milliseconds(CatalogueStickerFilmRule.mountDelayMilliseconds)),
                  let loaded = await loader.pieces(templateId: drawn), !Task.isCancelled else { return }
            pieces = loaded
        }
    }
}

/// **L'image d'un Instant du catalogue qui part** : l'image de repos de son film sans donnée, et ce que l'auteur
/// a écrit par-dessus, à la définition que le web joint. Un lecteur qui ne sait pas écrire l'Instant la montre.
@MainActor
struct CatalogueInstantStills {
    static let sentPixelSide = StickerCatalogueFilmStills.sentPixelSide

    var loader: CatalogueInstantLoader = .shared

    func image(templateId: String, slots: [String: String]) async -> UIImage? {
        guard let pieces = await loader.pieces(templateId: await loader.drawn(templateId: templateId, slots: slots)),
              let rest = LottieFilm.restStill(pieces.film.source, loopFrom: pieces.film.loopFrom,
                                               pixelSize: Self.sentPixelSide) else { return nil }
        let side = CGFloat(Self.sentPixelSide)
        let renderer = ImageRenderer(content: ZStack {
            Image(decorative: rest, scale: 1).resizable().frame(width: side, height: side)
            StickerCatalogueInstantText(instant: pieces.instant, faces: pieces.faces, slots: slots, box: pieces.box, side: side)
        }
        .frame(width: side, height: side))
        renderer.scale = 1
        return renderer.uiImage
    }
}
