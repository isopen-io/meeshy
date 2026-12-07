import Foundation
import MeeshySDK

/// Le choix sous le titre de la feuille d'une zone : ses publications, ou les personnes d'un de mes cercles.
nonisolated enum UnifiedMapZoneTab: String, CaseIterable, Sendable {
    case publications, friends, close, blood

    /// Le cercle que l'onglet liste ; `nil` pour les publications.
    var circle: RelationLevel? {
        switch self {
        case .publications: return nil
        case .friends: return .friend
        case .close: return .close
        case .blood: return .blood
        }
    }
}

/// Une zone touchée : une cellule de densité et la maille sous laquelle elle a été servie.
nonisolated struct UnifiedMapZone: Equatable, Sendable {
    /// Le rayon demandé pour lister la zone : la demi-diagonale de la cellule là où la maille est la plus large
    /// (l'équateur), en kilomètres par degré de maille. Ailleurs il déborde un peu ; la liste, elle, ne déborde pas.
    static let radiusKmPerDegree = 111.32 * 2.0.squareRoot() / 2 * 1.02

    let cell: UnifiedMapDensityCell
    let cellSize: NearbyDensityCellSize

    var center: UnifiedMapPoint {
        UnifiedMapPoint(latitude: cell.latitude, longitude: cell.longitude)
    }

    /// Le cadre qui couvre la cellule : ce qu'on demande pour lister ses publications.
    var frame: UnifiedMapFrame {
        UnifiedMapFrame(center: center, radiusKm: cellSize.degrees * Self.radiusKmPerDegree)
    }

    /// La zone d'épingles EMPILÉES : un carré de la maille la plus fine autour de leur point, typé par elles-mêmes
    /// (des publications déjà servies une à une : rien que le masque taise). `nil` sans épingle.
    static func around(_ pins: [UnifiedMapPublicationPin]) -> UnifiedMapZone? {
        guard let first = pins.first else { return nil }
        let counts = Dictionary(grouping: pins, by: { $0.kind }).mapValues { $0.count }
        return UnifiedMapZone(
            cell: UnifiedMapDensityCell(latitude: first.point.latitude, longitude: first.point.longitude,
                                        counts: counts, total: pins.count),
            cellSize: .neighborhood
        )
    }
}

/// Ce que la zone dit d'elle sous son titre : « surtout des réels », ou une zone mêlée. Jamais un compte.
nonisolated enum UnifiedMapZoneHeadline: Equatable, Sendable {
    case mostly(PublicationKind)
    case mixed
}

/// Une personne dans la liste d'une zone : qui elle est, à quelle distance de la zone, et de moi.
struct UnifiedMapZonePersonRow: Identifiable, Equatable {
    let id: String
    let name: String
    let avatarURL: String?
    let circle: RelationLevel
    let fromZone: UnifiedMapDistance
    let fromMe: UnifiedMapDistance
}

/// LA FEUILLE D'UNE ZONE (#21324, vues P3 et P3 bis), hors de la vue : son intitulé, ses publications, et les
/// personnes d'un cercle rangées de la plus proche de la zone à la plus éloignée. Les distances se calculent sur
/// l'appareil, depuis des positions déjà servies ; rien n'est demandé de plus à la passerelle.
enum UnifiedMapZoneSheetModel {

    static func headline(_ cell: UnifiedMapDensityCell, enabled: Set<PublicationKind>) -> UnifiedMapZoneHeadline {
        UnifiedMapDensity.dominant(cell, enabled: enabled).map(UnifiedMapZoneHeadline.mostly) ?? .mixed
    }

    /// Les onglets montés (#22641, #21420 : rien ne se dit « aucun ») : les publications d'abord, puis seulement les
    /// cercles qui ont quelqu'un autour de la zone.
    static func tabs(peopleByTab: [UnifiedMapZoneTab: [UnifiedMapZonePersonRow]]) -> [UnifiedMapZoneTab] {
        UnifiedMapZoneTab.allCases.filter { tab in tab == .publications || !(peopleByTab[tab] ?? []).isEmpty }
    }

    /// La maille à laquelle une zone se nomme : celle de sa cellule ; une région est trop large pour être un lieu.
    static func namingPrecision(_ cellSize: NearbyDensityCellSize) -> SharedLocationPrecision? {
        switch cellSize {
        case .neighborhood: return .neighborhood
        case .city: return .city
        case .region: return nil
        }
    }

    /// Les personnes de l'onglet, dans l'ordre de `UnifiedMapZonePeople.order`. Un cercle non servi n'entre dans aucun
    /// onglet ; l'onglet des publications ne liste personne.
    static func rows(tab: UnifiedMapZoneTab, people: [SharedLocationPin], zone: UnifiedMapPoint,
                     me: UnifiedMapPoint?) -> [UnifiedMapZonePersonRow] {
        guard let circle = tab.circle else { return [] }
        let located = people.map { pin in
            UnifiedMapZonePerson(id: pin.id, circle: pin.circle,
                                 point: UnifiedMapPoint(latitude: pin.latitude, longitude: pin.longitude))
        }
        let pinsById = Dictionary(people.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return UnifiedMapZonePeople.order(located, around: zone, circle: circle).compactMap { id in
            pinsById[id].map { pin in
                let point = UnifiedMapPoint(latitude: pin.latitude, longitude: pin.longitude)
                return UnifiedMapZonePersonRow(
                    id: pin.id, name: pin.name, avatarURL: pin.avatarURL, circle: circle,
                    fromZone: UnifiedMapDistance.resolve(from: zone, to: point, precision: pin.precision),
                    fromMe: UnifiedMapDistance.resolve(from: me, to: point, precision: pin.precision)
                )
            }
        }
    }

    /// Les publications servies qui tombent DANS la cellule, pour les types allumés : le rayon demandé déborde d'une
    /// cellule carrée, la liste non. Une publication sans point consenti n'y entre pas.
    static func publications(_ posts: [NearbyPost], in zone: UnifiedMapZone,
                             enabled: Set<PublicationKind>) -> [NearbyPost] {
        posts.filter { post in
            guard let pin = UnifiedMapPublicationPin(post), enabled.contains(pin.kind) else { return false }
            return UnifiedMapDensityLayout.contains(pin.point, cell: zone.cell, cellSize: zone.cellSize)
        }
    }

    /// Les zones qui s'ouvrent, de la plus fournie à la moins fournie sur les types allumés : la liste qu'un lecteur
    /// d'écran parcourt à la place de la carte. Une zone servie sans compte vient en dernier (#21598).
    static func zones(_ cells: [UnifiedMapDensityCell], cellSize: NearbyDensityCellSize,
                      enabled: Set<PublicationKind>) -> [UnifiedMapZone] {
        cells
            .filter { UnifiedMapDensity.paint($0, enabled: enabled, peak: 0) != nil }
            .map { cell in (cell: cell, lit: UnifiedMapDensity.peak([cell], enabled: enabled)) }
            .sorted { $0.lit > $1.lit }
            .map { UnifiedMapZone(cell: $0.cell, cellSize: cellSize) }
    }
}
