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
    /// Un mot très générique (« heart », « face ») sortirait des dizaines
    /// d'emojis : chaque mot n'en apporte que quelques-uns.
    static let perWord = 3
    /// La rangée de tous les jours qui complète les récents au repli : la bande
    /// reste une rangée défilable d'une dizaine (écran 2 de la planche).
    static let everyday = ["👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "🎉", "😍", "👀", "✨", "💯"]

    static func suggestions(for text: String, recents: [String], defaults: [String]) -> [String] {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return [] }
        let usual = unique(recents + defaults).prefix(limit)
        return unique(contextual(for: text) + usual)
    }

    /// Les emojis que le texte appelle, le dernier mot d'abord, au plus une dizaine.
    static func contextual(for text: String) -> [String] {
        Array(unique(words(in: text).reversed().flatMap { matches(for: $0) }).prefix(limit))
    }

    private static func unique(_ emojis: [String]) -> [String] {
        emojis.reduce(into: [String]()) { acc, emoji in
            if !acc.contains(emoji) { acc.append(emoji) }
        }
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
