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
    /// Les stickers offerts, dans l'ordre du catalogue.
    let offered: [StickerCatalogueEntry]
    let offeredIds: Set<String>
    /// Les séries qui ont au moins un sticker offert, dans l'ordre de la feuille.
    let packs: [StickerCataloguePack]
    /// Les humeurs qui ont au moins un sticker offert, dans l'ordre du catalogue.
    let moods: [String]
    /// Le document de la langue du lecteur : titres, noms des séries, libellés des humeurs.
    let document: StickerCatalogueLanguageDocument?
    /// Les Mee que le catalogue range ET que ce binaire redessine, par identifiant d'entrée (#22958). La page ne
    /// les parcourt pas ; sa recherche les trouve.
    let mee: [String: MeeSticker]

    init(index: StickerSearchIndex, films: StickerFilmIndex, language: String,
         mee: (String) -> MeeSticker? = { MeeStickerCatalog.sticker(forTemplateID: $0) }) {
        let offered = index.entries.filter { Self.offers($0, films: films) }
        let moodsPresent = Set(offered.map(\.mood))
        self.index = index
        self.offered = offered
        self.offeredIds = Set(offered.map(\.id))
        self.packs = StickerCataloguePack.offered(for: offered)
        self.moods = index.moods.filter { moodsPresent.contains($0) }
        self.document = index.document(for: StickerCatalogueLanguages.language(for: language))
        self.mee = index.entries.reduce(into: [:]) { redrawn, entry in
            guard entry.render == .mee, let sticker = mee(entry.templateId) else { return }
            redrawn[entry.id] = sticker
        }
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

/// **Ce que la page du catalogue montre (#22810)** — la règle, pure.
///
/// Trois listes, dans l'ordre où la page les pose :
/// - `complements` : les stickers qui complètent la moitié qu'une autre personne a laissée ouverte ;
/// - `suggested` : ceux que le message en cours appelle, par mot, dernier mot et humeur — rien pendant une recherche ;
/// - `listed` : la réponse à la recherche, ou la série et l'humeur choisies. La réponse à la recherche porte
///   aussi, là où la page sait les envoyer, les Mee que ce binaire redessine (#22958).
nonisolated struct StickerCatalogueListing: Equatable {

    nonisolated struct Filter: Equatable {
        /// La série montrée ; `nil` : toutes.
        var pack: String?
        /// L'humeur montrée ; `nil` : toutes.
        var mood: String?
    }

    static let suggestionLimit = 8
    /// Le sens appelle aussi des Mee, que cette page n'offre pas : on en demande assez pour remplir la section.
    static let suggestionReach = 32
    static let searchLimit = 240

    let complements: [StickerCatalogueEntry]
    let suggested: [StickerCatalogueEntry]
    let listed: [StickerCatalogueEntry]
    let isSearching: Bool

    /// La série sur laquelle la page s'ouvre : la première offerte, la plus récente des séries validées.
    static func openingFilter(for source: StickerCatalogueSource) -> Filter {
        Filter(pack: source.packs.first?.slug, mood: nil)
    }

    static func make(
        source: StickerCatalogueSource,
        query: String,
        draft: String,
        filter: Filter,
        completing templateIds: [String],
        offersMee: Bool = false
    ) -> StickerCatalogueListing {
        let complements = templateIds
            .compactMap { source.index.entry(templateId: $0) }
            .filter { source.offeredIds.contains($0.id) }
        let wanted = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard wanted.isEmpty else {
            let matches = source.index.search(wanted, options: StickerQueryOptions(limit: searchLimit)).map(\.entry)
            let answers = Self.found(among: matches, in: source, offersMee: offersMee)
            return StickerCatalogueListing(complements: complements, suggested: [], listed: answers, isSearching: true)
        }
        let shown = Set(complements.map(\.id))
        let suggested = draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? []
            : source.index.suggestions(for: draft, options: StickerQueryOptions(limit: suggestionReach))
                .map(\.entry)
                .filter { source.offeredIds.contains($0.id) && !shown.contains($0.id) }
        let listed = source.offered.filter { entry in
            (filter.pack == nil || entry.pack == filter.pack) && (filter.mood == nil || entry.mood == filter.mood)
        }
        return StickerCatalogueListing(
            complements: complements,
            suggested: Array(suggested.prefix(suggestionLimit)),
            listed: listed,
            isSearching: false
        )
    }

    /// Ce que la recherche garde, dans son ordre : les dessins offerts et, là où la page sait les envoyer, les
    /// Mee que ce binaire redessine (#22958). Un Mee que le catalogue range dans deux séries ne paraît qu'une fois.
    static func found(
        among matches: [StickerCatalogueEntry],
        in source: StickerCatalogueSource,
        offersMee: Bool
    ) -> [StickerCatalogueEntry] {
        matches.reduce(into: (kept: [StickerCatalogueEntry](), mee: Set<String>())) { answers, entry in
            if source.offeredIds.contains(entry.id) {
                answers.kept.append(entry)
            } else if offersMee, let sticker = source.mee[entry.id], answers.mee.insert(sticker.id).inserted {
                answers.kept.append(entry)
            }
        }.kept
    }

    /// Une moitié de sticker à deux : elle appelle sa complémentaire, et sa case le signale. Le sticker entier
    /// d'un duo n'est jamais offert, donc tout sticker offert qui déclare un duo en est une moitié.
    static func playsInPair(_ entry: StickerCatalogueEntry) -> Bool {
        guard let duo = entry.duo else { return false }
        return duo.role != .fusion
    }

    /// Des rangées de `columns` stickers : chacune est un enfant direct de la pile paresseuse de la page, d'une
    /// hauteur connue, donc seules celles de l'écran existent.
    static func rows(_ entries: [StickerCatalogueEntry], columns: Int) -> [[StickerCatalogueEntry]] {
        let width = max(1, columns)
        return stride(from: 0, to: entries.count, by: width).map { start in
            Array(entries[start..<min(start + width, entries.count)])
        }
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
