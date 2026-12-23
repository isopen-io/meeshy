import Foundation
import MeeshySDK

/// LE LIEU FIXE chiffré (#12526) : une position est un contenu au même titre qu'un texte. En conversation `e2ee`,
/// elle voyage DANS le contenu libsignal, sous `location` ; la passerelle n'en voit rien.
///
/// Lecture TOLÉRANTE, comme le sticker : un lieu hors contrat tombe et le message se lit par son texte de repli.
/// Copié champ par champ : une clé étrangère (une URL, une fenêtre en direct) reste dehors. Contrat :
/// `packages/shared/types/e2ee-sealed-place.ts`, vecteurs `location.vectors.json`.
public struct E2EESealedPlace: Codable, Hashable, Sendable {
    /// La borne des textes d'un lieu, en unités UTF-16 comme la passerelle.
    public static let textMaxLength = 200

    public let latitude: Double
    public let longitude: Double
    public let name: String?
    public let address: String?
    public let category: String?

    /// Le lieu à sceller ; `nil` pour des coordonnées qu'un lecteur ferait tomber, et pour une position EN DIRECT, qui
    /// a sa propre carte (`E2EELiveLocationCard`). Un texte trop long se coupe, comme la passerelle le fait en clair.
    public init?(_ place: SharedPlace) {
        guard place.live == nil else { return nil }
        self.latitude = place.latitude
        self.longitude = place.longitude
        self.name = Self.bounded(place.name)
        self.address = Self.bounded(place.address)
        self.category = Self.bounded(place.category)
        guard fits else { return nil }
    }

    public var place: SharedPlace {
        SharedPlace(latitude: latitude, longitude: longitude, name: name, address: address, category: category)
    }

    var fits: Bool {
        (-90...90).contains(latitude) && (-180...180).contains(longitude)
            && [name, address, category].allSatisfy { ($0?.utf16.count ?? 0) <= Self.textMaxLength }
    }

    /// Ce qu'un lecteur antérieur affiche à la place de la carte : le nom, l'adresse et les coordonnées. Jamais une
    /// adresse web, qu'un aperçu de lien irait chercher.
    public var fallbackText: String {
        let coordinates = String(format: "%.5f, %.5f", locale: Locale(identifier: "en_US_POSIX"), latitude, longitude)
        let words = [name, address].compactMap { $0 }.joined(separator: ", ")
        return words.isEmpty ? "📍 \(coordinates)" : "📍 \(words) (\(coordinates))"
    }

    private static func bounded(_ text: String?) -> String? {
        guard let trimmed = text?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
        var kept = trimmed
        while kept.utf16.count > textMaxLength { kept.removeLast() }
        return kept
    }
}
