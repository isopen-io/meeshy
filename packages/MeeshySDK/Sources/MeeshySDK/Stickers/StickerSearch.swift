import Foundation

// MARK: - Chercher et suggérer un sticker par le sens (#22810)

/// Un sticker sorti d'une recherche ou d'une suggestion, et pourquoi.
public struct StickerMatch: Equatable, Sendable {
    public enum Reason: String, Sendable, Decodable {
        /// Un mot-clé du sticker est dans le texte.
        case word = "mot"
        /// Ce mot-clé est le DERNIER mot tapé.
        case lastWord = "dernier-mot"
        /// Le texte trahit l'humeur du sticker.
        case mood = "humeur"
        /// Un mot du texte est dans le titre du sticker.
        case title = "titre"
    }

    public let entry: StickerCatalogueEntry
    public let score: Int
    public let reasons: [Reason]
    /// Le mot ou la phrase du texte qui a fait sortir ce sticker.
    public let matched: String

    public init(entry: StickerCatalogueEntry, score: Int, reasons: [Reason], matched: String) {
        self.entry = entry
        self.score = score
        self.reasons = reasons
        self.matched = matched
    }
}

public struct StickerQueryOptions: Equatable, Sendable {
    public var limit: Int?
    /// Les packs que le lecteur a installés ; `nil` ⇒ tous.
    public var packs: Set<String>?
    /// Au plus N stickers par catégorie : la variété avant la redite.
    public var perCategory: Int?

    public init(limit: Int? = nil, packs: Set<String>? = nil, perCategory: Int? = nil) {
        self.limit = limit
        self.packs = packs
        self.perCategory = perCategory
    }
}

/// Les points d'un sticker pendant une requête, dans l'ordre où les stickers
/// sont sortis.
private struct StickerTallies {
    struct Tally {
        var score: Int
        var reasons: [StickerMatch.Reason]
        let matched: String
    }

    private(set) var order: [Int] = []
    private(set) var tallies: [Int: Tally] = [:]

    /// Une raison ne compte qu'une fois par sticker, sauf le mot-clé : chaque
    /// mot-clé présent ajoute ses points.
    mutating func credit(_ index: Int, _ points: Int, _ reason: StickerMatch.Reason, _ matched: String) {
        guard var tally = tallies[index] else {
            order.append(index)
            tallies[index] = Tally(score: points, reasons: [reason], matched: matched)
            return
        }
        let known = tally.reasons.contains(reason)
        if known, reason != .word { return }
        if !known { tally.reasons.append(reason) }
        tally.score += points
        tallies[index] = tally
    }
}

/// **La recherche et la suggestion** — miroir de `searchStickers` et de
/// `suggestStickers` (`packages/shared/utils/sticker-search.ts`), éprouvé par
/// les vecteurs partagés `fixtures/sticker-search`.
///
/// Les poids sont ceux du web : mot-clé +4, dernier mot +4, humeur +3, titre +2.
extension StickerSearchIndex {

    static let suggestionLimit = 12
    static let suggestionsPerCategory = 2
    static let searchLimit = 24

    /// Ce que le MESSAGE en cours appelle. Rien quand rien ne s'y rapporte :
    /// on ne propose pas au hasard.
    public func suggestions(for message: String, options: StickerQueryOptions = StickerQueryOptions()) -> [StickerMatch] {
        let words = StickerSearchText.words(message)
        guard let last = words.last else { return [] }
        var tallies = StickerTallies()
        for position in keywords.present(in: words) {
            let term = keywords.terms[position]
            let stickers = keywords.lists[position]
            let bonus = term.split(separator: " ").count - 1
            for index in stickers { tallies.credit(index, 4 + bonus, .word, term) }
            guard term == last || Self.ends(term, with: " " + last) else { continue }
            for index in stickers { tallies.credit(index, 4, .lastWord, term) }
        }
        creditMoods(in: words, into: &tallies)
        for word in words {
            for index in titleWords.list(for: word) ?? [] { tallies.credit(index, 2, .title, word) }
        }
        return ranked(
            tallies,
            limit: options.limit ?? Self.suggestionLimit,
            perCategory: options.perCategory ?? Self.suggestionsPerCategory,
            packs: options.packs
        )
    }

    /// Le champ de recherche : chaque mot tapé est un PRÉFIXE, et un sticker
    /// qui répond à TOUS les mots passe devant.
    public func search(_ query: String, options: StickerQueryOptions = StickerQueryOptions()) -> [StickerMatch] {
        let words = StickerSearchText.words(query)
        guard !words.isEmpty else { return [] }
        let normalized = words.joined(separator: " ")
        var tallies = StickerTallies()
        var hits: [Int: Set<String>] = [:]
        for (position, term) in keywords.terms.enumerated() {
            let termWords = term.split(separator: " ")
            let exact = term == normalized
            for word in words where termWords.contains(where: { Self.starts($0, with: word) }) {
                let points = exact ? 8 : (termWords.contains { $0 == word } ? 4 : 2)
                for index in keywords.lists[position] {
                    tallies.credit(index, points, .word, term)
                    hits[index, default: []].insert(word)
                }
            }
        }
        for (position, titleWord) in titleWords.terms.enumerated() {
            for word in words where Self.starts(titleWord, with: word) {
                for index in titleWords.lists[position] {
                    tallies.credit(index, 2, .title, titleWord)
                    hits[index, default: []].insert(word)
                }
            }
        }
        creditMoods(in: words, into: &tallies)
        if words.count > 1 {
            for (index, found) in hits where found.count == words.count {
                tallies.credit(index, 4 * words.count, .word, normalized)
            }
        }
        return ranked(tallies, limit: options.limit ?? Self.searchLimit, perCategory: options.perCategory, packs: options.packs)
    }

    /// Les mots qui trahissent une humeur font sortir les stickers de cette
    /// humeur.
    private func creditMoods(in words: [String], into tallies: inout StickerTallies) {
        for position in moodWords.present(in: words) {
            let term = moodWords.terms[position]
            for mood in moodWords.lists[position] {
                for index in byMood[mood] ?? [] { tallies.credit(index, 3, .mood, term) }
            }
        }
    }

    /// Du plus fort au plus faible, puis dans l'ordre du catalogue ; au plus
    /// `perCategory` stickers par catégorie, puis la limite.
    private func ranked(_ tallies: StickerTallies, limit: Int, perCategory: Int?, packs: Set<String>?) -> [StickerMatch] {
        let order = tallies.order
            .filter { packs?.contains(entries[$0].pack) ?? true }
            .sorted { left, right in
                let leftScore = tallies.tallies[left]?.score ?? 0
                let rightScore = tallies.tallies[right]?.score ?? 0
                return leftScore != rightScore ? leftScore > rightScore : left < right
            }
        var seen: [String: Int] = [:]
        var matches: [StickerMatch] = []
        for index in order {
            guard let tally = tallies.tallies[index] else { continue }
            let entry = entries[index]
            let count = seen[entry.category] ?? 0
            if let perCategory, count >= perCategory { continue }
            seen[entry.category] = count + 1
            matches.append(StickerMatch(entry: entry, score: tally.score, reasons: tally.reasons, matched: tally.matched))
        }
        return Array(matches.prefix(max(0, limit)))
    }

    /// Les comparaisons de début et de fin se font scalaire par scalaire, comme
    /// le web les fait unité par unité : un préfixe ne s'arrête pas aux
    /// frontières d'un groupe de graphèmes.
    private static func starts<Text: StringProtocol>(_ text: Text, with prefix: String) -> Bool {
        text.unicodeScalars.starts(with: prefix.unicodeScalars)
    }

    private static func ends(_ text: String, with suffix: String) -> Bool {
        text.unicodeScalars.reversed().starts(with: suffix.unicodeScalars.reversed())
    }
}
