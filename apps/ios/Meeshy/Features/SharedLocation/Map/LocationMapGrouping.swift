import SwiftUI
import MeeshySDK
import MeeshyUI

/// AU-DELÀ DE 30 ÉPINGLES DE PERSONNES À L'ÉCRAN (#22664, planche de la carte unifiée § technique) : les voisines se
/// regroupent en pastille comptée, par case d'écran. La personne choisie et celle qui voyage ne se regroupent jamais ;
/// sous le seuil, rien ne change et l'éventail (`LocationMapFan`) écarte celles qui partagent un point.
nonisolated enum LocationMapGrouping {
    static let threshold = 30
    static let cellSide: Double = 72
    /// Sous cet écart, aucun rapprochement ne sépare le groupe : le toucher ouvre sa première personne.
    static let splittableSpreadMeters: Double = 100

    struct Group: Equatable {
        let ids: [String]
        let center: CGPoint
    }

    struct Result: Equatable {
        let singles: [String]
        let groups: [Group]
    }

    enum Tap: Equatable {
        case zoom([String])
        case select(String)
    }

    private struct Cell: Hashable {
        let column: Int
        let row: Int
    }

    static func groups(_ points: [(String, CGPoint)], keepApart: Set<String>) -> Result {
        guard points.count > threshold else { return Result(singles: points.map(\.0), groups: []) }
        let free = points.filter { !keepApart.contains($0.0) }.sorted { $0.0 < $1.0 }
        let byCell = Dictionary(grouping: free) { entry in
            Cell(column: Int((Double(entry.1.x) / cellSide).rounded(.down)),
                 row: Int((Double(entry.1.y) / cellSide).rounded(.down)))
        }
        let crowded = byCell.values.filter { $0.count > 1 }
        let groups = crowded.map { members in
            let count = Double(members.count)
            return Group(ids: members.map(\.0),
                         center: CGPoint(x: members.reduce(0.0) { $0 + Double($1.1.x) } / count,
                                         y: members.reduce(0.0) { $0 + Double($1.1.y) } / count))
        }.sorted { $0.ids[0] < $1.ids[0] }
        let grouped = Set(groups.flatMap(\.ids))
        return Result(singles: points.map(\.0).filter { !grouped.contains($0) }, groups: groups)
    }

    /// Toucher un groupe : la carte s'en rapproche, ou, s'il tient en un point, sa première personne s'ouvre.
    static func tap(_ members: [(String, UnifiedMapPoint)]) -> Tap {
        let ids = members.map(\.0).sorted()
        let spread = members.flatMap { a in members.map { b in
            LocationMapRules.distanceMeters(fromLatitude: a.1.latitude, fromLongitude: a.1.longitude,
                                            toLatitude: b.1.latitude, toLongitude: b.1.longitude)
        } }.max() ?? 0
        guard spread >= splittableSpreadMeters, ids.count > 1 else { return ids.first.map(Tap.select) ?? .zoom(ids) }
        return .zoom(ids)
    }
}

/// LA GRAPPE D'UN GROUPE DE PERSONNES (#22664, #25808) : la grappe du kit (K36) — trois visages recouverts et le compte
/// au coin, en cible de 44 pt ; la toucher rapproche la carte.
struct LocationMapGroupPin: View {
    let members: [SharedLocationPin]
    let onTap: () -> Void

    var body: some View {
        MeeshyPinCluster(label: LocationMapCopy.groupLabel(members.count), count: members.count, onPress: onTap) { index in
            if members.indices.contains(index) {
                LocationMapPinAvatar(pin: members[index], size: MeeshyMapPinRecipe.clusterCellDiameter, showsLife: false)
            }
        }
        .accessibilityHint(LocationMapCopy.groupHint)
        .accessibilityIdentifier("locationMap.group")
    }

    /// Les membres d'un groupe, dans l'ordre du groupe : ceux que la carte montre.
    static func members(of ids: [String], in shown: [SharedLocationPin]) -> [SharedLocationPin] {
        let byId = Dictionary(shown.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return ids.compactMap { byId[$0] }
    }
}
