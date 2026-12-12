import Foundation
import MeeshySDK

// MARK: - Les mots des stickers vivants (#23432)

extension StickerVivant {

    /// Le nom du sticker, pour VoiceOver et le menu de la case.
    public var title: String {
        switch self {
        case .horloge: String(localized: "sticker.vivant.name.horloge", defaultValue: "Horloge", bundle: .module)
        }
    }

    /// Le mot que le sticker écrit tant que l'auteur n'en a pas tapé.
    var sampleText: String {
        switch self {
        case .horloge: String(localized: "sticker.vivant.text.horloge", defaultValue: "C'est l'heure", bundle: .module)
        }
    }

    /// **Ce que la case montre, et donc ce qui part** : pour chaque donnée
    /// saisie, la saisie et ce que l'appareil sait d'abord, une valeur
    /// d'exemple pour ce qui manque. La donnée vivante n'y est pas : elle ne se
    /// saisit pas, l'événement la donne.
    public func shown(over values: [StickerInstantData: String]) -> [StickerInstantData: String] {
        Dictionary(uniqueKeysWithValues: written.compactMap { datum in
            let typed = values[datum]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let value = typed.isEmpty ? sample(datum) : typed
            return value.map { (datum, $0) }
        })
    }

    private func sample(_ datum: StickerInstantData) -> String? {
        switch datum {
        case .texte: sampleText
        case .lieu: String(localized: "sticker.vivant.sample.lieu", defaultValue: "Ici", bundle: .module)
        default: nil
        }
    }
}
