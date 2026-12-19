import SwiftUI
import MapKit
import MeeshySDK
import MeeshyUI

/// Ce que la carte unifiée dit et mesure d'un lieu partagé (#24950).
nonisolated enum UnifiedMapSharedPlaceLaw {
    /// L'épingle se dessine à taille de carte, pas à taille de texte.
    static let pinSide: Double = 40
    /// La cible du doigt autour de l'épingle.
    static let pinTarget: Double = 44
    /// La marge au-delà de laquelle l'épingle, sortie du cadre, ne se dessine plus.
    static let pinMargin: Double = 40

    /// La hauteur de la fiche : celui qui partage ajoute une ligne, l'adresse une autre.
    static func cardHeight(hasSender: Bool, hasAddress: Bool) -> Double {
        188 + (hasSender ? 28 : 0) + (hasAddress ? 20 : 0)
    }
}

/// L'ÉPINGLE DU LIEU PARTAGÉ sur la carte unifiée (#24950) : posée là où la carte dit qu'elle montre, à la couleur du
/// contexte d'où le lieu vient. La toucher rouvre sa fiche.
struct UnifiedMapSharedPlacePin: View {
    @ObservedObject var holder: UnifiedMapViewportHolder
    let place: UnifiedMapSharedPlace
    let onOpen: () -> Void

    var body: some View {
        if let viewport = holder.viewport,
           viewport.contains(latitude: place.latitude, longitude: place.longitude,
                             margin: UnifiedMapSharedPlaceLaw.pinMargin) {
            let accentColor = place.accentColor
            Button(action: onOpen) {
                Image(systemName: "mappin.circle.fill")
                    .resizable()
                    .frame(width: CGFloat(UnifiedMapSharedPlaceLaw.pinSide),
                           height: CGFloat(UnifiedMapSharedPlaceLaw.pinSide))
                    .symbolRenderingMode(.palette)
                    .foregroundStyle(.white, Color(hex: accentColor))
                    .shadow(color: .black.opacity(MeeshyOpacity.medium), radius: 6, y: 3)
                    .frame(width: CGFloat(UnifiedMapSharedPlaceLaw.pinTarget),
                           height: CGFloat(UnifiedMapSharedPlaceLaw.pinTarget))
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(LocationPlaceMapCopy.title(place.name))
            .accessibilityIdentifier("unifiedMap.sharedPlace.pin")
            .position(viewport.point(latitude: place.latitude, longitude: place.longitude))
        }
    }
}

/// LA FICHE DU LIEU PARTAGÉ (#24950), en feuille basse sur la carte unifiée : qui l'a partagé, son nom, son adresse,
/// ses coordonnées, « Ouvrir dans Plans » et « Itinéraire » (qui propose les apps de navigation).
struct UnifiedMapSharedPlaceCard: View {
    let place: UnifiedMapSharedPlace

    @State private var directions: DirectionsRequest?

    private var title: String { LocationPlaceMapCopy.title(place.name) }

    private var destination: DirectionsDestination {
        DirectionsDestination(latitude: place.latitude, longitude: place.longitude, name: title)
    }

    private var address: String? {
        guard let address = place.address, !address.isEmpty else { return nil }
        return address
    }

    private var senderName: String? {
        guard let senderName = place.senderName, !senderName.isEmpty else { return nil }
        return senderName
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            if let senderName {
                Label(senderName, systemImage: "person.fill")
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                    .foregroundStyle(ThemeManager.shared.textPrimary)
                    .lineLimit(1)
            }
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(verbatim: title)
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                    .foregroundStyle(ThemeManager.shared.textPrimary)
                    .lineLimit(2)
                    .accessibilityAddTraits(.isHeader)
                if let address {
                    Text(verbatim: address)
                        .font(MeeshyFont.relative(MeeshyFont.smallSize))
                        .foregroundStyle(ThemeManager.shared.textSecondary)
                        .lineLimit(2)
                }
                Text(verbatim: destination.coordinates)
                    .meeshyScaledFont(MeeshyFont.captionSize, design: .monospaced)
                    .foregroundStyle(ThemeManager.shared.textSecondary)
            }
            HStack(spacing: MeeshySpacing.md) {
                MeeshyButton(LocationPlaceMapCopy.openInMaps, systemImage: "map.fill", kind: .accent, width: .fill,
                             action: { openInMaps() })
                MeeshyButton(LocationMapCopy.directions, systemImage: "arrow.triangle.turn.up.right.diamond.fill",
                             kind: .outline, width: .fill,
                             action: { directions = DirectionsLauncher.shared.start(to: destination) })
            }
        }
        .padding(MeeshySpacing.xl)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .modifier(DirectionsRequestChooser(request: $directions))
        .presentationDetents([.height(CGFloat(UnifiedMapSharedPlaceLaw.cardHeight(hasSender: senderName != nil,
                                                                                  hasAddress: address != nil)))])
        .presentationDragIndicator(.visible)
        .modifier(UnifiedMapSheetKeepsMapReachable())
        .accessibilityIdentifier("unifiedMap.sharedPlace.card")
    }

    private func openInMaps() {
        let coordinate = CLLocationCoordinate2D(latitude: place.latitude, longitude: place.longitude)
        let item = MKMapItem(placemark: MKPlacemark(coordinate: coordinate))
        item.name = title
        item.openInMaps()
    }
}

/// La fiche basse ne fige pas la carte : le rail, les boutons et « ma position » restent sous le doigt pendant qu'elle
/// est posée (iOS 16.4 et plus ; avant, on la referme d'un glisser).
struct UnifiedMapSheetKeepsMapReachable: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 16.4, *) {
            content.presentationBackgroundInteraction(.enabled)
        } else {
            content
        }
    }
}
