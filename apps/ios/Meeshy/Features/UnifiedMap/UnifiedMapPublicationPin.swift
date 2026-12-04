import Foundation
import MeeshySDK

/// UNE ÉPINGLE DE PUBLICATION (#21324, vue P4) : son type et le point que son AUTEUR a consenti à rendre trouvable.
/// Elle ne porte ni auteur ni texte : l'auteur n'apparaît qu'en ouvrant la publication.
nonisolated struct UnifiedMapPublicationPin: Identifiable, Equatable, Sendable {
    let id: String
    let kind: PublicationKind
    let point: UnifiedMapPoint
    /// Le rayon du grain que l'auteur a choisi ; `nil` pour un point exact ou un grain non servi. Un point arrondi se
    /// cerne : sans son cercle, il se lirait comme une adresse.
    let haloRadiusMeters: Double?

    init(id: String, kind: PublicationKind, point: UnifiedMapPoint, haloRadiusMeters: Double? = nil) {
        self.id = id
        self.kind = kind
        self.point = point
        self.haloRadiusMeters = haloRadiusMeters
    }

    /// `nil` sans point consenti servi (jamais de repli sur le badge de lieu, qui n'est pas ce que l'auteur a rendu
    /// trouvable), et pour un type que la carte ne teinte pas (statut, type inconnu).
    init?(_ served: NearbyPost) {
        guard let consented = served.geoPoint,
              let kind = Self.kind(of: served) else { return nil }
        self.init(id: served.id, kind: kind,
                  point: UnifiedMapPoint(latitude: consented.latitude, longitude: consented.longitude),
                  haloRadiusMeters: served.geoPrecision?.haloRadiusMeters)
    }

    static func kind(of served: NearbyPost) -> PublicationKind? {
        served.post.type
            .flatMap(PostType.init(rawValue:))
            .flatMap(PublicationKind.init(postType:))
    }
}

/// QUAND LES ÉPINGLES SE MONTRENT. La passerelle sert au plus une page des publications les plus proches du centre :
/// sur une vue large, des épingles n'en montreraient qu'une poignée là où la densité en annonce des centaines. Au-delà
/// d'un rayon, la carte garde donc la densité seule. En deçà, la densité (le mode par défaut) laisse paraître ses
/// épingles au-dessus d'elle, et la liste lit ces mêmes publications : zoomer montre toujours ce que la carte compte
/// (#21558).
nonisolated enum UnifiedMapPublicationPins {
    /// Le rayon au-delà duquel les épingles cèdent à la densité : la maille « quartier » de la passerelle.
    static let maxRadiusKm: Double = 5

    static func showsPins(mode: UnifiedMapPublicationMode, radiusKm: Double) -> Bool {
        mode != .list && loadsPublications(mode: mode, radiusKm: radiusKm)
    }

    static func showsDensity(mode: UnifiedMapPublicationMode, radiusKm: Double) -> Bool {
        mode != .pins || radiusKm > maxRadiusKm
    }

    /// Les publications du cadre se demandent dès que la vue est assez serrée, quel que soit le mode : les épingles
    /// et la liste en vivent toutes deux.
    static func loadsPublications(mode: UnifiedMapPublicationMode, radiusKm: Double) -> Bool {
        radiusKm <= maxRadiusKm
    }

    /// Des épingles posées sur le MÊME point : la passerelle arrondit chaque publication au grain de son auteur, donc
    /// des voisines partagent souvent une coordonnée, et zoomer ne les sépare jamais.
    static func areStacked(_ points: [UnifiedMapPoint]) -> Bool {
        guard let first = points.first else { return false }
        return points.allSatisfy { point in
            abs(point.latitude - first.latitude) < stackTolerance && abs(point.longitude - first.longitude) < stackTolerance
        }
    }

    /// En degrés : bien sous le grain le plus fin que la passerelle sert.
    static let stackTolerance = 0.000_001

    /// Les épingles des publications servies, pour les types allumés.
    static func shown(_ posts: [NearbyPost], enabled: Set<PublicationKind>) -> [UnifiedMapPublicationPin] {
        posts
            .compactMap { UnifiedMapPublicationPin($0) }
            .filter { enabled.contains($0.kind) }
    }
}
