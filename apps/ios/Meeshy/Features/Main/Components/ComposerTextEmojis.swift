import Foundation

/// **Une dizaine d'emojis tirés du texte en cours** (#22483, loi 9 de
/// `docs/product/barre-de-saisie-vue-finale.md`).
///
/// Les mots les plus récents passent en premier : c'est le dernier mot tapé
/// ou dicté qui intéresse. Chaque mot se cherche dans la table des concepts
/// courants (sept langues), puis dans les NOMS Unicode des emojis (anglais,
/// exhaustifs). Ceux du texte passent EN TÊTE, puis la rangée habituelle
/// (récents, puis défauts) suit, entière : le contexte s'ajoute, il ne
/// remplace jamais (retour porteur, #22767).
nonisolated enum ComposerTextEmojis {
    static let limit = 10
    /// La bande : au plus `limit` emojis du texte, puis au plus `limit`
    /// habituels — jamais plus de deux dizaines à faire défiler.
    static let bandLimit = 2 * limit
    /// Un mot très générique (« heart », « face ») sortirait des dizaines
    /// d'emojis : chaque mot n'en apporte que quelques-uns.
    static let perWord = 3
    /// La rangée de tous les jours qui complète les récents au repli : la bande
    /// reste une rangée défilable d'une dizaine (écran 2 de la planche).
    static let everyday = ["👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "🎉", "😍", "👀", "✨", "💯"]

    static func suggestions(for text: String, recents: [String], defaults: [String]) -> [String] {
        suggestions(reading: ComposerTextReading(text: text), recents: recents, defaults: defaults)
    }

    /// La bande, depuis une lecture déjà faite : les emojis du texte EN TÊTE
    /// puis la rangée habituelle — affichée EN CONTINU, dès le champ vide
    /// (retour porteur 12).
    static func suggestions(reading: ComposerTextReading, recents: [String], defaults: [String]) -> [String] {
        let usual = unique(recents + defaults).prefix(limit)
        return Array(unique(reading.emojis + usual).prefix(bandLimit))
    }

    /// **La rangée ne paraît pas au repos** (retour porteur) : elle vient quand on touche
    /// l'icône emoji (`railOpen`) ou quand un mot du texte appelle un emoji, et alors elle porte aussi
    /// les habituels. Sinon, rien.
    static func band(reading: ComposerTextReading, railOpen: Bool, recents: [String], defaults: [String]) -> [String] {
        guard railOpen || !reading.emojis.isEmpty else { return [] }
        return suggestions(reading: reading, recents: recents, defaults: defaults)
    }

    /// Les emojis que le texte appelle, le dernier mot d'abord, au plus une dizaine.
    static func contextual(for text: String) -> [String] {
        ComposerTextReading(text: text).emojis
    }

    /// Chaque mot du texte qui appelle des emojis, le dernier d'abord, tel qu'il est écrit.
    static func cues(for text: String) -> [ComposerTextCue] {
        text.split(whereSeparator: { !$0.isLetter })
            .map(String.init)
            .filter { $0.count >= 2 }
            .reversed()
            .compactMap { word in
                let found = matches(for: fold(word))
                return found.isEmpty ? nil : ComposerTextCue(word: word, emojis: found)
            }
    }

    static func unique(_ emojis: [String]) -> [String] {
        emojis.reduce(into: [String]()) { acc, emoji in
            if !acc.contains(emoji) { acc.append(emoji) }
        }
    }

    private static func fold(_ word: String) -> String {
        word.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
    }

    /// Les mots du texte, en minuscules et sans accents.
    static func words(in text: String) -> [String] {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
            .split(whereSeparator: { !$0.isLetter })
            .map(String.init)
            .filter { $0.count >= 2 }
    }

    static func matches(for word: String) -> [String] {
        let curated = ComposerEmojiKeywords.index[word] ?? ComposerEmojiKeywords.index[singular(word)] ?? []
        let named = UnicodeEmojiNames.index[word] ?? UnicodeEmojiNames.index[singular(word)] ?? []
        return Array((curated + named.filter { !curated.contains($0) }).prefix(perWord))
    }

    /// Le pluriel régulier des langues latines : « gateaux » → « gateau »,
    /// « fleurs » → « fleur ».
    static func singular(_ word: String) -> String {
        guard word.count > 3, let last = word.last, last == "s" || last == "x" else { return word }
        return String(word.dropLast())
    }
}

/// Les emojis désignés par un mot de leur nom Unicode (« BIRTHDAY CAKE » →
/// birthday, cake). Construit une fois, à la première frappe.
nonisolated enum UnicodeEmojiNames {
    private static let stopWords: Set<String> = [
        "with", "and", "the", "of", "in", "on", "for", "sign", "symbol", "mark", "black", "white",
        "small", "large", "medium", "face", "smiling", "squared", "circled", "heavy", "light", "button",
        "variation", "selector", "type", "modifier", "regional", "indicator", "letter", "combining",
    ]

    static let index: [String: [String]] = {
        let ranges: [ClosedRange<UInt32>] = [0x2600...0x27BF, 0x1F300...0x1F5FF, 0x1F600...0x1F64F,
                                             0x1F680...0x1F6FF, 0x1F900...0x1F9FF, 0x1FA70...0x1FAFF]
        let scalars = ranges.flatMap { $0 }.compactMap { Unicode.Scalar($0) }.filter { $0.properties.isEmojiPresentation }
        return scalars.reduce(into: [String: [String]]()) { acc, scalar in
            let words = (scalar.properties.name ?? "").lowercased().split(separator: " ").map(String.init)
            words.filter { $0.count >= 3 && !stopWords.contains($0) }.forEach { acc[$0, default: []].append(String(scalar)) }
        }
    }()
}

/// Un mot du texte, tel qu'écrit, et les emojis qu'il appelle.
nonisolated struct ComposerTextCue: Equatable, Sendable {
    let word: String
    let emojis: [String]
}

/// **Le texte lu UNE fois** (#22767) : les mots qui appellent des emojis, et
/// la dizaine d'emojis qui en sort. La bande et le sticker suggéré lisent la
/// même lecture ; la barre la garde tant que le texte ne change pas.
nonisolated struct ComposerTextReading: Equatable, Sendable {
    let text: String
    let isBlank: Bool
    let cues: [ComposerTextCue]
    let emojis: [String]

    init(text: String) {
        self.text = text
        isBlank = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        cues = isBlank ? [] : ComposerTextEmojis.cues(for: text)
        emojis = Array(ComposerTextEmojis.unique(cues.flatMap(\.emojis)).prefix(ComposerTextEmojis.limit))
    }
}

/// La dernière lecture, gardée par la barre : une frappe lit le texte une
/// fois, quelle que soit le nombre de vues qui la consultent dans la passe.
final class ComposerTextReadingMemo {
    private(set) var computations = 0
    private var last: ComposerTextReading?

    func reading(for text: String) -> ComposerTextReading {
        if let last, last.text == text { return last }
        computations += 1
        let fresh = ComposerTextReading(text: text)
        last = fresh
        return fresh
    }

    nonisolated deinit {}
}
