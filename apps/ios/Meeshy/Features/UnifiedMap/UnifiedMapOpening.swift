import Foundation
import MeeshySDK

/// UNE OUVERTURE DE LA CARTE UNIFIÉE (#21326) : d'où l'on vient (`entry` : le focus et la personne choisie), où la
/// carte se pose d'abord (`center` pour un lieu de publication, `kind` pour le reste), et le nom à dire d'une personne
/// attendue. `UnifiedMapEntry.place` ne porte aucune coordonnée : c'est l'ouverture qui la tient.
nonisolated struct UnifiedMapOpening: Identifiable, Equatable, Sendable {
    nonisolated enum Kind: String, Sendable {
        case feed, place, people, person, me, sharing
    }

    let kind: Kind
    let entry: UnifiedMapEntry
    let center: UnifiedMapPoint?
    let displayName: String

    var personId: String? { entry.selectedPersonId }

    var id: String {
        [kind.rawValue, personId ?? "", center.map { "\($0.latitude),\($0.longitude)" } ?? ""].joined(separator: "|")
    }

    private init(kind: Kind, entry: UnifiedMapEntry, center: UnifiedMapPoint? = nil, displayName: String = "") {
        self.kind = kind
        self.entry = entry
        self.center = center
        self.displayName = displayName
    }

    /// Le bouton carte du Feed : les publications, autour de moi.
    static let feed = UnifiedMapOpening(kind: .feed, entry: .feed)

    /// La carte de mes proches : les amis au premier plan, tous cadrés.
    static let people = UnifiedMapOpening(kind: .people, entry: .chats)

    /// Le bouton carte de Chats ouvre la carte de mes proches.
    static let chats = people

    /// « Ma position » de ma fiche : les amis au premier plan, la carte centrée sur moi.
    static let me = UnifiedMapOpening(kind: .me, entry: .chats)

    /// « Ma position » de mon profil : la carte centrée sur moi, et la feuille de partage ouverte d'entrée — qui me
    /// voit, à quelle précision, jusqu'à quand (#21559).
    static let sharing = UnifiedMapOpening(kind: .sharing, entry: .chats)

    var opensSharing: Bool { kind == .sharing }

    /// « Voir près d'ici » : les publications, centrées sur le lieu touché. Sans lieu, c'est le Feed.
    @MainActor
    static func place(_ coordinate: RouteCoordinate?) -> UnifiedMapOpening {
        guard let coordinate else { return feed }
        return UnifiedMapOpening(kind: .place, entry: .place,
                                 center: UnifiedMapPoint(latitude: coordinate.latitude, longitude: coordinate.longitude))
    }

    /// La carte d'une personne (fiche, « Voir sur la carte », notification de proximité) : elle est choisie d'entrée.
    static func person(userId: String, displayName: String) -> UnifiedMapOpening {
        UnifiedMapOpening(kind: .person, entry: .person(id: userId), displayName: displayName)
    }
}
