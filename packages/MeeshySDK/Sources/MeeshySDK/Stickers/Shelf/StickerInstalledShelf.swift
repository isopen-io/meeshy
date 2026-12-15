import Foundation

/// **Un item offert par un pack installé (#23147)** : la référence qu'un choix rend, l'item du manifeste qui la
/// dessine, son titre dans la langue du lecteur et son type.
public struct StickerInstalledShelfItem: Identifiable, Hashable, Sendable {
    /// La référence d'un item, sans variante ni texte de zone : la feuille la rend telle quelle, et un Instant y
    /// ajoute ses `slots`.
    public let ref: PackStickerRef
    public let item: StickerPackRevisionItem
    public let title: String
    public let kind: StickerKind

    /// L'identité de la référence, `<pack>/<clé>` : celle des favoris, des récents et de la recherche.
    public var id: String { StickerReference.pack(ref).identity }
}

/// Un pack installé tel que la feuille le range : sa version courante, son nom et ses items offerts.
public struct StickerInstalledShelfPack: Identifiable, Hashable, Sendable {
    public let slug: String
    public let rev: Int
    public let name: String
    public let publisher: PackPublisherRef
    public let items: [StickerInstalledShelfItem]

    public var id: String { slug }
}

/// **L'étagère des packs INSTALLÉS (#23147)** — ce que la feuille de stickers montre, nourri par les manifestes des
/// versions installées (`StickerInstalledRevisionsSync`, `StickerPackRevisionStore`), jamais par le catalogue
/// d'hier ni par une table côté client.
///
/// Pure : l'hôte lui remet les manifestes dans l'ordre de l'étagère, la langue du lecteur et les lexiques des
/// humeurs ; elle rend les packs, la recherche par le sens et le moment. Un pack retiré n'est plus dans les
/// manifestes remis : il quitte l'étagère. Le sticker ENTIER d'un duo n'est pas offert : il n'existe que par la
/// réunion de ses deux moitiés, comme dans le catalogue d'hier.
public struct StickerInstalledShelf: Sendable {
    /// Les packs de Mee et de Meo, que `MeeStickerCatalog` lisait du catalogue intégré : leurs émotions et leurs
    /// moments depuis le découpage thématique (#23999, #24015), et ceux d'hier tant qu'un cache les sert encore.
    public static let meePacks: Set<String> = ["mee-emotions", "mee-moments", "meo-emotions", "meo-moments", "mee-et-meo", "mee", "meo"]
    /// Les 200 gabarits, publiés en pack par C3.
    public static let templatesPack = "meeshy-gabarits"
    /// La loi rend aussi le sticker entier d'un duo, qui n'est pas offert : on lui en demande assez pour remplir.
    static let reachFactor = 4

    public let packs: [StickerInstalledShelfPack]
    public let index: StickerSearchIndex
    private let byIdentity: [String: StickerInstalledShelfItem]
    /// La table des noms d'hier (#23999) : un favori rangé avant le découpage thématique se relit par elle.
    private let aliases: StickerPackAliases?

    public init(revisions: [StickerPackRevision], language: String, lexicons: [StickerMoodLexicon], aliases: StickerPackAliases? = nil) {
        let current = StickerRevisionCombinations.current(revisions)
        let packs = current.map { Self.pack(of: $0, language: language) }
        self.packs = packs
        self.index = StickerRevisionCatalogue.searchIndex(of: current, lexicons: Self.withKeyLanguage(lexicons))
        self.byIdentity = Dictionary(packs.flatMap(\.items).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        self.aliases = aliases
    }

    public var items: [StickerInstalledShelfItem] { packs.flatMap(\.items) }

    /// Les packs de Mee et de Meo, dans l'ordre de l'étagère.
    public var meeshyCharacterPacks: [StickerInstalledShelfPack] { packs.filter { Self.meePacks.contains($0.slug) } }

    /// Le pack des gabarits, s'il est installé.
    public var templates: StickerInstalledShelfPack? { packs.first { $0.slug == Self.templatesPack } }

    /// Les autres packs : le catalogue Meeshy et ceux des créateurs.
    public var otherPacks: [StickerInstalledShelfPack] {
        packs.filter { !Self.meePacks.contains($0.slug) && $0.slug != Self.templatesPack }
    }

    /// L'item offert qu'une identité désigne — `nil` s'il a quitté l'étagère (pack retiré, item retiré d'une
    /// version) : un favori est un renvoi, ignoré à l'affichage, jamais purgé d'office.
    public func item(identity: String) -> StickerInstalledShelfItem? {
        if let item = byIdentity[identity] { return item }
        guard let today = aliases?.resolve(identity: identity) else { return nil }
        return byIdentity["\(today.pack)/\(today.key)"]
    }

    /// Les identités que la requête appelle, par mot, titre et sens. Tout se lit sur l'appareil.
    public func hits(for query: String, limit: Int = 240) -> Set<String> {
        let wanted = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !wanted.isEmpty else { return [] }
        return Set(index.search(wanted, options: StickerQueryOptions(limit: limit)).map(\.entry.id).filter { byIdentity[$0] != nil })
    }

    /// Ce que le message en cours appelle, dans l'ordre de la loi.
    public func suggestions(for message: String, limit: Int) -> [StickerInstalledShelfItem] {
        let reach = limit * Self.reachFactor
        return Array(index.suggestions(for: message, options: StickerQueryOptions(limit: reach))
            .compactMap { byIdentity[$0.entry.id] }.prefix(limit))
    }

    /// Ce que le moment appelle (#23125), dans l'ordre de la loi.
    public func momentary(_ reading: StickerMomentReading) -> [StickerInstalledShelfItem] {
        StickerMoment.now(index.entries.filter { $0.moment != nil }, reading: reading).compactMap { byIdentity[$0.id] }
    }

    /// L'index n'indexe mots-clés et titres que par document de langue, et le français est la langue des clés : il
    /// est toujours là, sans libellés d'humeur quand le lecteur n'en a pas encore — la recherche ne meurt pas au
    /// démarrage à froid.
    static func withKeyLanguage(_ lexicons: [StickerMoodLexicon]) -> [StickerMoodLexicon] {
        let key = StickerRevisionCatalogue.frenchLanguage
        return lexicons.contains { $0.lang == key } ? lexicons : lexicons + [StickerMoodLexicon(lang: key, moods: [:])]
    }

    // MARK: - Lecture d'un manifeste

    static func pack(of revision: StickerPackRevision, language: String) -> StickerInstalledShelfPack {
        let items = revision.items.compactMap { item -> StickerInstalledShelfItem? in
            let duo = StickerRevisionCatalogue.duo(of: item, in: revision)
            guard duo?.role != .fusion,
                  let ref = PackStickerRef(pack: revision.pack, rev: revision.rev, key: item.key, alt: item.alt)
            else { return nil }
            return StickerInstalledShelfItem(
                ref: ref,
                item: item,
                title: StickerRevisionCatalogue.inLanguage(item.titles, language) ?? item.key,
                kind: kind(of: item, duo: duo)
            )
        }
        return StickerInstalledShelfPack(
            slug: revision.pack, rev: revision.rev,
            name: StickerRevisionCatalogue.inLanguage(revision.names, language)?.name ?? revision.pack,
            publisher: revision.publisher, items: items)
    }

    /// Une moitié de duo se combine ; un item à zones écrit ce que l'auteur saisit, comme un Instant ; le reste est
    /// normal.
    static func kind(of item: StickerPackRevisionItem, duo: StickerCatalogueDuo?) -> StickerKind {
        if duo != nil { return .duo }
        return item.zones.isEmpty ? .normal : .instant
    }
}
