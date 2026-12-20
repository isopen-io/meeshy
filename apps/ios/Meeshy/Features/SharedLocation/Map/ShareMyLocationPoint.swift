import SwiftUI
import MeeshySDK
import MeeshyUI

/// « Jusqu'à ce que j'arrête » (#19616), en valeurs : la tuile s'ouvre quand la passerelle l'annonce et que CHAQUE
/// personne choisie est Sang (un cercle inconnu ne l'ouvre pas) ; la passerelle rejuge le cercle à l'envoi.
enum ShareMyLocationTermRule {
    static let untilStoppedID = "untilStopped"

    static func opensUntilStopped(served: Bool, circles: [RelationLevel?]) -> Bool {
        served && !circles.isEmpty && circles.allSatisfy { $0 == .blood }
    }

    static func effective(_ chosen: SharedLocationShareTerm, opens: Bool) -> SharedLocationShareTerm {
        chosen == .untilStopped && !opens ? .bounded(.oneHour) : chosen
    }

    static func id(of term: SharedLocationShareTerm) -> String {
        switch term {
        case .bounded(let duration): return String(duration.rawValue)
        case .untilStopped: return untilStoppedID
        }
    }

    static func term(id: String) -> SharedLocationShareTerm? {
        guard id != untilStoppedID else { return .untilStopped }
        return Int(id).flatMap(SharedLocationShareDuration.init(rawValue:)).map { .bounded($0) }
    }
}

/// Le point choisi à la main (#19558), en valeurs : l'épingle désigne le centre de la carte, et VoiceOver la déplace d'un
/// quart de carte par geste.
enum ShareMyLocationPoint {
    enum Direction: CaseIterable {
        case north, south, east, west
    }

    /// Le point que l'épingle désigne : le centre de la carte, sans précision d'appareil (personne ne l'a mesuré).
    static func fix(at viewport: LocationMapViewport) -> SharedLocationFix? {
        SharedLocationFix(latitude: viewport.centerLatitude, longitude: viewport.centerLongitude)
    }

    /// La carte décalée d'un quart de son étendue : l'épingle, au centre, désigne le lieu voisin.
    static func moved(_ viewport: LocationMapViewport, _ direction: Direction) -> LocationMapRegion {
        let (dLat, dLon): (Double, Double) = switch direction {
        case .north: (viewport.latitudeDelta / 4, 0)
        case .south: (-viewport.latitudeDelta / 4, 0)
        case .east: (0, viewport.longitudeDelta / 4)
        case .west: (0, -viewport.longitudeDelta / 4)
        }
        let longitude = viewport.centerLongitude + dLon
        return LocationMapRegion(
            centerLatitude: min(max(viewport.centerLatitude + dLat, -85), 85),
            centerLongitude: longitude > 180 ? longitude - 360 : (longitude < -180 ? longitude + 360 : longitude),
            latitudeDelta: viewport.latitudeDelta,
            longitudeDelta: viewport.longitudeDelta
        )
    }
}

/// La carte du point choisi (planche `Carte-Partage`) : le fond nu, le flou de la précision choisie, et MON épingle K36
/// au centre — on fait glisser la carte sous elle. Rien ne demande où est l'appareil.
struct ShareMyLocationPointCard: View {
    let precision: SharedLocationPrecision
    @Binding var viewport: LocationMapViewport?
    @State private var focus: LocationMapFocus?

    private static let height: CGFloat = 220

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            ZStack {
                LocationMapCanvas(focus: focus, onViewport: { viewport = $0 })
                if let viewport {
                    MeeshyBlurDisc(radius: min(viewport.points(forMeters: LocationMapRules.visibleRadiusMeters(for: precision)), 2_000))
                        .allowsHitTesting(false)
                }
                MeeshyMapPin(label: ShareMyLocationCopy.pointLabel, kind: .own) {
                    MeeshyMapPinOwnContent()
                }
                .allowsHitTesting(false)
            }
            .frame(height: Self.height)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(ShareMyLocationCopy.pointLabel)
            .accessibilityHint(ShareMyLocationCopy.pointHint)
            .accessibilityActions {
                ForEach(ShareMyLocationPoint.Direction.allCases, id: \.self) { direction in
                    Button(ShareMyLocationCopy.pointMove(direction)) { move(direction) }
                }
            }
            .accessibilityIdentifier("sharedLocation.share.point")
            MeeshyNote(ShareMyLocationCopy.pointNote, lead: .systemImage(MeeshySymbol.pin))
        }
    }

    private func move(_ direction: ShareMyLocationPoint.Direction) {
        guard let viewport else { return }
        focus = LocationMapFocus(region: ShareMyLocationPoint.moved(viewport, direction), token: (focus?.token ?? 0) + 1)
    }
}
