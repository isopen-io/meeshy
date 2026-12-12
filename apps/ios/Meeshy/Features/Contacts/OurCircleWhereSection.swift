import SwiftUI
import MeeshySDK
import MeeshyUI

/// « OÙ SE TROUVE LÉO » dans « Notre lien » (#23520) : la mini-carte de la personne (`PersonWhereMiniMap`) — où elle
/// est, depuis quand, et comment elle se déplace quand ce mode m'est servi. ABSENTE tant qu'aucune position ne m'est
/// servie. Cache d'abord : les magasins peignent avant le réseau, et l'âge de la position se relit sans lui. Un toucher
/// ouvre la carte de la personne, par la même porte que « Carte » de sa fiche.
struct OurCircleWhereSection: View {
    @ObservedObject var feed: PersonWhereFeed
    let userId: String
    let displayName: String
    var avatarURL: String?

    @StateObject private var places = LocationPlaceNamer()
    @State private var opensMap = false

    var body: some View {
        if let first = feed.content(now: Date()) {
            VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
                MeeshySectionHeader(title: OurCircleWhereCopy.title(name: displayName), size: .sheet)
                    .accessibilityIdentifier("circles.ours.where")
                TimelineView(.periodic(from: .now, by: 15)) { context in
                    let shown = feed.content(now: context.date) ?? first
                    PersonWhereMiniMap(content: shown, displayName: displayName, avatarURL: avatarURL,
                                       place: place(of: shown.spot), now: context.date, onTap: { opensMap = true })
                }
            }
            .task(id: first.spot) { await name(first.spot) }
            .fullScreenCover(isPresented: $opensMap) {
                UnifiedMapPersonDoor(userId: userId, displayName: displayName)
            }
        }
    }

    private func place(of spot: PersonWhereSpot) -> String? {
        switch spot {
        case .live(let pin): places.name(for: pin)
        case .known(let known): places.name(at: Self.point(known), precision: .neighborhood)
        }
    }

    /// Le lieu se nomme à la maille servie, jamais plus fin : un partage à sa précision, une dernière position au
    /// quartier.
    private func name(_ spot: PersonWhereSpot) async {
        switch spot {
        case .live(let pin): await places.resolve([pin])
        case .known(let known): await places.resolve(at: Self.point(known), precision: .neighborhood)
        }
    }

    private static func point(_ known: LocationKnownPosition) -> UnifiedMapPoint {
        UnifiedMapPoint(latitude: known.latitude, longitude: known.longitude)
    }
}

nonisolated enum OurCircleWhereCopy {
    /// « Où se trouve Léo » : une tournure non genrée.
    static func title(name: String) -> String {
        String(format: String(localized: "circles.ours.where", defaultValue: "Où se trouve %@", bundle: .main), name)
    }
}
