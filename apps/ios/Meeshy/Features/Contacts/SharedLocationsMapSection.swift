import SwiftUI
import MeeshySDK
import MeeshyUI

/// La section « Positions partagées avec toi » de « Mes cercles » (#16983, iso de l'onglet Cercles du web #16984) : une
/// carte qui ne se montre que si quelqu'un me partage sa position, chaque épingle posée là où le serveur l'a servie,
/// entourée du cercle de flou que son émetteur a choisi.
struct SharedLocationsMapSection: View {
    @ObservedObject var viewModel: SharedLocationsMapViewModel
    /// « Tout voir » ouvre la carte de tous mes proches, en plein écran (#18872, planche Carte-Proches) ; toucher une
    /// épingle l'ouvre choisie sur cette personne (#24905).
    @State private var opened: UnifiedMapOpening?
    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        if !viewModel.pins.isEmpty {
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                header
                SharedLocationsSectionMap(pins: viewModel.pins, onRegionChange: { viewModel.regionChanged($0) },
                                          onSelect: { open($0) })
                .frame(height: 240)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .accessibilityElement(children: .contain)
                .accessibilityLabel(String(localized: "circles.locations.map", defaultValue: "Carte des positions partagées", bundle: .main))
                Text(String(localized: "circles.locations.footnote", defaultValue: "Chacun choisit sa précision et sa durée ; tout s'efface à l'échéance.", bundle: .main))
                    .font(.caption)
                    .foregroundStyle(theme.textMuted)
            }
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.top, MeeshySpacing.md)
            .fullScreenCover(item: $opened) { UnifiedMapPeopleDoor(opening: $0) }
        }
    }

    private var header: some View {
        let title = String(localized: "circles.locations.title", defaultValue: "Positions partagées avec toi", bundle: .main)
        return HStack(spacing: MeeshySpacing.sm) {
            HStack(spacing: MeeshySpacing.sm) {
                Image(systemName: "location.circle.fill").foregroundStyle(MeeshyColors.indigo500).accessibilityHidden(true)
                Text(title).font(.subheadline.weight(.bold)).foregroundStyle(theme.textPrimary)
                Text("\(viewModel.pins.count)").font(.caption.weight(.semibold)).foregroundStyle(theme.textMuted)
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            .accessibilityLabel("\(title), \(viewModel.pins.count)")
            Spacer()
            MeeshyButton(LocationMapCopy.nearbyOpen, systemImage: "map", kind: .text, size: .s36,
                         action: { opened = .people })
        }
    }

    private func open(_ userId: String) {
        guard let pin = viewModel.pins.first(where: { $0.id == userId }) else { return }
        opened = .person(userId: pin.id, displayName: pin.name)
    }
}

/// LA CARTE DE LA SECTION (#24905) : la base commune `LocationMapCanvas` et ses couches — les mêmes épingles, les mêmes
/// disques de flou et le même « moi » que les autres cartes. Elle se cadre une fois sur les positions servies, puis
/// laisse la main : la déplacer demande les positions de ce qu'elle montre, toucher une épingle ouvre la personne.
struct SharedLocationsSectionMap: View {
    let pins: [SharedLocationPin]
    let onRegionChange: (SharedLocationBounds?) -> Void
    let onSelect: (String) -> Void

    @State private var viewport: LocationMapViewport?
    @State private var focus: LocationMapFocus?
    @State private var me: SharedLocationFix?

    var body: some View {
        ZStack {
            LocationMapCanvas(focus: focus, onViewport: { viewport = $0 },
                              onRegionSettled: { onRegionChange($0.bounds) })
            LocationMapPinsLayer(viewport: viewport, pins: pins, me: me, onSelect: onSelect)
        }
        .task {
            me = LocationMapOwnPosition.lastKnown()
            fit()
        }
        .adaptiveOnChange(of: pins.map(\.id)) { _, _ in if focus == nil { fit() } }
    }

    private func fit() {
        let spots: [LocationMapSpot] = pins.map { (latitude: $0.latitude, longitude: $0.longitude, radiusMeters: $0.radiusMeters) }
        guard let region = LocationMapRegion.fitting(spots) else { return }
        focus = LocationMapFocus(region: region, token: 1, animated: false)
    }
}
