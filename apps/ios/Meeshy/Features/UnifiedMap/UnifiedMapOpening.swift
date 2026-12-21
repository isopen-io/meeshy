import Foundation
import MeeshySDK

/// UNE OUVERTURE DE LA CARTE UNIFIÉE (#21326) : d'où l'on vient (`entry` : le focus et la personne choisie), où la
/// carte se pose d'abord (`center` pour un lieu de publication, `kind` pour le reste), et le nom à dire d'une personne
/// attendue. `UnifiedMapEntry.place` ne porte aucune coordonnée : c'est l'ouverture qui la tient.
nonisolated struct UnifiedMapOpening: Identifiable, Equatable, Sendable {
    nonisolated enum Kind: String, Sendable {
        case feed, place, sharedPlace, people, person, me, sharing
    }

    let kind: Kind
    let entry: UnifiedMapEntry
    let center: UnifiedMapPoint?
    let displayName: String
    /// Le lieu partagé que cette ouverture montre (#24950) : son épingle et sa fiche se posent sur la carte.
    let sharedPlace: UnifiedMapSharedPlace?

    var personId: String? { entry.selectedPersonId }

    var id: String {
        [kind.rawValue, personId ?? "", center.map { "\($0.latitude),\($0.longitude)" } ?? ""].joined(separator: "|")
    }

    private init(kind: Kind, entry: UnifiedMapEntry, center: UnifiedMapPoint? = nil, displayName: String = "",
                 sharedPlace: UnifiedMapSharedPlace? = nil) {
        self.kind = kind
        self.entry = entry
        self.center = center
        self.displayName = displayName
        self.sharedPlace = sharedPlace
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

    /// Un lieu partagé — par un message, une publication, un réel, un commentaire (#24950) : la même carte que
    /// partout, posée sur ce lieu, avec son épingle et sa fiche.
    static func sharedPlace(_ place: UnifiedMapSharedPlace) -> UnifiedMapOpening {
        UnifiedMapOpening(kind: .sharedPlace, entry: .place,
                          center: UnifiedMapPoint(latitude: place.latitude, longitude: place.longitude),
                          sharedPlace: place)
    }

    /// La carte d'une personne (fiche, « Voir sur la carte », notification de proximité) : elle est choisie d'entrée.
    static func person(userId: String, displayName: String) -> UnifiedMapOpening {
        UnifiedMapOpening(kind: .person, entry: .person(id: userId), displayName: displayName)
    }
}

/// UN LIEU PARTAGÉ, tel que la carte unifiée le montre (#24950) : où, son nom, son adresse, qui l'a partagé, et la
/// couleur du contexte d'où il vient.
nonisolated struct UnifiedMapSharedPlace: Equatable, Sendable {
    let latitude: Double
    let longitude: Double
    var name: String?
    var address: String?
    var senderName: String?
    var accentColor: String
}
