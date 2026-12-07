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

/// LA PASTILLE D'UN GROUPE DE PERSONNES (#22664) : le nombre, sur le verre du kit, en cible de 44 pt ; la toucher
/// rapproche la carte.
struct LocationMapGroupPin: View {
    let count: Int
    let onTap: () -> Void

    static let side: CGFloat = 44

    var body: some View {
        Button(action: onTap) {
            Text(verbatim: "\(count)")
                .meeshyScaledFont(MeeshyFont.subheadSize, weight: .bold)
                .monospacedDigit()
                .foregroundStyle(.white)
                .frame(minWidth: Self.side, minHeight: Self.side)
                .background(Circle().fill(MeeshyColors.brandPrimary))
                .overlay(Circle().strokeBorder(Color.white, lineWidth: 2))
                .shadow(color: Color.black.opacity(0.35), radius: 8, x: 0, y: 4)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(LocationMapCopy.groupLabel(count))
        .accessibilityHint(LocationMapCopy.groupHint)
        .accessibilityIdentifier("locationMap.group")
    }
}
