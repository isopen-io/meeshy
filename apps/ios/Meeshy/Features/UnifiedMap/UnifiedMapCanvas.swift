import SwiftUI
import MapKit
import MeeshySDK
import MeeshyUI

/// Ce qu'on touche sur le fond : un point de la carte (le modèle dit si une zone s'y ouvre), ou une épingle de
/// publication.
nonisolated enum UnifiedMapCanvasTouch: Equatable, Sendable {
    case map(UnifiedMapPoint)
    case publication(id: String)
    /// Une pastille dont les épingles partagent un même point : zoomer ne les séparerait pas.
    case stack(ids: [String])
    /// Une épingle de zone (#21599) : sa zone s'ouvre.
    case zone(UnifiedMapPoint)
}

/// LE FOND DE LA CARTE UNIFIÉE (#21324, vues P1 à P5) : la densité par type, les épingles de publication et le fond
/// choisi, sur un `MKMapView` (iOS 16). Il publie le même `LocationMapViewport` que `LocationMapCanvas` : les épingles
/// de personnes (`LocationMapPinsLayer`) se posent au-dessus, en SwiftUI, sans rien doubler.
///
/// - La densité est une NAPPE diffuse (#21420), pas une mosaïque : chaque cellule se peint en halo, plein au centre
///   et éteint au bord, qui se fond dans ses voisines. Les cellules d'une même teinte de seau partagent UN calque
///   (`UnifiedMapDensityCloud`) : leur nombre est borné par la palette, jamais par le nombre de cellules.
/// - L'atténuation de la couche (focus côté amis) passe par l'`alpha` des renderers : aucun calque n'est reposé.
/// - Les épingles ne nomment pas l'auteur ; MapKit regroupe les voisines en pastille comptée. Une épingle au point
///   arrondi porte le cercle de son grain ; une pastille d'épingles empilées rend la main (`.stack`) au lieu de zoomer.
/// - La carte est muette pour VoiceOver : les zones se lisent par leur liste (`UnifiedMapZoneList`) et leur feuille.
struct UnifiedMapCanvas: UIViewRepresentable {
    let patches: [UnifiedMapDensityPatch]
    let cellSize: NearbyDensityCellSize?
    let densityOpacity: Double
    let pins: [UnifiedMapPublicationPin]
    var zonePins: [UnifiedMapZonePin] = []
    let style: UnifiedMapStyle
    let focus: LocationMapFocus?
    let onViewport: (LocationMapViewport) -> Void
    let onFrameSettled: (UnifiedMapFrame) -> Void
    let onTouch: (UnifiedMapCanvasTouch) -> Void
    /// Le doigt déplace ou zoome la carte (`true`), puis elle s'arrête (`false`) : le chrome secondaire s'estompe
    /// entre les deux. Un cadrage posé par l'app ne compte pas.
    var onMotion: (Bool) -> Void = { _ in }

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
        map.register(UnifiedMapOriginZoneView.self, forAnnotationViewWithReuseIdentifier: UnifiedMapOriginZoneView.reuseIdentifier)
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

/// Un reconnaisseur de geste de la carte travaille : il a commencé, il suit le doigt, ou il vient de finir (l'élan).
nonisolated enum UnifiedMapCanvasMotion {
    static func isActive(_ state: UIGestureRecognizer.State) -> Bool {
        state == .began || state == .changed || state == .ended
    }
}

/// Une épingle de publication sur la carte : son type et son point, sans titre (donc sans auteur). Comme la nappe, elle
/// n'est isolée à aucun acteur : MapKit lit `coordinate` depuis ses propres files (regroupement), et elle ne porte que
/// des valeurs figées à la création.
nonisolated final class UnifiedMapPublicationAnnotation: NSObject, MKAnnotation {
    nonisolated deinit {}

    let publicationId: String
    let kind: PublicationKind
    let coordinate: CLLocationCoordinate2D
    /// Une VILLE d'origine : une zone nommée, jamais une épingle.
    let isOrigin: Bool
    let cityLabel: String?

    init(pin: UnifiedMapPublicationPin) {
        self.publicationId = pin.id
        self.kind = pin.kind
        self.coordinate = CLLocationCoordinate2D(latitude: pin.point.latitude, longitude: pin.point.longitude)
        self.isOrigin = pin.isOrigin
        self.cityLabel = pin.cityLabel
    }
}

/// Une épingle de zone sur la carte : le centre de sa cellule et le nombre de ses publications. Figée à la création,
/// comme l'épingle de publication.
nonisolated final class UnifiedMapZoneAnnotation: NSObject, MKAnnotation {
    nonisolated deinit {}

    let count: Int?
    let coordinate: CLLocationCoordinate2D

    init(pin: UnifiedMapZonePin) {
        self.count = pin.count
        self.coordinate = CLLocationCoordinate2D(latitude: pin.point.latitude, longitude: pin.point.longitude)
    }
}

/// Le centre d'un halo, en points de carte.
nonisolated struct UnifiedMapDensityHalo: Equatable, Sendable {
    let x: Double
    let y: Double
}

/// UNE NAPPE DE DENSITÉ : les cellules d'une même teinte, chacune un halo de même portée. La projection de la carte
/// est linéaire en longitude : la portée, comptée en degrés de longitude, vaut le même nombre de points partout.
///
/// N'EST ISOLÉE À AUCUN ACTEUR : VectorKit lit `boundingMapRect`, `coordinate` et `intersects(_:)` depuis ses files de
/// tuiles, hors du fil principal — surtout au dézoom, quand les tuiles se recalculent en masse. Héritant l'isolation
/// MainActor par défaut de la cible, chaque lecture passait par la vérification d'isolation de Swift, qui arrêtait
/// l'app (SIGTRAP `dispatch_assert_queue`, rapport MetricKit, build 1998, iOS 27.0.1). Tout ce qu'elle
/// expose est figé à la création.
nonisolated final class UnifiedMapDensityCloud: NSObject, MKOverlay {
    nonisolated deinit {}

    let tint: UnifiedMapDensityPalette.Tint
    let halos: [UnifiedMapDensityHalo]
    let reach: Double
    let coordinate: CLLocationCoordinate2D
    let boundingMapRect: MKMapRect

    init?(patch: UnifiedMapDensityPatch, cellSize: NearbyDensityCellSize) {
        let centres = patch.cells.map { cell in
            MKMapPoint(CLLocationCoordinate2D(latitude: cell.latitude, longitude: cell.longitude))
        }
        guard let first = centres.first else { return nil }
        let reach = MKMapSize.world.width / 360 * UnifiedMapDensityDiffusion.reachDegrees(cellDegrees: cellSize.degrees)
        let bounds = centres.reduce(MKMapRect(x: first.x, y: first.y, width: 0, height: 0)) { rect, centre in
            rect.union(MKMapRect(x: centre.x, y: centre.y, width: 0, height: 0))
        }.insetBy(dx: -reach, dy: -reach)
        self.tint = patch.tint
        self.halos = centres.map { UnifiedMapDensityHalo(x: $0.x, y: $0.y) }
        self.reach = reach
        self.boundingMapRect = bounds
        self.coordinate = MKMapPoint(x: bounds.midX, y: bounds.midY).coordinate
        super.init()
    }
}

/// Le dessin d'une nappe : un dégradé radial par halo, de la teinte du seau jusqu'à rien. MapKit appelle `draw` hors
/// du fil principal, tuile par tuile : tout ce qu'il lit est figé à la création. `MKOverlayRenderer` n'est isolé à
/// aucun acteur : sa sous-classe non plus, et elle ne reçoit que des valeurs.
nonisolated final class UnifiedMapDensityCloudRenderer: MKOverlayRenderer {
    nonisolated deinit {}

    private let halos: [UnifiedMapDensityHalo]
    private let reach: Double
    private let originX: Double
    private let originY: Double
    private let components: [CGFloat]
    private let locations: [CGFloat]

    init(overlay: MKOverlay, tint: UnifiedMapDensityPalette.Tint, halos: [UnifiedMapDensityHalo], reach: Double,
         originX: Double, originY: Double) {
        let stops = UnifiedMapDensityDiffusion.stops(alpha: tint.alpha)
        self.halos = halos
        self.reach = reach
        self.originX = originX
        self.originY = originY
        components = stops.flatMap { stop in
            [CGFloat(tint.red), CGFloat(tint.green), CGFloat(tint.blue), CGFloat(stop.alpha)]
        }
        locations = stops.map { CGFloat($0.location) }
        super.init(overlay: overlay)
    }

    override func draw(_ mapRect: MKMapRect, zoomScale: MKZoomScale, in context: CGContext) {
        guard let gradient = CGGradient(colorSpace: CGColorSpaceCreateDeviceRGB(), colorComponents: components,
                                        locations: locations, count: locations.count) else { return }
        let minX = mapRect.origin.x - reach, maxX = mapRect.origin.x + mapRect.size.width + reach
        let minY = mapRect.origin.y - reach, maxY = mapRect.origin.y + mapRect.size.height + reach
        for halo in halos where halo.x >= minX && halo.x <= maxX && halo.y >= minY && halo.y <= maxY {
            let centre = CGPoint(x: halo.x - originX, y: halo.y - originY)
            context.drawRadialGradient(gradient, startCenter: centre, startRadius: 0, endCenter: centre,
                                       endRadius: CGFloat(reach), options: [])
        }
    }
}

final class UnifiedMapCanvasCoordinator: NSObject, MKMapViewDelegate, UIGestureRecognizerDelegate {
    static let clusteringIdentifier = "unified-publication"
    /// Les zones de ville se regroupent entre elles, jamais avec les épingles précises.
    static let originClusteringIdentifier = "unified-origin"

    nonisolated deinit {}

    private var onViewport: ((LocationMapViewport) -> Void)?
    private var onFrameSettled: ((UnifiedMapFrame) -> Void)?
    private var onTouch: ((UnifiedMapCanvasTouch) -> Void)?
    private var onMotion: ((Bool) -> Void)?
    private var isMoving = false
    private var appliedPatches: [UnifiedMapDensityPatch] = []
    private var appliedCellSize: NearbyDensityCellSize?
    private var appliedPins: [UnifiedMapPublicationPin] = []
    private var appliedZonePins: [UnifiedMapZonePin] = []
    private var appliedStyle: UnifiedMapStyle?
    private var densityOpacity: Double = 1
    private var densityOverlays: [MKOverlay] = []
    private var haloOverlays: [MKCircle] = []
    /// Les halos des villes d'origine : une zone diffuse pleine, là où un lieu arrondi garde son trait tireté.
    private var originHalos: Set<ObjectIdentifier> = []
    /// La pose de la région est celle de `LocationMapCanvas` : même jeton, même première pose sans animation.
    private let camera = LocationMapCanvas.Coordinator(onViewport: { _ in })

    func apply(_ canvas: UnifiedMapCanvas, to map: MKMapView) {
        onViewport = canvas.onViewport
        onFrameSettled = canvas.onFrameSettled
        onTouch = canvas.onTouch
        onMotion = canvas.onMotion
        applyStyle(canvas.style, to: map)
        applyDensity(canvas.patches, cellSize: canvas.cellSize, to: map)
        applyOpacity(canvas.densityOpacity, to: map)
        applyPins(canvas.pins, zonePins: canvas.zonePins, to: map)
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
        map.removeOverlays(densityOverlays)
        densityOverlays = []
        guard let cellSize, !patches.isEmpty else { return }
        let overlays = patches.compactMap { UnifiedMapDensityCloud(patch: $0, cellSize: cellSize) }
        densityOverlays = overlays
        map.addOverlays(overlays, level: .aboveRoads)
    }

    private func applyOpacity(_ opacity: Double, to map: MKMapView) {
        guard opacity != densityOpacity else { return }
        densityOpacity = opacity
        densityOverlays.forEach { overlay in
            guard let renderer = map.renderer(for: overlay) else { return }
            renderer.alpha = CGFloat(opacity)
            renderer.setNeedsDisplay()
        }
    }

    func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
        if let halo = overlay as? MKCircle {
            return originHalos.contains(ObjectIdentifier(halo)) ? Self.originZoneRenderer(halo) : Self.haloRenderer(halo)
        }
        guard let cloud = overlay as? UnifiedMapDensityCloud else { return MKOverlayRenderer(overlay: overlay) }
        let renderer = UnifiedMapDensityCloudRenderer(
            overlay: cloud, tint: cloud.tint, halos: cloud.halos, reach: cloud.reach,
            originX: cloud.boundingMapRect.origin.x, originY: cloud.boundingMapRect.origin.y)
        renderer.alpha = CGFloat(densityOpacity)
        return renderer
    }

    // MARK: - Les épingles

    private func applyPins(_ pins: [UnifiedMapPublicationPin], zonePins: [UnifiedMapZonePin], to map: MKMapView) {
        guard pins != appliedPins || zonePins != appliedZonePins else { return }
        appliedPins = pins
        appliedZonePins = zonePins
        map.removeAnnotations(map.annotations)
        map.removeOverlays(haloOverlays)
        haloOverlays = []
        originHalos = []
        map.addAnnotations(zonePins.map { UnifiedMapZoneAnnotation(pin: $0) })
        guard !pins.isEmpty else { return }
        map.addAnnotations(pins.map { UnifiedMapPublicationAnnotation(pin: $0) })
        let halos = Self.halos(of: pins)
        haloOverlays = halos.map { $0.circle }
        originHalos = Set(halos.filter { $0.isOrigin }.map { ObjectIdentifier($0.circle) })
        map.addOverlays(haloOverlays, level: .aboveRoads)
    }

    /// Un cercle par point arrondi, par grain et par source : des épingles empilées partagent le leur.
    private static func halos(of pins: [UnifiedMapPublicationPin]) -> [(circle: MKCircle, isOrigin: Bool)] {
        let blurred = pins.compactMap { pin in
            pin.haloRadiusMeters.map { radius in
                HaloKey(latitude: pin.point.latitude, longitude: pin.point.longitude, radius: radius, isOrigin: pin.isOrigin)
            }
        }
        return Set(blurred).map { key in
            (MKCircle(center: CLLocationCoordinate2D(latitude: key.latitude, longitude: key.longitude),
                      radius: key.radius), key.isOrigin)
        }
    }

    nonisolated private struct HaloKey: Hashable {
        let latitude: Double
        let longitude: Double
        let radius: Double
        let isOrigin: Bool
    }

    /// Le cercle dit « quelque part là-dedans » : trait tireté, remplissage à peine perceptible.
    private static func haloRenderer(_ halo: MKCircle) -> MKCircleRenderer {
        let renderer = MKCircleRenderer(circle: halo)
        renderer.fillColor = UIColor(MeeshyColors.indigo500).withAlphaComponent(haloFillAlpha)
        renderer.strokeColor = UIColor(MeeshyColors.indigo500).withAlphaComponent(haloStrokeAlpha)
        renderer.lineWidth = 1
        renderer.lineDashPattern = [3, 3]
        return renderer
    }

    /// La zone d'une ville : un disque diffus, sans trait — « quelque part dans cette ville », jamais une adresse.
    private static func originZoneRenderer(_ halo: MKCircle) -> MKCircleRenderer {
        let renderer = MKCircleRenderer(circle: halo)
        renderer.fillColor = UIColor(MeeshyColors.indigo500).withAlphaComponent(originZoneFillAlpha)
        renderer.strokeColor = UIColor(MeeshyColors.indigo500).withAlphaComponent(originZoneStrokeAlpha)
        renderer.lineWidth = 2
        return renderer
    }

    private static let originZoneFillAlpha: CGFloat = 0.16
    private static let originZoneStrokeAlpha: CGFloat = 0.22
    private static let haloFillAlpha: CGFloat = 0.10
    private static let haloStrokeAlpha: CGFloat = 0.55

    func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
        if let cluster = annotation as? MKClusterAnnotation, let zone = Self.originZone(of: cluster) {
            let view = mapView.dequeueReusableAnnotationView(
                withIdentifier: UnifiedMapOriginZoneView.reuseIdentifier, for: annotation
            ) as? UnifiedMapOriginZoneView
            view?.configure(city: zone.city, count: zone.count)
            return view
        }
        if annotation is MKClusterAnnotation {
            let view = mapView.dequeueReusableAnnotationView(
                withIdentifier: MKMapViewDefaultClusterAnnotationViewReuseIdentifier, for: annotation
            ) as? MKMarkerAnnotationView
            view?.markerTintColor = UIColor(MeeshyColors.indigo700)
            return view
        }
        if let zone = annotation as? UnifiedMapZoneAnnotation {
            let view = mapView.dequeueReusableAnnotationView(
                withIdentifier: MKMapViewDefaultAnnotationViewReuseIdentifier, for: annotation
            ) as? MKMarkerAnnotationView
            view?.clusteringIdentifier = nil
            view?.markerTintColor = UIColor(MeeshyColors.indigo700)
            view?.glyphImage = zone.count == nil ? UIImage(systemName: "mappin") : nil
            view?.glyphText = zone.count.map(Self.countLabel)
            view?.displayPriority = .required
            return view
        }
        guard let publication = annotation as? UnifiedMapPublicationAnnotation else { return nil }
        if publication.isOrigin {
            let view = mapView.dequeueReusableAnnotationView(
                withIdentifier: UnifiedMapOriginZoneView.reuseIdentifier, for: annotation
            ) as? UnifiedMapOriginZoneView
            view?.clusteringIdentifier = Self.originClusteringIdentifier
            view?.configure(city: publication.cityLabel, count: 1)
            return view
        }
        let view = mapView.dequeueReusableAnnotationView(
            withIdentifier: MKMapViewDefaultAnnotationViewReuseIdentifier, for: annotation
        ) as? MKMarkerAnnotationView
        view?.clusteringIdentifier = Self.clusteringIdentifier
        view?.glyphText = nil
        view?.markerTintColor = UIColor(UnifiedMapKindChip.color(of: publication.kind))
        view?.glyphImage = UIImage(systemName: UnifiedMapKindChip.symbol(of: publication.kind))
        view?.displayPriority = .defaultHigh
        return view
    }

    func mapView(_ mapView: MKMapView, didSelect view: MKAnnotationView) {
        if let cluster = view.annotation as? MKClusterAnnotation {
            mapView.deselectAnnotation(cluster, animated: false)
            touched(cluster, on: mapView)
            return
        }
        if let zone = view.annotation as? UnifiedMapZoneAnnotation {
            mapView.deselectAnnotation(zone, animated: false)
            onTouch?(.zone(UnifiedMapPoint(latitude: zone.coordinate.latitude, longitude: zone.coordinate.longitude)))
            return
        }
        guard let publication = view.annotation as? UnifiedMapPublicationAnnotation else { return }
        mapView.deselectAnnotation(publication, animated: false)
        onTouch?(.publication(id: publication.publicationId))
    }

    /// Une pastille faite des seules zones de ville : son nom et son nombre ; `nil` dès qu'une épingle précise s'y mêle.
    private static func originZone(of cluster: MKClusterAnnotation) -> (city: String?, count: Int)? {
        let members = cluster.memberAnnotations.compactMap { $0 as? UnifiedMapPublicationAnnotation }
        guard !members.isEmpty, members.count == cluster.memberAnnotations.count, members.allSatisfy(\.isOrigin) else {
            return nil
        }
        return (members.lazy.compactMap(\.cityLabel).first, members.count)
    }

    /// Le nombre d'une zone, abrégé au-delà de 999 pour tenir dans l'épingle.
    nonisolated static func countLabel(_ count: Int) -> String {
        count < 1000 ? String(count) : "\(count / 1000)k+"
    }

    /// Une pastille s'écarte au zoom, sauf si ses épingles partagent un même point : elle rend alors la main, avec
    /// leurs identifiants.
    private func touched(_ cluster: MKClusterAnnotation, on mapView: MKMapView) {
        let members = cluster.memberAnnotations.compactMap { $0 as? UnifiedMapPublicationAnnotation }
        let points = members.map { UnifiedMapPoint(latitude: $0.coordinate.latitude, longitude: $0.coordinate.longitude) }
        guard UnifiedMapPublicationPins.areStacked(points) else {
            mapView.showAnnotations(cluster.memberAnnotations, animated: true)
            return
        }
        onTouch?(.stack(ids: members.map(\.publicationId)))
    }

    // MARK: - Le cadre

    func mapViewDidFinishLoadingMap(_ mapView: MKMapView) {
        publish(mapView)
    }

    func mapViewDidChangeVisibleRegion(_ mapView: MKMapView) {
        publish(mapView)
    }

    func mapView(_ mapView: MKMapView, regionWillChangeAnimated animated: Bool) {
        guard Self.isDrivenByTouch(mapView) else { return }
        setMoving(true)
    }

    func mapView(_ mapView: MKMapView, regionDidChangeAnimated animated: Bool) {
        setMoving(false)
        guard let viewport = publish(mapView) else { return }
        onFrameSettled?(UnifiedMapFrame(viewport: viewport))
    }

    private func setMoving(_ moving: Bool) {
        guard moving != isMoving else { return }
        isMoving = moving
        onMotion?(moving)
    }

    /// Un geste de la carte est en cours : ses reconnaisseurs vivent sur sa première sous-vue.
    private static func isDrivenByTouch(_ map: MKMapView) -> Bool {
        let recognizers = map.subviews.first?.gestureRecognizers ?? []
        return recognizers.contains { UnifiedMapCanvasMotion.isActive($0.state) }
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
