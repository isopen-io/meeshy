// apps/ios/Meeshy/Features/Main/Components/StickerCatalogueSource.swift

import Foundation
import MeeshySDK
import MeeshyUI

/// **Le catalogue tel que CE binaire sait l'offrir (#22810).**
///
/// Le catalogue lu (`StickerSearchIndex`), réduit à ce qui se dessine ici : un dessin du catalogue qui a son FILM
/// (`StickerFilmIndex`). Un Mee n'y est pas OFFERT — la feuille a déjà ses pages — et le sticker ENTIER d'un duo
/// non plus : il n'existe que par la réunion de ses deux moitiés (`docs/product/stickers-a-deux.md`). La
/// RECHERCHE, elle, trouve aussi les Mee que ce binaire redessine (#22958) : on cherche un sens, pas une page.
nonisolated struct StickerCatalogueSource: Sendable {
    let index: StickerSearchIndex
    /// Tout ce que ce binaire sait dessiner, dans l'ordre du catalogue, installé ou non (#23737).
    let renderable: [StickerCatalogueEntry]
    let renderableIds: Set<String>
    /// Ce que la vitrine permet d'atteindre ; `nil` : la feuille offre tout ce qui se dessine.
    private(set) var reach: StickerPackReach?
    /// Les stickers offerts, dans l'ordre du catalogue.
    private(set) var offered: [StickerCatalogueEntry] = []
    private(set) var offeredIds: Set<String> = []
    /// Les stickers offerts qui savent QUAND ils sont justes (#23125), dans l'ordre du catalogue : le moment
    /// ne relit qu'eux.
    private(set) var faced: [StickerCatalogueEntry] = []
    /// Les séries qui ont au moins un sticker offert, dans l'ordre de la feuille.
    private(set) var packs: [StickerCataloguePack] = []
    /// Les humeurs qui ont au moins un sticker offert, dans l'ordre du catalogue.
    private(set) var moods: [String] = []
    /// Le document de la langue du lecteur : titres, noms des séries, libellés des humeurs.
    let document: StickerCatalogueLanguageDocument?
    /// Les Mee que le catalogue range ET que ce binaire redessine, par identifiant d'entrée (#22958). La page ne
    /// les parcourt pas ; sa recherche les trouve.
    let mee: [String: MeeSticker]
    /// Les stickers offerts qui ÉCRIVENT leur donnée dans leur style, par `templateId` (#23591) : ceux que le
    /// relevé a lus ET dont le film sans donnée est publié. Vide tant que leurs index n'ont pas répondu.
    private(set) var instants: [String: StickerCatalogueInstant] = [:]

    init(index: StickerSearchIndex, films: StickerFilmIndex, language: String,
         mee: (String) -> MeeSticker? = { MeeStickerCatalog.sticker(forTemplateID: $0) }) {
        let renderable = index.entries.filter { Self.offers($0, films: films) }
        self.index = index
        self.renderable = renderable
        self.renderableIds = Set(renderable.map(\.id))
        self.document = index.document(for: StickerCatalogueLanguages.language(for: language))
        self.mee = index.entries.reduce(into: [:]) { redrawn, entry in
            guard entry.render == .mee, let sticker = mee(entry.templateId) else { return }
            redrawn[entry.id] = sticker
        }
        offer(renderable)
    }

    /// Le même catalogue, réduit à ce que la vitrine permet (#23737) : il n'offre que les packs installés, et sa
    /// recherche nomme les packs à ajouter. Le catalogue lu n'est pas relu : installer un pack l'offre aussitôt,
    /// et un Instant dont le sticker n'est plus offert n'est plus servi.
    func reaching(_ reach: StickerPackReach) -> StickerCatalogueSource {
        var served = self
        served.reach = reach
        served.offer(renderable.filter { reach.installed.contains($0.pack) })
        let templateIds = Set(served.offered.map(\.templateId))
        served.instants = instants.filter { templateIds.contains($0.key) }
        return served
    }

    private mutating func offer(_ entries: [StickerCatalogueEntry]) {
        let moodsPresent = Set(entries.map(\.mood))
        offered = entries
        offeredIds = Set(entries.map(\.id))
        faced = entries.filter { $0.moment != nil }
        packs = StickerCataloguePack.offered(for: entries)
        moods = index.moods.filter { moodsPresent.contains($0) }
    }

    static func offers(_ entry: StickerCatalogueEntry, films: StickerFilmIndex) -> Bool {
        entry.render == .svg && entry.duo?.role != .fusion && films.hasFilm(templateId: entry.templateId)
    }

    /// Lit le catalogue et l'index des films, la copie de l'appareil d'abord. `nil` tant que l'un des deux n'a
    /// jamais répondu : la page le dit et propose de réessayer.
    static func load(
        catalogue: any StickerCatalogueStoreProviding,
        films: any StickerFilmIndexProviding,
        language: String
    ) async -> StickerCatalogueSource? {
        async let index = catalogue.searchIndex(languages: StickerCatalogueLanguages.indexed(for: language))
        async let filmIndex = films.filmIndex()
        guard let index = await index, let filmIndex = await filmIndex else { return nil }
        return StickerCatalogueSource(index: index, films: filmIndex, language: language)
    }

    /// Le même catalogue, qui sait quels de ses dessins écrivent leur donnée. Un dessin sans film sans donnée
    /// reste un sticker du catalogue : son film d'origine porte déjà sa valeur.
    func servingInstants(_ index: StickerCatalogueInstantIndex, blankFilms: StickerFilmIndex) -> StickerCatalogueSource {
        var served = self
        served.instants = offered.reduce(into: [:]) { found, entry in
            guard let instant = index.instant(forTemplateId: entry.templateId),
                  blankFilms.hasFilm(templateId: entry.templateId) else { return }
            found[entry.templateId] = instant
        }
        return served
    }

    /// Le même catalogue, avec les Instants déjà connus : une relecture garde ce qu'elle a déjà servi.
    func servingInstants(_ known: [String: StickerCatalogueInstant]) -> StickerCatalogueSource {
        var served = self
        let templateIds = Set(offered.map(\.templateId))
        served.instants = known.filter { templateIds.contains($0.key) }
        return served
    }

    /// Lit l'index des Instants et celui de leurs films sans donnée, la copie de l'appareil d'abord ; `nil`
    /// tant que l'un des deux n'a jamais répondu.
    static func loadInstants(
        instants: any StickerCatalogueInstantProviding = StickerCatalogueInstantStore.shared,
        blankFilms: any StickerFilmIndexProviding = StickerFilmStore.instants
    ) async -> (StickerCatalogueInstantIndex, StickerFilmIndex)? {
        async let index = instants.instantIndex()
        async let films = blankFilms.filmIndex()
        guard let index = await index, let films = await films else { return nil }
        return (index, films)
    }

    func title(of entry: StickerCatalogueEntry) -> String {
        document?.title(of: entry) ?? entry.title
    }

    func moodLabel(_ mood: String) -> String {
        document?.moods[mood]?.label ?? mood
    }

    func packName(_ slug: String) -> String {
        document?.packs[slug]?.name ?? slug
    }
}

/// **L'invitation à compléter (#22810, `docs/product/stickers-a-deux.md`).**
///
/// La moitié la plus récente qu'une AUTRE personne a laissée ouverte, et les stickers qui la complètent. La page du
/// catalogue les pose en premier, et celui qu'on choisit part en RÉPONSE à ce message : la fusion tient même si un
/// autre message s'intercale.
///
/// Une moitié que ce lecteur n'a pas ouverte ne fait rien proposer (#22947) : la proposition dirait ce que le
/// voile cache. Floutée, elle invite dès que le flou a été levé une fois ; à vue unique, jamais. Et elle ne PREND
/// rien (#22976) : pour ce lecteur elle n'est pas une moitié, donc son complément reste proposé, et elle ne cache
/// pas la moitié ouverte qui la précède. La feuille se tient exactement comme si le message voilé était ordinaire.
nonisolated struct StickerComplementInvitation: Equatable, Sendable {
    let messageId: String
    /// Les `templateId` qui complètent la moitié, dans l'ordre de la table.
    let templateIds: [String]

    /// Un message supprimé ne se joue pas à deux, ici comme dans le fil. `messages` sont ceux que le fil montre :
    /// l'appelant en retire les éphémères échus (`ConversationStickerCatalogue`).
    static func awaited(
        in messages: [MeeshyMessage],
        combinations: StickerCombinationTable,
        viewerId: String,
        revealedOnce: Set<String> = []
    ) -> StickerComplementInvitation? {
        guard !combinations.combinations.isEmpty, !viewerId.isEmpty else { return nil }
        let openings = StickerHalfOpenings(viewerId: viewerId, revealedOnce: revealedOnce)
        let pairing = messages.map { message in
            StickerPairingMessage(
                id: message.id,
                senderId: message.senderId,
                replyToId: message.replyToId,
                halves: halves(of: message, in: combinations, openedBy: openings)
            )
        }
        guard pairing.contains(where: { !$0.halves.isEmpty }),
              let awaited = StickerPairingLaw.awaitedHalf(in: pairing, viewerId: viewerId) else { return nil }
        let templateIds = combinations.templateIds(completing: awaited.complements)
        guard !templateIds.isEmpty else { return nil }
        return StickerComplementInvitation(messageId: awaited.messageId, templateIds: templateIds)
    }

    /// Au moins un complément est un sticker du catalogue Meeshy : sa page le propose en premier.
    var completesFromTheCatalogue: Bool {
        templateIds.contains { StickerCatalogueTemplate(templateId: $0) != nil }
    }

    /// Les compléments qu'un pack de créateur INSTALLÉ propose (#22861) : le premier pack, dans l'ordre de la
    /// table, que ce lecteur possède, et les clés de ses compléments. `nil` quand aucun complément n'est dans
    /// un pack installé : la feuille n'a alors aucune page à ouvrir pour lui.
    func packComplements(installed: [StickerPack]?) -> StickerPackComplements? {
        let named = templateIds.compactMap { StickerPackTemplateID.parse($0) }
        let owned = Set((installed ?? []).map { $0.slug })
        guard let slug = named.first(where: { owned.contains($0.slug) })?.slug else { return nil }
        return StickerPackComplements(slug: slug, keys: named.filter { $0.slug == slug }.map { $0.key })
    }

    /// Le pack de créateur à aller chercher (#23049) : le premier, dans l'ordre de la table, qui porte un
    /// complément quand AUCUNE page de ce lecteur n'en propose, ni le catalogue Meeshy ni un pack installé.
    /// `nil` tant que ses packs installés ne sont pas connus : la feuille ne dit pas « vous ne l'avez pas »
    /// avant de le savoir.
    func missingPack(installed: [StickerPack]?) -> String? {
        guard !completesFromTheCatalogue, let installed else { return nil }
        let owned = Set(installed.map { $0.slug })
        let named = templateIds.compactMap { StickerPackTemplateID.parse($0) }
        guard !named.contains(where: { owned.contains($0.slug) }) else { return nil }
        return named.first?.slug
    }

    /// Les moitiés que la loi lit de ce message POUR CE LECTEUR : aucune tant qu'il ne l'a pas ouvert.
    private static func halves(
        of message: MeeshyMessage,
        in combinations: StickerCombinationTable,
        openedBy openings: StickerHalfOpenings
    ) -> [StickerHalf] {
        guard message.deletedAt == nil else { return [] }
        let halves = combinations.halves(ofTemplateId: message.sticker?.templateId)
        guard !halves.isEmpty, openings.hasOpened(StickerHalfOpenings.Half(message: message)) else { return [] }
        return halves
    }
}
