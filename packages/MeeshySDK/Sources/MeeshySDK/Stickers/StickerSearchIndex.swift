import Foundation

// MARK: - L'index de la recherche de stickers par le sens (#22810)

/// Des listes rangées sous des termes, **dans l'ordre où les termes sont
/// entrés**. Le web garde cet ordre (`Map`) et le résultat en dépend : le mot
/// retenu pour un sticker est celui du premier terme qui l'a fait sortir.
struct StickerTermLists<Value: Equatable & Sendable>: Sendable {
    private(set) var terms: [String] = []
    private(set) var lists: [[Value]] = []
    private var positions: [String: Int] = [:]
    /// Le plus grand nombre de mots d'un terme : au-delà, aucune suite de
    /// mots d'un message ne peut en être un.
    private(set) var longestTerm = 0

    func position(of term: String) -> Int? {
        positions[term]
    }

    func list(for term: String) -> [Value]? {
        positions[term].map { lists[$0] }
    }

    /// Ajoute à la liste du terme, sauf si la valeur vient d'y entrer.
    mutating func push(_ value: Value, to term: String) {
        let position = slot(for: term)
        if lists[position].last != value { lists[position].append(value) }
    }

    /// Ajoute à la liste du terme, sauf si la valeur y est déjà.
    mutating func add(_ value: Value, to term: String) {
        let position = slot(for: term)
        if !lists[position].contains(value) { lists[position].append(value) }
    }

    private mutating func slot(for term: String) -> Int {
        if let position = positions[term] { return position }
        positions[term] = terms.count
        terms.append(term)
        lists.append([])
        longestTerm = max(longestTerm, term.split(separator: " ").count)
        return terms.count - 1
    }

    /// Les termes PRÉSENTS dans un texte, mot pour mot, dans l'ordre où ils
    /// sont entrés dans l'index. Un terme est présent quand ses mots se
    /// suivent dans le texte : c'est le `contains` du web, lu depuis les mots
    /// du texte plutôt que depuis chaque terme de l'index.
    func present(in words: [String]) -> [Int] {
        guard !words.isEmpty, longestTerm > 0 else { return [] }
        var found = Set<Int>()
        for start in words.indices {
            var phrase = ""
            for end in start..<min(words.count, start + longestTerm) {
                phrase = phrase.isEmpty ? words[end] : phrase + " " + words[end]
                if let position = positions[phrase] { found.insert(position) }
            }
        }
        return found.sorted()
    }
}

/// **L'index de recherche, bâti une fois par jeu de langues** — miroir de
/// `buildStickerSearchIndex` (`packages/shared/utils/sticker-search.ts`).
///
/// Il se bâtit sur l'appareil, depuis le catalogue lu : aucun texte ne part au
/// serveur, que la conversation soit chiffrée ou non.
public struct StickerSearchIndex: Sendable {
    public let entries: [StickerCatalogueEntry]
    /// Les humeurs, dans l'ordre où la feuille les présente.
    public let moods: [String]
    /// Les langues indexées, dans l'ordre du lecteur.
    public let languages: [String]
    public let documents: [StickerCatalogueLanguageDocument]

    /// Terme normalisé → stickers qui le portent en mot-clé.
    let keywords: StickerTermLists<Int>
    /// Mot normalisé → stickers dont le TITRE le contient.
    let titleWords: StickerTermLists<Int>
    /// Mot normalisé → humeurs qu'il trahit.
    let moodWords: StickerTermLists<String>
    let byMood: [String: [Int]]
    let byId: [String: Int]

    /// Un mot-clé porté par au moins trois stickers dont une large part partage
    /// une humeur TRAHIT cette humeur.
    static let moodEvidenceMinimum = 3
    static let moodEvidenceShare = 0.4

    public init(catalogue: StickerCatalogue) {
        self.init(core: catalogue.core, documents: catalogue.documents)
    }

    public init(core: StickerCatalogueCore, documents: [StickerCatalogueLanguageDocument]) {
        var keywords = StickerTermLists<Int>()
        var titleWords = StickerTermLists<Int>()
        var byMood: [String: [Int]] = [:]
        for (index, entry) in core.stickers.enumerated() {
            byMood[entry.mood, default: []].append(index)
            for document in documents {
                for keyword in document.keywords(of: entry) {
                    let term = StickerSearchText.normalized(keyword)
                    if !term.isEmpty { keywords.push(index, to: term) }
                }
                for word in StickerSearchText.words(document.title(of: entry)) where word.utf16.count > 1 {
                    titleWords.push(index, to: word)
                }
            }
        }
        self.entries = core.stickers
        self.moods = core.moods
        self.languages = documents.map(\.lang)
        self.documents = documents
        self.moodWords = Self.moodWords(core: core, documents: documents, keywords: keywords)
        self.keywords = keywords
        self.titleWords = titleWords
        self.byMood = byMood
        self.byId = Dictionary(core.stickers.enumerated().map { ($0.element.id, $0.offset) }, uniquingKeysWith: { _, last in last })
    }

    /// Les mots déclencheurs écrits à la main dans chaque document, puis ceux
    /// que le catalogue trahit de lui-même. Les humeurs se lisent dans l'ordre
    /// du catalogue : c'est celui des documents servis.
    private static func moodWords(
        core: StickerCatalogueCore,
        documents: [StickerCatalogueLanguageDocument],
        keywords: StickerTermLists<Int>
    ) -> StickerTermLists<String> {
        var moodWords = StickerTermLists<String>()
        for document in documents {
            for mood in core.moods {
                guard let declared = document.moods[mood] else { continue }
                for trigger in [declared.label] + declared.words {
                    let term = StickerSearchText.normalized(trigger)
                    if !term.isEmpty { moodWords.add(mood, to: term) }
                }
            }
        }
        for (position, term) in keywords.terms.enumerated() {
            let stickers = keywords.lists[position]
            guard stickers.count >= moodEvidenceMinimum else { continue }
            var order: [String] = []
            var counts: [String: Int] = [:]
            for index in stickers {
                let mood = core.stickers[index].mood
                if counts[mood] == nil { order.append(mood) }
                counts[mood, default: 0] += 1
            }
            for mood in order where Double(counts[mood] ?? 0) / Double(stickers.count) >= moodEvidenceShare {
                moodWords.add(mood, to: term)
            }
        }
        return moodWords
    }

    /// L'entrée qu'un identifiant de catalogue désigne.
    public func entry(id: String) -> StickerCatalogueEntry? {
        byId[id].map { entries[$0] }
    }

    /// L'entrée qu'un `templateId` de message désigne : un `cat.<id>`, ou un
    /// Mee rangé au catalogue.
    public func entry(templateId: String?) -> StickerCatalogueEntry? {
        guard let templateId else { return nil }
        if let template = StickerCatalogueTemplate(templateId: templateId) {
            return entry(id: "\(template.directory).\(template.name)")
        }
        return entries.first { $0.render == .mee && $0.templateId == templateId }
    }

    /// Le document de la langue demandée ; à défaut, celui de la première
    /// langue du lecteur.
    public func document(for language: String) -> StickerCatalogueLanguageDocument? {
        documents.first { $0.lang == language } ?? documents.first
    }
}

/// Ce qu'un sticker VEUT DIRE dans une langue : pour sa fiche, pour sa copie,
/// et pour ce qu'un lecteur d'écran en dit.
public struct StickerSemanticsView: Equatable, Sendable, Decodable {
    public let title: String
    public let mood: String
    public let moodLabel: String
    public let category: String
    public let categoryLabel: String
    public let keywords: [String]

    public init(title: String, mood: String, moodLabel: String, category: String, categoryLabel: String, keywords: [String]) {
        self.title = title
        self.mood = mood
        self.moodLabel = moodLabel
        self.category = category
        self.categoryLabel = categoryLabel
        self.keywords = keywords
    }
}

extension StickerSearchIndex {
    /// Miroir de `stickerSemanticsIn`.
    public func semantics(of id: String, in language: String) -> StickerSemanticsView? {
        guard let entry = entry(id: id) else { return nil }
        let document = document(for: language)
        return StickerSemanticsView(
            title: document?.title(of: entry) ?? entry.title,
            mood: entry.mood,
            moodLabel: document?.moods[entry.mood]?.label ?? entry.mood,
            category: entry.category,
            categoryLabel: document?.categories[entry.category] ?? entry.category,
            keywords: document?.keywords(of: entry) ?? entry.keywords
        )
    }
}
