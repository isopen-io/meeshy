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
    /// Le point vient de la VILLE d'origine (`geoSource == ORIGIN`, spec « ville des publications » § 1) : il se dessine
    /// comme une ZONE diffuse avec le nom de la ville, jamais comme une épingle précise.
    let isOrigin: Bool
    /// Le libellé de la zone d'origine ; `nil` pour un lieu, ou une ville que l'appareil de l'auteur n'a pas nommée.
    let cityLabel: String?

    init(id: String, kind: PublicationKind, point: UnifiedMapPoint, haloRadiusMeters: Double? = nil,
         isOrigin: Bool = false, cityLabel: String? = nil) {
        self.id = id
        self.kind = kind
        self.point = point
        self.haloRadiusMeters = haloRadiusMeters
        self.isOrigin = isOrigin
        self.cityLabel = isOrigin ? cityLabel : nil
    }

    /// `nil` sans point consenti servi (jamais de repli sur le badge de lieu, qui n'est pas ce que l'auteur a rendu
    /// trouvable), et pour un type que la carte ne teinte pas (statut, type inconnu).
    init?(_ served: NearbyPost) {
        guard let consented = served.geoPoint,
              let kind = Self.kind(of: served) else { return nil }
        let isOrigin = served.geoSource == .origin
        self.init(id: served.id, kind: kind,
                  point: UnifiedMapPoint(latitude: consented.latitude, longitude: consented.longitude),
                  haloRadiusMeters: (isOrigin ? DiscoverabilityPrecision.city : served.geoPrecision)?.haloRadiusMeters,
                  isOrigin: isOrigin, cityLabel: served.originCity)
    }

    static func kind(of served: NearbyPost) -> PublicationKind? {
        served.post.type
            .flatMap(PostType.init(rawValue:))
            .flatMap(PublicationKind.init(postType:))
    }
}

/// QUAND LES ÉPINGLES SE MONTRENT. La passerelle sert au plus une page des publications les plus proches du centre :
/// sur une vue large, des épingles une à une n'en montreraient qu'une poignée là où la densité en compte des centaines.
/// Au-delà d'un rayon, le mode épingles pose donc une épingle par zone, qui porte son nombre (#21599) ; en deçà, les
/// épingles une à une. La densité, mode par défaut, laisse paraître ses épingles au-dessus d'elle sur une vue serrée.
/// La liste lit les publications du cadre à toute échelle (#21600).
nonisolated enum UnifiedMapPublicationPins {
    /// Le rayon au-delà duquel les épingles une à une cèdent aux épingles de zone : la maille « quartier ».
    static let maxRadiusKm: Double = 5

    static func showsPins(mode: UnifiedMapPublicationMode, radiusKm: Double) -> Bool {
        mode != .list && radiusKm <= maxRadiusKm
    }

    /// Une épingle par zone, avec son nombre : le mode épingles sur une vue large.
    static func showsZonePins(mode: UnifiedMapPublicationMode, radiusKm: Double) -> Bool {
        mode == .pins && radiusKm > maxRadiusKm
    }

    /// Le mode épingles ne peint jamais de nappe : il montre ses épingles, une à une ou par zone.
    static func showsDensity(mode: UnifiedMapPublicationMode, radiusKm: Double) -> Bool {
        mode != .pins
    }

    /// Les publications du cadre se demandent en mode liste à toute échelle, et ailleurs sur une vue assez serrée pour
    /// les épingles une à une.
    static func loadsPublications(mode: UnifiedMapPublicationMode, radiusKm: Double) -> Bool {
        mode == .list || radiusKm <= maxRadiusKm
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

/// UNE ÉPINGLE DE ZONE (#21599) : une cellule de densité posée en épingle, avec le nombre de ses publications sur les
/// types allumés. `count` est `nil` pour une cellule que la passerelle sert sans compte (STATUS seuls, ou un serveur
/// d'avant le seuil à 1) : l'épingle dit « quelque chose ici » sans chiffre inventé.
nonisolated struct UnifiedMapZonePin: Identifiable, Equatable, Sendable {
    let cell: UnifiedMapDensityCell
    let count: Int?

    var id: String { "\(cell.latitude)|\(cell.longitude)" }
    var point: UnifiedMapPoint { UnifiedMapPoint(latitude: cell.latitude, longitude: cell.longitude) }

    /// Les épingles des cellules que les types allumés peignent, de la plus fournie à la moins fournie.
    static func shown(_ cells: [UnifiedMapDensityCell], enabled: Set<PublicationKind>) -> [UnifiedMapZonePin] {
        cells
            .filter { UnifiedMapDensity.paint($0, enabled: enabled, peak: 0) != nil }
            .map { cell in
                UnifiedMapZonePin(cell: cell, count: cell.counts.map { counts in
                    counts.filter { enabled.contains($0.key) }.values.reduce(0, +)
                })
            }
            .sorted { ($0.count ?? 0) > ($1.count ?? 0) }
    }
}
