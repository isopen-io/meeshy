import CoreGraphics
import Foundation

/// **Les derniers émojis utilisés, du plus récent au plus ancien** (#10842).
///
/// « Utilisé » : envoyé depuis la rangée rapide ou sa feuille, contenu dans un
/// message composé et envoyé, choisi dans la feuille des stickers. Le compteur
/// de FRÉQUENCE (`EmojiUsageTracker`) reste celui des menus de réaction : cet
/// historique vit à côté de lui, il ne change pas sa sémantique.
nonisolated enum RecentEmojiHistory {
    static let capacity = 20

    /// `emojis` dans l'ordre où ils ont été employés : le dernier est le plus
    /// récent. Un émoji réemployé remonte en tête, sans doublon.
    static func recording(_ emojis: [String], into history: [String]) -> [String] {
        let fresh = emojis.reversed().reduce(into: [String]()) { acc, emoji in
            if !acc.contains(emoji) { acc.append(emoji) }
        }
        return Array((fresh + history.filter { !fresh.contains($0) }).prefix(capacity))
    }

    /// Les émojis d'un texte, dans l'ordre d'écriture — séquences composées
    /// (drapeaux, tons de peau, familles) entières.
    static func emojis(in text: String) -> [String] {
        text.filter(\.isEmojiGlyph).map(String.init)
    }

    /// Ce que la rangée sert : l'historique, complété par les défauts.
    static func row(history: [String], defaults: [String]) -> [String] {
        Array((history + defaults.filter { !history.contains($0) }).prefix(capacity))
    }
}

/// L'historique récent, persisté hors de toute vue.
nonisolated enum RecentEmojiStore {
    private static let key = "com.meeshy.recentEmojis"

    static func load(from store: UserDefaults = .standard) -> [String] {
        store.stringArray(forKey: key) ?? []
    }

    static func record(_ emojis: [String], in store: UserDefaults = .standard) {
        guard !emojis.isEmpty else { return }
        store.set(RecentEmojiHistory.recording(emojis, into: load(from: store)), forKey: key)
    }
}

private extension Character {
    /// Un émoji « vu comme tel » : présentation émoji par défaut, ou séquence
    /// composée — jamais un chiffre ni un « # », qui portent la propriété
    /// `isEmoji` sans en avoir l'aspect.
    nonisolated var isEmojiGlyph: Bool {
        guard let first = unicodeScalars.first else { return false }
        return first.properties.isEmojiPresentation
            || (first.properties.isEmoji && unicodeScalars.count > 1 && first.value > 0x238C)
    }
}

/// **Le retour après envoi, adouci** (#7985, directive porteur :
/// « l'effet de retour après l'envoi du message doit être moins accentué »).
///
/// Le bouton d'envoi part et revient dans le même emplacement. Le tourbillon d’origine (#3927) le faisait tourner de 250° en
/// partant d'un vingtième de leur taille, sur un ressort qui rebondissait : un
/// effet plus fort que l'acte qu'il accompagne, rejoué à CHAQUE envoi. Il en
/// reste un léger pivot, un léger grossissement et un ressort presque amorti.
nonisolated enum ComposerSlotMotion {
    static let rotationDegrees: Double = 40
    static let startScale: CGFloat = 0.6
    static let response: Double = 0.3
    static let damping: Double = 0.86
}
