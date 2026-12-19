import Foundation

/// Les libellés et les mots des 29 humeurs dans une langue : aucun manifeste ne les porte.
public struct StickerMoodLexicon: Equatable, Sendable, Decodable {
    public let lang: String
    public let moods: [String: StickerCatalogueLanguageDocument.Mood]

    public init(lang: String, moods: [String: StickerCatalogueLanguageDocument.Mood]) {
        self.lang = lang
        self.moods = moods
    }
}

/// **La recherche, la suggestion et le moment nourris par les manifestes de pack (#23141, #23147)** — miroir Swift
/// de `stickerCatalogueOfRevisions` (`packages/shared/utils/sticker-revision-adapters.ts`).
/// `StickerRevisionCatalogueVectorTests` rejoue les cas `catalogue`, `ids`, `categories`, `moment` et `search` des
/// vecteurs communs (`packages/shared/fixtures/sticker-revision-adapters/`).
///
/// Les lois de sens (`StickerSearchIndex`, `StickerMoment`) restent inchangées : elles lisent un cœur et un document
/// par langue. Ce type leur donne ceux des packs installés. L'identité d'une entrée est celle de la référence de son
/// item, `<pack>/<clé>` ; une entrée de manifeste n'a donc ni `templateId` d'hier ni film du catalogue d'hier.
public enum StickerRevisionCatalogue {

    static let frenchLanguage = "fr"
    static let meeshyPublisher = "meeshy"
    /// `PACK_LANGUAGES` : l'ordre où deux libellés se comparent.
    static let packLanguages = ["fr", "en", "es", "pt", "de", "it", "ar"]
    private static let publisherSeparator = "/"
    private static let packMark = "#"

    /// Le cœur et les documents de langue que lisent la recherche, la suggestion et le moment.
    public static func catalogue(of revisions: [StickerPackRevision], lexicons: [StickerMoodLexicon]) -> StickerCatalogue {
        let current = StickerRevisionCombinations.current(revisions)
        let placed = placed(current)
        let stickers = placed.map(entry(of:))
        let used = Set(stickers.map(\.mood))
        let moods = StickerMood.allCases.map(\.rawValue).filter(used.contains)
        let documents = lexicons.map { document(of: $0, revisions: current, placed: placed) }
        return StickerCatalogue(core: StickerCatalogueCore(moods: moods, stickers: stickers), documents: documents)
    }

    /// L'index des lois de sens, prêt à chercher.
    public static func searchIndex(of revisions: [StickerPackRevision], lexicons: [StickerMoodLexicon]) -> StickerSearchIndex {
        StickerSearchIndex(catalogue: catalogue(of: revisions, lexicons: lexicons))
    }

    // MARK: - Les entrées

    struct Category: Equatable {
        let name: String
        let labels: [String: String]
        let fallback: String
    }

    struct Placed {
        let revision: StickerPackRevision
        let item: StickerPackRevisionItem
        let category: Category

        var identity: String { StickerRevisionCombinations.identity(revision.pack, item.key) }
    }

    static func entry(of placed: Placed) -> StickerCatalogueEntry {
        let identity = placed.identity
        return StickerCatalogueEntry(
            id: identity,
            pack: placed.revision.pack,
            title: placed.item.titles[frenchLanguage] ?? placed.item.key,
            mood: placed.item.meaning.mood?.rawValue ?? identity,
            category: placed.category.name,
            keywords: placed.item.meaning.keywords[frenchLanguage] ?? [],
            emoji: placed.item.alt,
            duo: duo(of: placed.item, in: placed.revision),
            moment: placed.item.meaning.moment,
            render: .svg
        )
    }

    /// La première combinaison du manifeste où l'item tient un rôle, lu dans l'ordre `a`, `b`, `fusion`.
    static func duo(of item: StickerPackRevisionItem, in revision: StickerPackRevision) -> StickerCatalogueDuo? {
        for combination in revision.combinations {
            let roles: [(StickerCatalogueDuo.Role, String)] = [(.a, combination.a), (.b, combination.b), (.fusion, combination.fusion)]
            if let role = roles.first(where: { $0.1 == item.key })?.0 {
                return StickerCatalogueDuo(key: "\(revision.pack).\(combination.key)", role: role)
            }
        }
        return nil
    }

    // MARK: - Les catégories (#23211)

    struct Declaration {
        let pack: String
        let key: String
        let shared: String
        let labels: [String: String]
    }

    static func inLanguage<T>(_ map: [String: T], _ lang: String) -> T? {
        map[lang] ?? map[frenchLanguage]
    }

    /// Deux libellés sont les mêmes quand ils S'AFFICHENT pareil dans les sept langues, comparés unité UTF-16 par
    /// unité UTF-16 : `==` tiendrait « ê » et « e + ◌̂ » pour égaux.
    static func sameLabels(_ left: [String: String], _ right: [String: String]) -> Bool {
        packLanguages.allSatisfy { lang in
            switch (inLanguage(left, lang), inLanguage(right, lang)) {
            case (nil, nil): true
            case (let l?, let r?): l.utf16.elementsEqual(r.utf16)
            default: false
            }
        }
    }

    static func publisherScope(of revision: StickerPackRevision) -> String {
        revision.publisher.slug == meeshyPublisher ? "" : revision.publisher.slug + publisherSeparator
    }

    /// Les catégories que nomme au moins un item de son pack : les seules qui comptent.
    static func namedDeclarations(of revision: StickerPackRevision) -> [Declaration] {
        let named = Set(revision.items.compactMap(\.meaning.category))
        return revision.categories.filter { named.contains($0.key) }.map {
            Declaration(pack: revision.pack, key: $0.key, shared: publisherScope(of: revision) + $0.key, labels: $0.labels)
        }
    }

    static func labelGroups(_ declarations: [Declaration]) -> [[Declaration]] {
        declarations.reduce(into: [[Declaration]]()) { groups, declaration in
            if let at = groups.firstIndex(where: { $0.first.map { sameLabels($0.labels, declaration.labels) } ?? false }) {
                groups[at].append(declaration)
            } else {
                groups.append([declaration])
            }
        }
    }

    /// Le plus petit slug d'un groupe, dans l'ordre des unités UTF-16.
    static func smallestPack(of group: [Declaration]) -> String {
        group.map(\.pack).reduce(group[0].pack) { smallest, pack in
            pack.utf16.lexicographicallyPrecedes(smallest.utf16) ? pack : smallest
        }
    }

    /// La catégorie de chaque item nommé, indexée par `<pack>/<clé de catégorie>`.
    static func namedCategories(_ revisions: [StickerPackRevision]) -> [String: Category] {
        var order: [String] = []
        var byShared: [String: [Declaration]] = [:]
        for declaration in revisions.flatMap(namedDeclarations(of:)) {
            if byShared[declaration.shared] == nil { order.append(declaration.shared) }
            byShared[declaration.shared, default: []].append(declaration)
        }
        var named: [String: Category] = [:]
        for shared in order {
            let groups = labelGroups(byShared[shared] ?? [])
            for group in groups {
                let name = groups.count == 1 ? shared : "\(shared)\(packMark)\(smallestPack(of: group))"
                for declaration in group {
                    named[declaration.pack + publisherSeparator + declaration.key] =
                        Category(name: name, labels: declaration.labels, fallback: declaration.key)
                }
            }
        }
        return named
    }

    /// Un item sans catégorie compte dans celle de son pack, libellée du nom du pack.
    static func packCategory(of revision: StickerPackRevision) -> Category {
        Category(name: packMark + revision.pack,
                 labels: revision.names.filter { packLanguages.contains($0.key) }.mapValues(\.name), fallback: revision.pack)
    }

    static func placed(_ revisions: [StickerPackRevision]) -> [Placed] {
        let named = namedCategories(revisions)
        return revisions.flatMap { revision in
            revision.items.map { item in
                let category = item.meaning.category.flatMap { named[revision.pack + publisherSeparator + $0] }
                return Placed(revision: revision, item: item, category: category ?? packCategory(of: revision))
            }
        }
    }

    // MARK: - Les documents

    /// Son lexique de mots-clés reste vide : les mots-clés des autres langues attendent la loi de #23236.
    static func document(of lexicon: StickerMoodLexicon, revisions: [StickerPackRevision],
                         placed: [Placed]) -> StickerCatalogueLanguageDocument {
        let lang = lexicon.lang
        var categories: [String: String] = [:]
        for entry in placed { categories[entry.category.name] = inLanguage(entry.category.labels, lang) ?? entry.category.fallback }
        let packs = Dictionary(revisions.map { revision -> (String, StickerCatalogueLanguageDocument.Pack) in
            let text = inLanguage(revision.names, lang)
            return (revision.pack, .init(name: text?.name ?? revision.pack, description: text?.description ?? ""))
        }, uniquingKeysWith: { first, _ in first })
        let titles: [(String, String)] = lang == frenchLanguage ? [] : placed.compactMap { entry in
            entry.item.titles[lang].map { (entry.identity, $0) }
        }
        return StickerCatalogueLanguageDocument(
            lang: lang, moods: lexicon.moods, categories: categories, packs: packs,
            titles: Dictionary(titles, uniquingKeysWith: { first, _ in first }), keywords: [:])
    }
}
