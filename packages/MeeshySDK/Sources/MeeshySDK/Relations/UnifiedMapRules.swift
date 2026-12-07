import Foundation

// LES RÈGLES DE LA CARTE UNIFIÉE (#21323, planche `docs/product/carte-unifiee-vue-finale.html`). Une seule carte porte
// deux couches : la densité des publications par type, et les personnes qui me partagent leur position. Des fonctions
// pures : elles ne lisent aucun service, ne rendent aucune position plus fine et n'ouvrent rien que la loi d'accès
// (`RelationFeature.minimumLevel`) n'ouvre déjà. L'écran (app) les projette.

/// La couche qui a le focus. L'autre reste visible, atténuée.
public enum UnifiedMapFocus: String, CaseIterable, Sendable {
    case friends, publications

    /// L'opacité de la couche de densité : pleine quand elle a le focus, atténuée sinon, jamais nulle.
    public var densityOpacity: Double {
        self == .publications ? 1 : 0.3
    }

    /// L'opacité des épingles d'amis : pleines quand ils ont le focus, atténuées côté publications, jamais nulles
    /// (#22640). Ma propre position n'est jamais atténuée.
    public var peopleOpacity: Double {
        self == .friends ? 1 : 0.55
    }

    /// Le rail d'avatars est déplié côté amis, replié en poignée côté publications.
    public var expandsRail: Bool {
        self == .friends
    }

    /// Le focus après un toucher : aucun interrupteur, c'est ce qu'on touche qui choisit. Les deux couches restent visibles.
    public func after(_ touch: UnifiedMapTouch) -> UnifiedMapFocus {
        switch touch {
        case .denseZone, .publication: return .publications
        case .person, .rail: return .friends
        case .emptyMap: return self
        }
    }
}

/// Ce qu'on touche sur la carte.
public enum UnifiedMapTouch: Sendable {
    case denseZone, publication, person, rail, emptyMap
}

/// L'affichage des publications, que le premier bouton flottant fait tourner.
public enum UnifiedMapPublicationMode: String, CaseIterable, Sendable {
    case density, pins, list

    public var next: UnifiedMapPublicationMode {
        switch self {
        case .density: return .pins
        case .pins: return .list
        case .list: return .density
        }
    }
}

/// Le fond de carte, que le second bouton flottant fait tourner et que l'app retient d'une ouverture à l'autre.
public enum UnifiedMapStyle: String, CaseIterable, Sendable {
    case standard, satellite, relief

    /// Une valeur retenue qu'on ne reconnaît pas revient au plan.
    public init(stored: String?) {
        self = stored.flatMap(UnifiedMapStyle.init(rawValue:)) ?? .standard
    }

    public var next: UnifiedMapStyle {
        switch self {
        case .standard: return .satellite
        case .satellite: return .relief
        case .relief: return .standard
        }
    }
}

/// D'où l'on ouvre la carte : le bouton de Chats, celui de Feed, une personne (fiche, notification), un lieu de publication.
public enum UnifiedMapEntry: Equatable, Sendable {
    case chats
    case feed
    case person(id: String)
    case place

    public var focus: UnifiedMapFocus {
        switch self {
        case .chats, .person: return .friends
        case .feed, .place: return .publications
        }
    }

    public var selectedPersonId: String? {
        guard case let .person(id) = self else { return nil }
        return id
    }
}

/// Le rail : l'ordre des personnes, et qui vient au balayage de la fiche.
public enum UnifiedMapRail {
    public enum Direction: Sendable {
        case next, previous
    }

    /// Du plus près au plus loin quand au moins une distance est connue ; sinon par cercle (Sang, Proche, Ami, non
    /// servi), puis par nom, l'identifiant départageant.
    public static func order(_ people: [NearbyPlacement], names: [String: String]) -> [String] {
        let knowsADistance = people.contains { $0.distanceMeters != nil }
        guard !knowsADistance else {
            return NearbyRules.arranged(people, filter: .all, sort: .nearest).map(\.id)
        }
        return people
            .sorted { lhs, rhs in precedesWithoutDistance(lhs, rhs, names: names) }
            .map(\.id)
    }

    /// La personne suivante ou précédente dans l'ordre du rail. `nil` en bout de rail (la fiche résiste, sans boucle) ;
    /// une personne sortie du rail rend la main à la première.
    public static func neighbor(of selected: String?, in rail: [String], direction: Direction) -> String? {
        guard let selected, let index = rail.firstIndex(of: selected) else { return rail.first }
        let target = direction == .next ? index + 1 : index - 1
        return rail.indices.contains(target) ? rail[target] : nil
    }

    private static func precedesWithoutDistance(_ lhs: NearbyPlacement, _ rhs: NearbyPlacement,
                                                names: [String: String]) -> Bool {
        let left = circleRank(lhs.circle), right = circleRank(rhs.circle)
        guard left == right else { return left < right }
        let leftName = names[lhs.id] ?? lhs.id, rightName = names[rhs.id] ?? rhs.id
        let byName = leftName.compare(rightName, options: [.caseInsensitive, .diacriticInsensitive])
        return byName == .orderedSame ? lhs.id < rhs.id : byName == .orderedAscending
    }

    private static func circleRank(_ circle: RelationLevel?) -> Int {
        switch circle {
        case .blood: return 0
        case .close: return 1
        case .friend: return 2
        default: return 3
        }
    }
}

/// Un point de la carte.
public struct UnifiedMapPoint: Equatable, Sendable {
    public let latitude: Double
    public let longitude: Double

    public init(latitude: Double, longitude: Double) {
        self.latitude = latitude
        self.longitude = longitude
    }
}

/// Une personne localisée, telle que la liste d'une zone la range.
public struct UnifiedMapZonePerson: Equatable, Sendable {
    public let id: String
    public let circle: RelationLevel?
    public let point: UnifiedMapPoint

    public init(id: String, circle: RelationLevel?, point: UnifiedMapPoint) {
        self.id = id
        self.circle = circle
        self.point = point
    }
}

/// La liste d'une zone, côté personnes : « Mes amis », « Mes proches », « Mon sang ».
public enum UnifiedMapZonePeople {
    /// Les personnes du cercle demandé, de la plus proche de la zone à la plus éloignée. Un cercle non servi n'entre
    /// dans aucune liste : on ne range personne dans un cercle qu'on ne connaît pas.
    public static func order(_ people: [UnifiedMapZonePerson], around zone: UnifiedMapPoint,
                             circle: RelationLevel) -> [String] {
        let placements = people
            .filter { $0.circle == circle }
            .map { person in
                NearbyPlacement(id: person.id, circle: person.circle,
                                distanceMeters: LocationMapRules.distanceMeters(
                                    fromLatitude: zone.latitude, fromLongitude: zone.longitude,
                                    toLatitude: person.point.latitude, toLongitude: person.point.longitude))
            }
        return NearbyRules.arranged(placements, filter: .all, sort: .nearest).map(\.id)
    }
}

/// La distance qui se dit sur la fiche d'une personne. Calculée sur l'appareil ; un partage flou ne rend jamais un
/// chiffre qui affinerait la position que la personne a choisi d'arrondir.
public enum UnifiedMapDistance: Equatable, Sendable {
    case exact(meters: Double, walkingMinutes: Int?)
    case approximate(meters: Double)
    case unknown

    public static func resolve(from me: UnifiedMapPoint?, to person: UnifiedMapPoint,
                               precision: SharedLocationPrecision) -> UnifiedMapDistance {
        guard let me else { return .unknown }
        let meters = LocationMapRules.distanceMeters(fromLatitude: me.latitude, fromLongitude: me.longitude,
                                                     toLatitude: person.latitude, toLongitude: person.longitude)
        guard meters.isFinite else { return .unknown }
        guard let step = approximationStepMeters(for: precision) else {
            return .exact(meters: meters, walkingMinutes: LocationMapRules.walkingMinutes(meters: meters))
        }
        return .approximate(meters: max(step, (meters / step).rounded() * step))
    }

    /// Le pas d'arrondi d'une distance vers une position floutée : la maille servie (quartier ≈ 1 km, ville ≈ 10 km).
    private static func approximationStepMeters(for precision: SharedLocationPrecision) -> Double? {
        switch precision {
        case .exact: return nil
        case .neighborhood: return 1_000
        case .city: return 10_000
        }
    }
}

/// Une action de la fiche d'une personne sur la carte.
public enum UnifiedMapPersonAction: String, CaseIterable, Sendable {
    case call, write, talkie, bring
}

public enum UnifiedMapPersonActions {
    /// Les actions offertes, dans l'ordre de la fiche. Ce que le cercle n'ouvre pas est absent, sans cadenas. Un cercle
    /// non servi n'ouvre que ce qui ne dépend pas de lui. Hors ligne, seul écrire reste : il part en file.
    public static func offered(circle: RelationLevel?, isOffline: Bool,
                               bringIsAvailable: Bool) -> [UnifiedMapPersonAction] {
        UnifiedMapPersonAction.allCases.filter { action in
            switch action {
            case .write: return true
            case .call: return !isOffline
            case .talkie: return !isOffline && opens(.talkie, for: circle)
            case .bring: return !isOffline && bringIsAvailable && opens(.bring, for: circle)
            }
        }
    }

    private static func opens(_ feature: RelationFeature, for circle: RelationLevel?) -> Bool {
        guard let circle else { return false }
        return circle >= feature.minimumLevel
    }
}

/// Les types de publication que la carte teinte : post, réel, story. Un statut n'a pas de couche.
public enum PublicationKind: String, CaseIterable, Sendable {
    case post, reel, story

    public init?(postType: PostType) {
        switch postType {
        case .post: self = .post
        case .reel: self = .reel
        case .story: self = .story
        case .status: return nil
        }
    }

    public var postType: PostType {
        switch self {
        case .post: return .post
        case .reel: return .reel
        case .story: return .story
        }
    }
}

/// Une cellule de densité. `counts` est `nil` sous l'effectif minimal : la passerelle ne sert alors ni type ni compte.
public struct UnifiedMapDensityCell: Equatable, Sendable {
    public let latitude: Double
    public let longitude: Double
    public let counts: [PublicationKind: Int]?
    public let total: Int

    public init(latitude: Double, longitude: Double, counts: [PublicationKind: Int]?, total: Int) {
        self.latitude = latitude
        self.longitude = longitude
        self.counts = counts
        self.total = max(0, total)
    }
}

/// Ce qu'une cellule peint : la part de chaque type allumé et une intensité de 0 à 1, ou un neutre sous le seuil.
public enum UnifiedMapDensityPaint: Equatable, Sendable {
    case typed(shares: [PublicationKind: Double], intensity: Double)
    case neutral
}

public enum UnifiedMapDensity {
    /// `nil` : la cellule ne se peint pas. Une cellule sous le seuil n'a pas de type : elle ne se montre que lorsque
    /// tous les types sont allumés, et se retire dès qu'un filtre est posé (elle ne peut se réclamer d'aucun).
    public static func paint(_ cell: UnifiedMapDensityCell, enabled: Set<PublicationKind>,
                             peak: Int) -> UnifiedMapDensityPaint? {
        guard let counts = cell.counts else {
            return enabled.count == PublicationKind.allCases.count ? .neutral : nil
        }
        let lit = litCounts(counts, enabled: enabled)
        let sum = lit.values.reduce(0, +)
        guard sum > 0 else { return nil }
        let shares = lit.mapValues { Double($0) / Double(sum) }
        let intensity = peak > 0 ? min(1, Double(sum) / Double(peak)) : 1
        return .typed(shares: shares, intensity: intensity)
    }

    /// L'opacité de la teinte d'une cellule : plus la zone compte de publications, plus elle est vive, de 0,2 à 0,95.
    public static func vividness(intensity: Double) -> Double {
        0.2 + 0.75 * min(1, max(0, intensity))
    }

    /// Le compte le plus haut parmi les cellules, sur les types allumés seulement : l'intensité se renormalise au filtre.
    public static func peak(_ cells: [UnifiedMapDensityCell], enabled: Set<PublicationKind>) -> Int {
        cells
            .compactMap(\.counts)
            .map { litCounts($0, enabled: enabled).values.reduce(0, +) }
            .max() ?? 0
    }

    /// Le type qui nomme la zone (« surtout des réels ») ; `nil` à égalité ou sous le seuil : la zone est mêlée.
    public static func dominant(_ cell: UnifiedMapDensityCell, enabled: Set<PublicationKind>) -> PublicationKind? {
        guard let counts = cell.counts else { return nil }
        let ranked = litCounts(counts, enabled: enabled).sorted { $0.value > $1.value }
        guard let first = ranked.first else { return nil }
        let isTied = ranked.dropFirst().first.map { $0.value == first.value } ?? false
        return isTied ? nil : first.key
    }

    private static func litCounts(_ counts: [PublicationKind: Int], enabled: Set<PublicationKind>) -> [PublicationKind: Int] {
        counts.filter { enabled.contains($0.key) && $0.value > 0 }
    }
}
