import Foundation
import MeeshySDK

/// UNE ÉPINGLE DE PUBLICATION (#21324, vue P4) : son type et le point que son AUTEUR a consenti à rendre trouvable.
/// Elle ne porte ni auteur ni texte : l'auteur n'apparaît qu'en ouvrant la publication.
nonisolated struct UnifiedMapPublicationPin: Identifiable, Equatable, Sendable {
    let id: String
    let kind: PublicationKind
    let point: UnifiedMapPoint

    init(id: String, kind: PublicationKind, point: UnifiedMapPoint) {
        self.id = id
        self.kind = kind
        self.point = point
    }

    /// `nil` sans point consenti servi (jamais de repli sur le badge de lieu, qui n'est pas ce que l'auteur a rendu
    /// trouvable), et pour un type que la carte ne teinte pas (statut, type inconnu).
    init?(_ served: NearbyPost) {
        guard let consented = served.geoPoint,
              let kind = Self.kind(of: served) else { return nil }
        self.init(id: served.id, kind: kind,
                  point: UnifiedMapPoint(latitude: consented.latitude, longitude: consented.longitude))
    }

    static func kind(of served: NearbyPost) -> PublicationKind? {
        served.post.type
            .flatMap(PostType.init(rawValue:))
            .flatMap(PublicationKind.init(postType:))
    }
}

/// QUAND LES ÉPINGLES SE MONTRENT. La passerelle sert au plus une page des publications les plus proches du centre :
/// sur une vue large, des épingles n'en montreraient qu'une poignée là où la densité en annonce des centaines. Au-delà
/// d'un rayon, la carte garde donc la densité.
nonisolated enum UnifiedMapPublicationPins {
    /// Le rayon au-delà duquel les épingles cèdent à la densité : la maille « quartier » de la passerelle.
    static let maxRadiusKm: Double = 5

    static func showsPins(mode: UnifiedMapPublicationMode, radiusKm: Double) -> Bool {
        mode == .pins && radiusKm <= maxRadiusKm
    }

    static func showsDensity(mode: UnifiedMapPublicationMode, radiusKm: Double) -> Bool {
        !showsPins(mode: mode, radiusKm: radiusKm)
    }

    /// Les épingles des publications servies, pour les types allumés.
    static func shown(_ posts: [NearbyPost], enabled: Set<PublicationKind>) -> [UnifiedMapPublicationPin] {
        posts
            .compactMap { UnifiedMapPublicationPin($0) }
            .filter { enabled.contains($0.kind) }
    }
}
