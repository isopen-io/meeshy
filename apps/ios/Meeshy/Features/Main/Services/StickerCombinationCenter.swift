// apps/ios/Meeshy/Features/Main/Services/StickerCombinationCenter.swift

import Combine
import Foundation
import MeeshySDK

/// **Les stickers qui se réunissent, tels que CE binaire sait les montrer (#22858, #22861).**
///
/// Deux tables disent quels stickers se complètent (`docs/product/stickers-a-deux.md`) : celle du catalogue Meeshy,
/// publiée avec lui, et celle des packs de créateurs, servie par la passerelle avec le sticker entier de chaque
/// fusion. Le SDK les garde sur l'appareil (`StickerCombinationStore`). Ce centre les tient LISIBLES SANS ATTENDRE,
/// réunies en une seule : une conversation s'ouvre avec ses fusions déjà en place, les copies de l'appareil
/// d'abord, et la table relue arrive ensuite à qui la suit. Le catalogue passe en premier : à clé ou à paire
/// égale, c'est sa combinaison qui tient.
///
/// Il décide aussi de ce qui se joue ici : une fusion que ce binaire ne sait pas dessiner ne retire rien du fil.
/// Sa combinaison est écartée, et les deux moitiés restent deux stickers, comme chez un client plus ancien.
@MainActor
final class StickerCombinationCenter {
    static let shared = StickerCombinationCenter(
        store: StickerCombinationStore.shared,
        creators: StickerCombinationStore.creators,
        films: StickerPackFilmStore.shared
    )

    /// Une `deinit` isolée au MainActor tue xctest au démontage (Swift #85663) : celle-ci ne l'est pas.
    nonisolated deinit {}

    /// La table courante, et chacune de celles qui la remplacent.
    let table: CurrentValueSubject<StickerCombinationTable, Never>

    private let store: any StickerCombinationStoreProviding
    private let creators: (any StickerCombinationStoreProviding)?
    private let films: StickerPackFilmStore?
    private var official: StickerCombinationTable
    private var ofCreators: StickerCombinationTable
    private var isRevalidating = false

    /// `creators` et `films` sont absents par défaut : un centre de test ne lit ni la passerelle ni le disque.
    init(
        store: any StickerCombinationStoreProviding = StickerCombinationStore.shared,
        creators: (any StickerCombinationStoreProviding)? = nil,
        films: StickerPackFilmStore? = nil
    ) {
        self.store = store
        self.creators = creators
        self.films = films
        let official = store.storedTable()
        let ofCreators = creators?.storedTable() ?? .empty
        self.official = official
        self.ofCreators = ofCreators
        let shown = Self.displayable(Self.merged(official: official, creators: ofCreators))
        self.table = CurrentValueSubject(shown)
        announceFilms(of: shown)
    }

    /// Relit les tables si leurs copies ont vieilli. Appelé quand une conversation s'ouvre ; ne bloque rien.
    func revalidate() {
        guard !isRevalidating else { return }
        isRevalidating = true
        Task { [weak self] in
            await self?.adoptRevalidated()
        }
    }

    func adoptRevalidated() async {
        let freshOfficial = await store.revalidated()
        let freshCreators = await creators?.revalidated()
        isRevalidating = false
        guard freshOfficial != nil || freshCreators != nil else { return }
        official = freshOfficial ?? official
        ofCreators = freshCreators ?? ofCreators
        let shown = Self.displayable(Self.merged(official: official, creators: ofCreators))
        guard shown != table.value else { return }
        announceFilms(of: shown)
        table.send(shown)
    }

    /// Le film du sticker entier d'une fusion de créateur arrive avec sa combinaison : le magasin des films de
    /// packs l'apprend ici, et la bulle le joue sans redemander le pack.
    private func announceFilms(of table: StickerCombinationTable) {
        guard let films else { return }
        let announced = Self.fusionFilms(of: table)
        guard !announced.isEmpty else { return }
        Task {
            for (templateId, film) in announced {
                await films.note(film: film, forTemplateId: templateId)
            }
        }
    }

    /// Les deux tables en une : celle du catalogue d'abord, puis celle des créateurs, dans leur ordre de
    /// publication. La première combinaison déclarée l'emporte.
    nonisolated static func merged(
        official: StickerCombinationTable,
        creators: StickerCombinationTable
    ) -> StickerCombinationTable {
        StickerCombinationTable(official.combinations + creators.combinations)
    }

    /// Les combinaisons dont ce binaire sait montrer la fusion.
    nonisolated static func displayable(_ table: StickerCombinationTable) -> StickerCombinationTable {
        StickerCombinationTable(table.combinations.filter(shows))
    }

    /// Une fusion se montre quand son sticker entier est un sticker du catalogue Meeshy, qui a son film, ou un
    /// sticker de pack de créateur servi avec son image (#22862).
    nonisolated static func shows(_ combination: StickerCombination) -> Bool {
        if StickerCatalogueTemplate(templateId: combination.fusion) != nil { return true }
        guard StickerPackTemplateID.parse(combination.fusion) != nil,
              let whole = combination.fusionItem else { return false }
        return !whole.fileUrl.isEmpty
    }

    /// Les films que la table annonce : celui du sticker entier de chaque fusion de créateur qui en a un.
    nonisolated static func fusionFilms(of table: StickerCombinationTable) -> [String: StickerPackItemFilm] {
        table.combinations.reduce(into: [:]) { films, combination in
            guard StickerPackTemplateID.parse(combination.fusion) != nil,
                  let film = combination.fusionItem?.film else { return }
            films[combination.fusion] = film
        }
    }
}
