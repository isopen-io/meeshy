import MapKit
import SwiftUI
import UIKit

/// Où mène un itinéraire : la position telle qu'elle est SERVIE, et le nom qu'on lui donne.
nonisolated struct DirectionsDestination: Equatable, Sendable {
    let latitude: Double
    let longitude: Double
    let name: String

    /// « 48.860000,2.350000 » : le point décimal, quelle que soit la langue de l'appareil.
    var coordinates: String {
        let posix = Locale(identifier: "en_US_POSIX")
        return String(format: "%.6f,%.6f", locale: posix, latitude, longitude)
    }
}

@MainActor
extension DirectionsDestination {
    /// La position d'une personne telle qu'elle est SERVIE, sous le nom où je la vois.
    init(pin: SharedLocationPin) {
        self.init(latitude: pin.latitude, longitude: pin.longitude, name: pin.name)
    }
}

/// Les apps de navigation vers lesquelles un itinéraire peut partir (#24045), dans l'ordre où elles s'offrent.
nonisolated enum DirectionsApp: String, CaseIterable, Identifiable, Sendable {
    case appleMaps, googleMaps, waze

    var id: String { rawValue }

    /// Le schéma interrogé pour savoir si l'app est installée (`LSApplicationQueriesSchemes`).
    var scheme: String {
        switch self {
        case .appleMaps: "maps"
        case .googleMaps: "comgooglemaps"
        case .waze: "waze"
        }
    }

    var probe: URL? { URL(string: "\(scheme)://") }

    /// L'adresse qui ouvre l'itinéraire ; `nil` pour Plans, qui s'ouvre par MapKit.
    func route(to destination: DirectionsDestination) -> URL? {
        switch self {
        case .appleMaps: nil
        case .googleMaps: URL(string: "comgooglemaps://?daddr=\(destination.coordinates)")
        case .waze: URL(string: "waze://?ll=\(destination.coordinates)&navigate=yes")
        }
    }

    /// Le nom de l'app : celui de Plans se traduit, une marque ne se traduit pas.
    var title: String {
        switch self {
        case .appleMaps: String(localized: "locationMap.directions.appleMaps", defaultValue: "Plans", bundle: .main)
        case .googleMaps: "Google Maps"
        case .waze: "Waze"
        }
    }
}

/// Ce que le geste « Itinéraire » fait : une seule app ouvre aussitôt, plusieurs se choisissent. Sans aucune app
/// confirmée, Plans reste la sortie : le système propose de le réinstaller.
nonisolated enum DirectionsOffer: Equatable, Sendable {
    case open(DirectionsApp)
    case choose([DirectionsApp])

    static func resolve(_ available: [DirectionsApp]) -> DirectionsOffer {
        guard available.count > 1 else { return .open(available.first ?? .appleMaps) }
        return .choose(available)
    }
}

/// Un itinéraire qui attend son choix : où il mène, et les apps que l'appareil confirme.
nonisolated struct DirectionsRequest: Equatable, Sendable {
    let destination: DirectionsDestination
    let apps: [DirectionsApp]
}

/// Ce qui interroge et ouvre les apps de navigation de l'appareil.
@MainActor
protocol DirectionsLauncherProviding: AnyObject {
    func canOpen(_ url: URL) -> Bool
    func open(_ url: URL)
    func openAppleMaps(to destination: DirectionsDestination)
}

extension DirectionsLauncherProviding {
    /// Les apps que l'appareil confirme, dans l'ordre de l'offre.
    func available() -> [DirectionsApp] {
        DirectionsApp.allCases.filter { app in
            guard let probe = app.probe else { return false }
            return canOpen(probe)
        }
    }

    func offer() -> DirectionsOffer { DirectionsOffer.resolve(available()) }

    func launch(_ app: DirectionsApp, to destination: DirectionsDestination) {
        guard let route = app.route(to: destination) else { return openAppleMaps(to: destination) }
        open(route)
    }

    /// Le geste « Itinéraire » entier (#24049) : une seule app ouvre aussitôt et rien n'attend (`nil`) ; plusieurs
    /// rendent le choix à présenter (`DirectionsRequestChooser`).
    func start(to destination: DirectionsDestination) -> DirectionsRequest? {
        switch offer() {
        case .open(let app):
            launch(app, to: destination)
            return nil
        case .choose(let apps):
            return DirectionsRequest(destination: destination, apps: apps)
        }
    }
}

/// Les apps de navigation de l'appareil : Plans par MapKit, dans le mode de transport que la personne a réglé ; les
/// autres par leur schéma.
@MainActor
final class DirectionsLauncher: DirectionsLauncherProviding {
    static let shared = DirectionsLauncher()

    nonisolated deinit {}

    func canOpen(_ url: URL) -> Bool { UIApplication.shared.canOpenURL(url) }

    func open(_ url: URL) { UIApplication.shared.open(url) }

    func openAppleMaps(to destination: DirectionsDestination) {
        let coordinate = CLLocationCoordinate2D(latitude: destination.latitude, longitude: destination.longitude)
        let item = MKMapItem(placemark: MKPlacemark(coordinate: coordinate))
        item.name = destination.name
        item.openInMaps(launchOptions: [MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDefault])
    }
}

/// Le choix de l'app de navigation, quand l'appareil en confirme plusieurs. Vide, rien ne se présente.
struct DirectionsChooser: ViewModifier {
    @Binding var apps: [DirectionsApp]
    let onPick: (DirectionsApp) -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(LocationMapCopy.directions, isPresented: isPresented, titleVisibility: .visible) {
            ForEach(apps) { app in
                Button(app.title) { onPick(app) }
            }
        }
    }

    private var isPresented: Binding<Bool> {
        Binding(get: { !apps.isEmpty }, set: { shown in
            guard !shown else { return }
            apps = []
        })
    }
}

/// Le choix de l'app pour un itinéraire qui attend (#24049) : l'hôte garde la demande, la feuille l'ouvre dans l'app
/// choisie. `nil`, rien ne se présente.
struct DirectionsRequestChooser: ViewModifier {
    @Binding var request: DirectionsRequest?
    let launcher: any DirectionsLauncherProviding

    init(request: Binding<DirectionsRequest?>, launcher: (any DirectionsLauncherProviding)? = nil) {
        self._request = request
        self.launcher = launcher ?? DirectionsLauncher.shared
    }

    func body(content: Content) -> some View {
        let destination = request?.destination
        return content.modifier(DirectionsChooser(apps: apps) { app in
            guard let destination else { return }
            launcher.launch(app, to: destination)
        })
    }

    private var apps: Binding<[DirectionsApp]> {
        Binding(get: { request?.apps ?? [] }, set: { shown in
            guard shown.isEmpty else { return }
            request = nil
        })
    }
}
