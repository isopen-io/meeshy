import SwiftUI
import MapKit
import MeeshySDK
import MeeshyUI

/// LE LIEU OUVERT EN GRAND (#24907) : la forme « grand » de la carte commune (#24833). Un lieu partagé — par un message,
/// une publication, un réel, un commentaire — s'ouvre sur la base `LocationMapCanvas`, avec ma position, les contrôles
/// de toutes les cartes (fond, ma position, boussole) et la fiche du lieu : son nom, son adresse, ses coordonnées,
/// « Ouvrir dans Plans » et « Itinéraire » (qui propose les apps de navigation, comme la carte d'une personne).
///
/// Depuis #24950, ce lieu s'ouvre sur LA CARTE UNIFIÉE : la même que le bouton carte du Feed et de Chats, posée sur le
/// lieu, avec le rail des amis, les boutons de la carte et « ma position ». La porte décide ; l'écran d'avant reste le
/// repli (`LocationPlaceLegacyMap`).
struct LocationPlaceMapScreen: View {
    let latitude: Double
    let longitude: Double
    var placeName: String?
    var address: String?
    var accentColor: String = MeeshyColors.brandPrimaryHex
    var senderName: String?

    init(latitude: Double, longitude: Double, placeName: String? = nil, address: String? = nil,
         accentColor: String = MeeshyColors.brandPrimaryHex, senderName: String? = nil) {
        self.latitude = latitude
        self.longitude = longitude
        self.placeName = placeName
        self.address = address
        self.accentColor = accentColor
        self.senderName = senderName
    }

    var body: some View {
        let opening = UnifiedMapOpening.sharedPlace(
            UnifiedMapSharedPlace(latitude: latitude, longitude: longitude, name: placeName, address: address,
                                  senderName: senderName, accentColor: accentColor))
        let context = UnifiedMapDoorContext(isUnified: UnifiedMapDoor.isUnified())
        if UnifiedMapDoor.destination(opening, context: context) == .legacy {
            LocationPlaceLegacyMap(latitude: latitude, longitude: longitude, placeName: placeName, address: address,
                                   accentColor: accentColor, senderName: senderName)
        } else {
            UnifiedMapScreen(opening: opening, isPresented: true)
        }
    }
}

/// Le lieu sur la base `LocationMapCanvas`, tel qu'il s'ouvrait avant la carte unifiée : le repli de la porte.
struct LocationPlaceLegacyMap: View {
    let latitude: Double
    let longitude: Double
    var placeName: String?
    var address: String?
    var accentColor: String = MeeshyColors.brandPrimaryHex
    var senderName: String?

    @State private var viewport: LocationMapViewport?
    @State private var focus: LocationMapFocus?
    @State private var style = LocationMapStyleMemory.load()
    @State private var northToken = 0
    @State private var me: SharedLocationFix?
    @State private var isLocationRefused = false
    @State private var directions: DirectionsRequest?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(latitude: Double, longitude: Double, placeName: String? = nil, address: String? = nil,
         accentColor: String = MeeshyColors.brandPrimaryHex, senderName: String? = nil) {
        self.latitude = latitude
        self.longitude = longitude
        self.placeName = placeName
        self.address = address
        self.accentColor = accentColor
        self.senderName = senderName
    }

    private var title: String { LocationPlaceMapCopy.title(placeName) }
    /// L'épingle du lieu se dessine à taille de carte, pas à taille de texte.
    private static let pinSide: CGFloat = 40

    var body: some View {
        Color.clear
            .background {
                ZStack {
                    LocationMapCanvas(focus: focus, style: style, allowsRotation: true, northToken: northToken,
                                      animatesNorth: !reduceMotion, onViewport: { viewport = $0 }, holdsTouches: true)
                    LocationMapPinsLayer(viewport: viewport, pins: [], me: me)
                    placePin
                }
                .ignoresSafeArea()
            }
            .overlay(alignment: .top) { chrome.meeshyGlassTone(.onLight) }
            .overlay(alignment: .bottom) { card }
            .modifier(DirectionsRequestChooser(request: $directions))
            .task { appear() }
    }

    // MARK: - La carte

    @ViewBuilder
    private var placePin: some View {
        if let viewport, viewport.contains(latitude: latitude, longitude: longitude, margin: 40) {
            let point = viewport.point(latitude: latitude, longitude: longitude)
            Image(systemName: "mappin.circle.fill")
                .resizable()
                .frame(width: Self.pinSide, height: Self.pinSide)
                .symbolRenderingMode(.palette)
                .foregroundStyle(.white, Color(hex: accentColor))
                .shadow(color: .black.opacity(MeeshyOpacity.medium), radius: 6, y: 3)
                .position(point)
                .accessibilityLabel(title)
        }
    }

    private var chrome: some View {
        HStack(alignment: .top) {
            MeeshyGlassButton(systemImage: "xmark", label: LocationMapCopy.close, size: .s44, action: { dismiss() })
            Spacer()
            LocationMapControls(style: style, locate: locateState, viewport: viewport,
                                onCycleStyle: { style = LocationMapStyleMemory.cycled(from: style) },
                                onLocate: { locateMe() }, onNorth: { northToken += 1 })
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.sm)
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            if let senderName {
                Label(senderName, systemImage: "person.fill")
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                    .foregroundStyle(Color.primary)
            }
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(title)
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                    .foregroundStyle(Color.primary)
                    .accessibilityAddTraits(.isHeader)
                if let address {
                    Text(address)
                        .font(MeeshyFont.relative(MeeshyFont.smallSize))
                        .foregroundStyle(Color.secondary)
                }
                Text(DirectionsDestination(latitude: latitude, longitude: longitude, name: title).coordinates)
                    .meeshyScaledFont(MeeshyFont.captionSize, design: .monospaced)
                    .foregroundStyle(Color.secondary)
            }
            HStack(spacing: MeeshySpacing.md) {
                MeeshyButton(LocationPlaceMapCopy.openInMaps, systemImage: "map.fill", kind: .accent, width: .fill,
                             action: { openInMaps() })
                MeeshyButton(LocationMapCopy.directions, systemImage: "arrow.triangle.turn.up.right.diamond.fill",
                             kind: .outline, width: .fill, action: { openDirections() })
            }
        }
        .padding(MeeshySpacing.lg)
        .background(RoundedRectangle(cornerRadius: MeeshyRadius.xl, style: .continuous).fill(.ultraThinMaterial))
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.bottom, MeeshySpacing.xl)
    }

    // MARK: - Mouvement

    private var locateState: LocationMapLocateState {
        LocationMapLocateState.make(isRefused: isLocationRefused, viewport: viewport,
                                    me: me.map { ($0.latitude, $0.longitude) })
    }

    private func appear() {
        me = LocationMapOwnPosition.lastKnown()
        let spot: LocationMapSpot = (latitude: latitude, longitude: longitude, radiusMeters: 500)
        guard let region = LocationMapRegion.fitting([spot]) else { return }
        focus = LocationMapFocus(region: region, token: 1, animated: false)
    }

    private func locateMe() {
        Task {
            let outcome = await LocationMapOwnPosition.locate()
            isLocationRefused = outcome.isRefused
            guard let fix = outcome.fix else { return }
            me = fix
            let place: LocationMapSpot = (latitude: latitude, longitude: longitude, radiusMeters: 0)
            let mine: LocationMapSpot = (latitude: fix.latitude, longitude: fix.longitude, radiusMeters: 0)
            guard let region = LocationMapRegion.fitting([place, mine], margin: 1.8) else { return }
            focus = LocationMapFocus(region: region, token: (focus?.token ?? 0) + 1, animated: !reduceMotion)
        }
    }

    private func openInMaps() {
        let item = MKMapItem(placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: latitude, longitude: longitude)))
        item.name = title
        item.openInMaps()
    }

    private func openDirections() {
        directions = DirectionsLauncher.shared.start(to: DirectionsDestination(latitude: latitude, longitude: longitude, name: title))
    }
}

/// Ce que la forme « grand » d'un lieu dit.
enum LocationPlaceMapCopy {
    static func title(_ placeName: String?) -> String {
        guard let placeName, !placeName.isEmpty else { return sharedPosition }
        return placeName
    }

    static var sharedPosition: String {
        String(localized: "feed.location.shared", defaultValue: "Position partagée", bundle: .main)
    }

    static var openInMaps: String {
        String(localized: "message.action.openInMaps", defaultValue: "Ouvrir dans Plans", bundle: .main)
    }
}
