import SwiftUI

// MARK: - Le nom d'un onglet de la palette

extension StickerPaletteTab {

    /// Le nom de l'onglet, tel que la palette l'écrit en tête de sa section.
    var title: String {
        switch self {
        case .emoji:
            return String(localized: "sticker.tab.emoji", defaultValue: "Emoji", bundle: .module)
        case .text:
            return String(localized: "sticker.tab.text", defaultValue: "Texte", bundle: .module)
        case .love:
            return String(localized: "sticker.tab.love", defaultValue: "Amour", bundle: .module)
        case .time:
            return String(localized: "sticker.tab.time", defaultValue: "Heure", bundle: .module)
        case .weather:
            return String(localized: "sticker.tab.weather", defaultValue: "Météo", bundle: .module)
        case .joy:
            return String(localized: "sticker.tab.joy", defaultValue: "Joie", bundle: .module)
        case .surprise:
            return String(localized: "sticker.tab.surprise", defaultValue: "Stupeur", bundle: .module)
        case .mood:
            return String(localized: "sticker.tab.mood", defaultValue: "Humeur", bundle: .module)
        case .greeting:
            return String(localized: "sticker.tab.greeting", defaultValue: "Salut", bundle: .module)
        case .reaction:
            return String(localized: "sticker.tab.reaction", defaultValue: "Réactions", bundle: .module)
        case .party:
            return String(localized: "sticker.tab.party", defaultValue: "Fête", bundle: .module)
        case .availability:
            return String(localized: "sticker.tab.availability", defaultValue: "Dispo", bundle: .module)
        case .nature:
            return String(localized: "sticker.tab.nature", defaultValue: "Nature", bundle: .module)
        case .cheer:
            return String(localized: "sticker.tab.cheer", defaultValue: "Bravo", bundle: .module)
        case .answer:
            return String(localized: "sticker.tab.answer", defaultValue: "Réponses", bundle: .module)
        case .food:
            return String(localized: "sticker.tab.food", defaultValue: "Gourmand", bundle: .module)
        case .sport:
            return String(localized: "sticker.tab.sport", defaultValue: "Sport", bundle: .module)
        case .travel:
            return String(localized: "sticker.tab.travel", defaultValue: "Voyage", bundle: .module)
        case .work:
            return String(localized: "sticker.tab.work", defaultValue: "Travail", bundle: .module)
        case .music:
            return String(localized: "sticker.tab.music", defaultValue: "Musique", bundle: .module)
        case .place:
            return String(localized: "sticker.tab.place", defaultValue: "Lieu", bundle: .module)
        case .link:
            return String(localized: "sticker.tab.link", defaultValue: "Lien", bundle: .module)
        case .mention:
            return String(localized: "sticker.tab.mention", defaultValue: "Mention", bundle: .module)
        case .library:
            return String(localized: "story.sticker.library.title",
                          defaultValue: "Mes stickers", bundle: .module)
        }
    }
}
