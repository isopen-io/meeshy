import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La carte des positions en direct de la conversation** (#23887) : une épingle par personne, la liste dessous avec
/// l'âge de chaque point. La carte se cadre sur les personnes à l'ouverture et quand elles changent, jamais à chaque
/// point : on la déplace sans qu'elle reparte.
struct LiveLocationPeersMapSheet: View {
    let sessions: [ActiveLiveLocation]
    let me: String?
    let isEndToEnd: Bool

    @State private var viewport: LocationMapViewport?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            TimelineView(.periodic(from: .now, by: 30)) { context in
                content(LiveLocationPeers.visible(sessions, me: me, isEndToEnd: isEndToEnd, now: context.date),
                        now: context.date)
            }
            .navigationTitle(LiveLocationPeersCopy.mapTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(LiveLocationPeersCopy.close) { dismiss() }
                }
            }
        }
    }

    private func content(_ shown: [ActiveLiveLocation], now: Date) -> some View {
        VStack(spacing: 0) {
            ZStack {
                LocationMapCanvas(focus: focus(on: shown), onViewport: { viewport = $0 })
                LocationMapPinsLayer(viewport: viewport, pins: shown.map(LiveLocationPeers.pin))
                    .allowsHitTesting(false)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityHidden(true)
            List(shown) { session in
                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    Text(session.username)
                        .font(.subheadline.weight(.semibold))
                    Text(LiveLocationPeersCopy.freshness(of: session, now: now))
                        .font(.footnote)
                        .foregroundStyle(LiveLocationPeers.isStale(session, now: now) ? MeeshyColors.warning : Color.secondary)
                }
                .accessibilityElement(children: .combine)
            }
            .listStyle(.plain)
            .frame(maxHeight: 220)
        }
    }

    private func focus(on shown: [ActiveLiveLocation]) -> LocationMapFocus? {
        let spots: [LocationMapSpot] = shown.map { (latitude: $0.latitude, longitude: $0.longitude, radiusMeters: 150) }
        return LocationMapRegion.fitting(spots, margin: 1.8).map {
            LocationMapFocus(region: $0, token: LiveLocationPeers.focusToken(shown), animated: true)
        }
    }
}
