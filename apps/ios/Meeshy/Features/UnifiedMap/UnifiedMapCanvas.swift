import SwiftUI
import MapKit
import MeeshySDK
import MeeshyUI

/// Ce qu'on touche sur le fond : un point de la carte (le modèle dit si une zone s'y ouvre), ou une épingle de
/// publication.
nonisolated enum UnifiedMapCanvasTouch: Equatable, Sendable {
    case map(UnifiedMapPoint)
    case publication(id: String)
}

/// LE FOND DE LA CARTE UNIFIÉE (#21324, vues P1 à P5) : la densité par type, les épingles de publication et le fond
/// choisi, sur un `MKMapView` (iOS 16). Il publie le même `LocationMapViewport` que `LocationMapCanvas` : les épingles
/// de personnes (`LocationMapPinsLayer`) se posent au-dessus, en SwiftUI, sans rien doubler.
///
/// - La densité n'est pas un calque par cellule : les cellules d'une même teinte de seau partagent UN
///   `MKMultiPolygon`, rendu par le `MKMultiPolygonRenderer` de série. Le nombre de calques est borné par la palette,
///   jamais par le nombre de cellules, et rien n'est dessiné à la main.
/// - L'atténuation de la couche (focus côté amis) passe par l'`alpha` des renderers : aucun calque n'est reposé.
/// - Les épingles ne nomment pas l'auteur ; MapKit regroupe les voisines en pastille comptée.
/// - La carte est muette pour VoiceOver : les zones se lisent par leur liste (`UnifiedMapZoneList`) et leur feuille.
struct UnifiedMapCanvas: UIViewRepresentable {
    let patches: [UnifiedMapDensityPatch]
    let cellSize: NearbyDensityCellSize?
    let densityOpacity: Double
    let pins: [UnifiedMapPublicationPin]
    let style: UnifiedMapStyle
    let focus: LocationMapFocus?
    let onViewport: (LocationMapViewport) -> Void
    let onFrameSettled: (UnifiedMapFrame) -> Void
    let onTouch: (UnifiedMapCanvasTouch) -> Void

    func makeUIView(context: Context) -> MKMapView {
        let map = MKMapView()
        map.delegate = context.coordinator
        map.showsCompass = false
        map.isRotateEnabled = false
        map.isPitchEnabled = false
        map.showsUserLocation = false
        map.accessibilityElementsHidden = true
        map.register(MKMarkerAnnotationView.self,
                     forAnnotationViewWithReuseIdentifier: MKMapViewDefaultAnnotationViewReuseIdentifier)
        map.register(MKMarkerAnnotationView.self,
                     forAnnotationViewWithReuseIdentifier: MKMapViewDefaultClusterAnnotationViewReuseIdentifier)
        let tap = UITapGestureRecognizer(target: context.coordinator,
                                         action: #selector(UnifiedMapCanvasCoordinator.handleTap(_:)))
        tap.cancelsTouchesInView = false
        tap.delegate = context.coordinator
        map.addGestureRecognizer(tap)
        return map
    }

    func updateUIView(_ map: MKMapView, context: Context) {
        context.coordinator.apply(self, to: map)
    }

    func makeCoordinator() -> UnifiedMapCanvasCoordinator {
        UnifiedMapCanvasCoordinator()
    }
}

/// Une épingle de publication sur la carte : son type et son point, sans titre (donc sans auteur).
final class UnifiedMapPublicationAnnotation: NSObject, MKAnnotation {
    nonisolated deinit {}

    let publicationId: String
    let kind: PublicationKind
    let coordinate: CLLocationCoordinate2D

    init(pin: UnifiedMapPublicationPin) {
        self.publicationId = pin.id
        self.kind = pin.kind
        self.coordinate = CLLocationCoordinate2D(latitude: pin.point.latitude, longitude: pin.point.longitude)
    }
}

final class UnifiedMapCanvasCoordinator: NSObject, MKMapViewDelegate, UIGestureRecognizerDelegate {
    static let clusteringIdentifier = "unified-publication"

    nonisolated deinit {}

    private var onViewport: ((LocationMapViewport) -> Void)?
    private var onFrameSettled: ((UnifiedMapFrame) -> Void)?
    private var onTouch: ((UnifiedMapCanvasTouch) -> Void)?
    private var appliedPatches: [UnifiedMapDensityPatch] = []
    private var appliedCellSize: NearbyDensityCellSize?
    private var appliedPins: [UnifiedMapPublicationPin] = []
    private var appliedStyle: UnifiedMapStyle?
    private var densityOpacity: Double = 1
    private var tintsByOverlay: [ObjectIdentifier: UnifiedMapDensityPalette.Tint] = [:]
    /// La pose de la région est celle de `LocationMapCanvas` : même jeton, même première pose sans animation.
    private let camera = LocationMapCanvas.Coordinator(onViewport: { _ in })

    func apply(_ canvas: UnifiedMapCanvas, to map: MKMapView) {
        onViewport = canvas.onViewport
        onFrameSettled = canvas.onFrameSettled
        onTouch = canvas.onTouch
        applyStyle(canvas.style, to: map)
        applyDensity(canvas.patches, cellSize: canvas.cellSize, to: map)
        applyOpacity(canvas.densityOpacity, to: map)
        applyPins(canvas.pins, to: map)
        camera.apply(canvas.focus, to: map)
    }

    // MARK: - Le fond

    private func applyStyle(_ style: UnifiedMapStyle, to map: MKMapView) {
        guard style != appliedStyle else { return }
        appliedStyle = style
        map.preferredConfiguration = Self.configuration(for: style)
    }

    /// Plan, satellite, relief. MapKit n'a pas de fond « terrain » : le relief est le plan à élévation réaliste, en
    /// tons sourds pour que le modelé et les teintes de densité ressortent.
    static func configuration(for style: UnifiedMapStyle) -> MKMapConfiguration {
        switch style {
        case .standard:
            let plan = MKStandardMapConfiguration(elevationStyle: .flat)
            plan.pointOfInterestFilter = .excludingAll
            return plan
        case .satellite:
            let satellite = MKHybridMapConfiguration(elevationStyle: .flat)
            satellite.pointOfInterestFilter = .excludingAll
            return satellite
        case .relief:
            let relief = MKStandardMapConfiguration(elevationStyle: .realistic, emphasisStyle: .muted)
            relief.pointOfInterestFilter = .excludingAll
            return relief
        }
    }

    // MARK: - La densité

    private func applyDensity(_ patches: [UnifiedMapDensityPatch], cellSize: NearbyDensityCellSize?, to map: MKMapView) {
        guard patches != appliedPatches || cellSize != appliedCellSize else { return }
        appliedPatches = patches
        appliedCellSize = cellSize
        map.removeOverlays(map.overlays)
        tintsByOverlay = [:]
        guard let cellSize, !patches.isEmpty else { return }
        let overlays = patches.map { patch -> MKMultiPolygon in
            let overlay = MKMultiPolygon(patch.cells.map { Self.polygon(of: $0, cellSize: cellSize) })
            tintsByOverlay[ObjectIdentifier(overlay)] = patch.tint
            return overlay
        }
        map.addOverlays(overlays, level: .aboveRoads)
    }

    private static func polygon(of cell: UnifiedMapDensityCell, cellSize: NearbyDensityCellSize) -> MKPolygon {
        let corners = UnifiedMapDensityLayout.corners(of: cell, cellSize: cellSize).map { corner in
            CLLocationCoordinate2D(latitude: corner.latitude, longitude: corner.longitude)
        }
        return MKPolygon(coordinates: corners, count: corners.count)
    }

    private func applyOpacity(_ opacity: Double, to map: MKMapView) {
        guard opacity != densityOpacity else { return }
        densityOpacity = opacity
        map.overlays.forEach { overlay in
            guard let renderer = map.renderer(for: overlay) else { return }
            renderer.alpha = CGFloat(opacity)
            renderer.setNeedsDisplay()
        }
    }

    func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
        guard let patch = overlay as? MKMultiPolygon, let tint = tintsByOverlay[ObjectIdentifier(patch)] else {
            return MKOverlayRenderer(overlay: overlay)
        }
        let renderer = MKMultiPolygonRenderer(multiPolygon: patch)
        renderer.fillColor = UIColor(red: CGFloat(tint.red), green: CGFloat(tint.green), blue: CGFloat(tint.blue),
                                     alpha: CGFloat(tint.alpha))
        renderer.lineWidth = 0
        renderer.alpha = CGFloat(densityOpacity)
        return renderer
    }

    // MARK: - Les épingles

    private func applyPins(_ pins: [UnifiedMapPublicationPin], to map: MKMapView) {
        guard pins != appliedPins else { return }
        appliedPins = pins
        map.removeAnnotations(map.annotations)
        guard !pins.isEmpty else { return }
        map.addAnnotations(pins.map { UnifiedMapPublicationAnnotation(pin: $0) })
    }

    func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
        if annotation is MKClusterAnnotation {
            let view = mapView.dequeueReusableAnnotationView(
                withIdentifier: MKMapViewDefaultClusterAnnotationViewReuseIdentifier, for: annotation
            ) as? MKMarkerAnnotationView
            view?.markerTintColor = UIColor(MeeshyColors.indigo700)
            return view
        }
        guard let publication = annotation as? UnifiedMapPublicationAnnotation else { return nil }
        let view = mapView.dequeueReusableAnnotationView(
            withIdentifier: MKMapViewDefaultAnnotationViewReuseIdentifier, for: annotation
        ) as? MKMarkerAnnotationView
        view?.clusteringIdentifier = Self.clusteringIdentifier
        view?.markerTintColor = UIColor(UnifiedMapKindChip.color(of: publication.kind))
        view?.glyphImage = UIImage(systemName: UnifiedMapKindChip.symbol(of: publication.kind))
        view?.displayPriority = .defaultHigh
        return view
    }

    func mapView(_ mapView: MKMapView, didSelect view: MKAnnotationView) {
        if let cluster = view.annotation as? MKClusterAnnotation {
            mapView.showAnnotations(cluster.memberAnnotations, animated: true)
            mapView.deselectAnnotation(cluster, animated: false)
            return
        }
        guard let publication = view.annotation as? UnifiedMapPublicationAnnotation else { return }
        mapView.deselectAnnotation(publication, animated: false)
        onTouch?(.publication(id: publication.publicationId))
    }

    // MARK: - Le cadre

    func mapViewDidFinishLoadingMap(_ mapView: MKMapView) {
        publish(mapView)
    }

    func mapViewDidChangeVisibleRegion(_ mapView: MKMapView) {
        publish(mapView)
    }

    func mapView(_ mapView: MKMapView, regionDidChangeAnimated animated: Bool) {
        guard let viewport = publish(mapView) else { return }
        onFrameSettled?(UnifiedMapFrame(viewport: viewport))
    }

    @discardableResult
    private func publish(_ map: MKMapView) -> LocationMapViewport? {
        guard let viewport = LocationMapCanvas.Coordinator.viewport(of: map) else { return nil }
        onViewport?(viewport)
        return viewport
    }

    // MARK: - Le toucher

    /// Un toucher sur le fond. Un toucher sur une épingle appartient à sa sélection : il ne compte pas deux fois.
    @objc func handleTap(_ recognizer: UITapGestureRecognizer) {
        guard let map = recognizer.view as? MKMapView else { return }
        let location = recognizer.location(in: map)
        guard !Self.isOnAnnotation(map.hitTest(location, with: nil)) else { return }
        let coordinate = map.convert(location, toCoordinateFrom: map)
        onTouch?(.map(UnifiedMapPoint(latitude: coordinate.latitude, longitude: coordinate.longitude)))
    }

    private static func isOnAnnotation(_ view: UIView?) -> Bool {
        guard let view else { return false }
        return view is MKAnnotationView || isOnAnnotation(view.superview)
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        true
    }
}
