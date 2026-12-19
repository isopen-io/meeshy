import Combine
import CoreLocation
import Foundation
import MeeshySDK

/// LE MODÈLE DE LA CARTE UNIFIÉE (#21324, planche `docs/product/carte-unifiee-vue-finale.html`).
///
/// Il COMPOSE deux sources et n'en double aucune : les personnes viennent de `SharedLocationsMapViewModel` (les vues
/// l'observent directement par `people`), la densité de `UnifiedMapDensityLoader`. Lui tient ce qui est propre à la
/// carte unifiée : le focus (le toucher choisit, sans interrupteur), la personne choisie et l'ordre du rail, le fond
/// et l'affichage retenus, les types allumés, ma position si elle est déjà accordée, et l'état de chaque couche.
///
/// - Aucune position n'est rendue plus fine que servie, et la densité n'est jamais filtrée par cercle ici.
/// - Ma position ne se DEMANDE jamais à l'ouverture : seul `locateMe()` (le bouton) sollicite l'autorisation.
/// - Une couche en échec n'emporte pas l'autre : `peopleState` et `publicationsState` vivent séparément. Leur
///   `.error` porte le code de la couche (`UnifiedMapLayer.rawValue`), la phrase est à l'écran.
@MainActor
final class UnifiedMapViewModel: ObservableObject {

    @Published private(set) var focus: UnifiedMapFocus
    @Published private(set) var selectedPersonId: String?
    /// Les personnes localisées, dans l'ordre du rail.
    @Published private(set) var rail: [String] = []
    @Published private(set) var publicationMode: UnifiedMapPublicationMode
    @Published private(set) var style: UnifiedMapStyle
    @Published private(set) var enabledKinds = Set(PublicationKind.allCases)
    @Published private(set) var cells: [UnifiedMapDensityCell] = []
    /// La maille des cellules peintes (jamais celle du cadre demandé) ; `nil` tant que rien n'est peint.
    @Published private(set) var cellSize: NearbyDensityCellSize?
    /// Les publications servies pour le cadre, quand les épingles se montrent ; vide sinon.
    @Published private(set) var framePublications: [NearbyPost] = []
    /// La zone touchée, dont la feuille est ouverte.
    @Published private(set) var zone: UnifiedMapZone?
    @Published private(set) var zoneState: LoadState = .idle
    @Published private(set) var myPosition: UnifiedMapPoint?
    /// L'accès à la position est refusé : le bouton « ma position » le dit au lieu de redemander.
    @Published private(set) var isLocationRefused = false
    /// Où en est l'accès à ma position, pour ma carte de configuration (#22199). Relu à chaque publication du modèle :
    /// ma position et le refus en sont, et ce sont eux qui le font changer.
    var selfAccess: UnifiedMapSelfAccess {
        UnifiedMapSelfAccess.make(status: location.authorizationStatus, hasPosition: myPosition != nil)
    }
    @Published private(set) var isOffline: Bool
    @Published private(set) var peopleState: LoadState = .idle
    /// Le cadre vers lequel la carte vole quand une personne est choisie : elle, et moi si ma position est connue.
    /// Son jeton change à chaque choix, même répété (la carte a pu être déplacée entre-temps).
    @Published private(set) var peopleFocus: LocationMapFocus?
    @Published private(set) var publicationsState: LoadState = .idle

    let people: SharedLocationsMapViewModel

    private let density: UnifiedMapDensityLoader
    private let publications: UnifiedMapPublicationsLoader
    private let zoneLoader: UnifiedMapPublicationsLoader
    @Published private var servedZonePublications: [NearbyPost] = []
    private var zoneTask: Task<Void, Never>?
    private let location: NearbyLocationProviding
    private let network: NetworkMonitorProviding
    private let preferences: UnifiedMapPreferenceStoring
    @Published private var frame: UnifiedMapFrame?
    private var pins: [SharedLocationPin] = []
    private var selectionWasSeen = false
    private var peopleAreSettled = false
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(
        entry: UnifiedMapEntry,
        people: SharedLocationsMapViewModel,
        density: UnifiedMapDensityLoader,
        publications: UnifiedMapPublicationsLoader,
        zonePublications: UnifiedMapPublicationsLoader,
        location: NearbyLocationProviding,
        network: NetworkMonitorProviding,
        preferences: UnifiedMapPreferenceStoring = UnifiedMapDefaultsPreferences()
    ) {
        self.people = people
        self.density = density
        self.publications = publications
        self.zoneLoader = zonePublications
        self.location = location
        self.network = network
        self.preferences = preferences
        self.focus = entry.focus
        self.selectedPersonId = entry.selectedPersonId
        self.publicationMode = preferences.publicationMode
        self.style = preferences.style
        self.isOffline = !network.isOnline
        observeSources()
        observeNetwork()
    }

    /// Le compte le plus haut parmi les cellules, sur les types allumés. Une cellule masquée n'y compte jamais.
    var peak: Int {
        UnifiedMapDensity.peak(cells, enabled: enabledKinds)
    }

    /// Les épingles une à une se montrent : hors du mode liste, sur une vue assez serrée pour les montrer toutes.
    var showsPins: Bool {
        guard let frame else { return false }
        return UnifiedMapPublicationPins.showsPins(mode: publicationMode, radiusKm: frame.radiusKm)
    }

    /// La nappe de densité se montre hors du mode épingles, qui pose ses épingles à toute échelle.
    var showsDensity: Bool {
        guard let frame else { return true }
        return UnifiedMapPublicationPins.showsDensity(mode: publicationMode, radiusKm: frame.radiusKm)
    }

    /// Les publications que la liste lit, de la plus proche du centre de la vue à la plus éloignée, pour les types
    /// allumés ; vide hors du mode liste.
    var listPublications: [NearbyPost] {
        guard publicationMode == .list, let center = frame?.center else { return [] }
        return framePublications
            .compactMap { served in
                UnifiedMapPublicationPin(served).flatMap { pin -> (NearbyPost, Double)? in
                    guard enabledKinds.contains(pin.kind) else { return nil }
                    let meters = LocationMapRules.distanceMeters(
                        fromLatitude: center.latitude, fromLongitude: center.longitude,
                        toLatitude: pin.point.latitude, toLongitude: pin.point.longitude)
                    return (served, meters)
                }
            }
            .sorted { $0.1 < $1.1 }
            .map(\.0)
    }

    /// Les calques de densité, par seau de teinte ; vide quand les épingles la remplacent.
    var densityPatches: [UnifiedMapDensityPatch] {
        showsDensity ? UnifiedMapDensityLayout.patches(cells, enabled: enabledKinds, peak: peak) : []
    }

    /// Les zones qui s'ouvrent, de la plus fournie à la moins fournie : la liste lue à la place de la carte.
    var zones: [UnifiedMapZone] {
        cellSize.map { UnifiedMapZoneSheetModel.zones(cells, cellSize: $0, enabled: enabledKinds) } ?? []
    }

    /// Les épingles du cadre, pour les types allumés ; vide quand elles cèdent aux épingles de zone ou à la liste.
    var publicationPins: [UnifiedMapPublicationPin] {
        showsPins ? UnifiedMapPublicationPins.shown(framePublications, enabled: enabledKinds) : []
    }

    /// Une épingle par zone, avec son nombre : le mode épingles sur une vue large (#21599).
    var zonePins: [UnifiedMapZonePin] {
        guard let frame, UnifiedMapPublicationPins.showsZonePins(mode: publicationMode, radiusKm: frame.radiusKm) else {
            return []
        }
        return UnifiedMapZonePin.shown(cells, enabled: enabledKinds)
    }

    /// Les publications de la zone ouverte : celles qui tombent dans sa cellule, pour les types allumés.
    var zonePublications: [NearbyPost] {
        guard let zone else { return [] }
        return UnifiedMapZoneSheetModel.publications(servedZonePublications, in: zone, enabled: enabledKinds)
    }

    // MARK: - Gestes

    /// Un toucher sur le fond de carte : une zone qui s'ouvre l'ouvre et passe côté publications ; ailleurs (vide,
    /// zone sous le seuil, type éteint), rien ne s'ouvre et le focus reste.
    func touchedMap(at point: UnifiedMapPoint) {
        guard showsDensity, let cellSize,
              let cell = UnifiedMapDensityLayout.hit(point, cells: cells, cellSize: cellSize, enabled: enabledKinds)
        else {
            touched(.emptyMap)
            deselect()
            return
        }
        openZone(UnifiedMapZone(cell: cell, cellSize: cellSize))
    }

    /// Une épingle de zone : sa zone s'ouvre et liste ses publications.
    func touchedZonePin(at point: UnifiedMapPoint) {
        guard let cellSize,
              let cell = UnifiedMapDensityLayout.hit(point, cells: cells, cellSize: cellSize, enabled: enabledKinds)
        else { return }
        openZone(UnifiedMapZone(cell: cell, cellSize: cellSize))
    }

    /// Une pastille d'épingles empilées sur un même point : leur zone s'ouvre et les liste. Des épingles que la carte
    /// ne montre pas n'ouvrent rien.
    func touchedCluster(ids: [String]) {
        let stacked = publicationPins.filter { ids.contains($0.id) }
        guard let zone = UnifiedMapZone.around(stacked) else { return }
        openZone(zone)
    }

    /// Ouvre la feuille d'une zone (toucher, épingle de zone, ou liste des zones), et liste ses publications.
    func openZone(_ zone: UnifiedMapZone) {
        touched(.denseZone)
        self.zone = zone
        zoneTask?.cancel()
        zoneLoader.clear()
        servedZonePublications = []
        let offline = isOffline
        zoneTask = Task { [weak self] in
            await self?.zoneLoader.load(zone.frame, isOffline: offline)
        }
    }

    func closedZone() {
        zoneTask?.cancel()
        zoneTask = nil
        zone = nil
        servedZonePublications = []
        zoneLoader.clear()
    }

    /// Ce qu'on touche choisit le focus ; toucher une personne (sur la carte ou dans le rail) la choisit.
    func touched(_ touch: UnifiedMapTouch, personId: String? = nil) {
        focus = focus.after(touch)
        guard let personId, touch == .person || touch == .rail else { return }
        select(personId)
    }

    /// Toucher la carte à vide ou tirer les fiches vers le bas : plus personne n'est choisi, le focus reste.
    func deselect() {
        selectedPersonId = nil
        selectionWasSeen = false
    }

    /// La fiche d'une personne arrêtée au centre de la rangée (#24116) : elle est choisie, et la carte vient SUR elle,
    /// seule, en ressort — d'une fiche à l'autre, la carte passe d'une personne à la suivante.
    func swiped(to personId: String) {
        focus = focus.after(.rail)
        select(personId, framing: .onHer)
    }

    /// Le balayage de la fiche : la personne voisine dans l'ordre du rail ; en bout de rail, la fiche résiste.
    func step(_ direction: UnifiedMapRail.Direction) {
        guard let neighbor = UnifiedMapRail.neighbor(of: selectedPersonId, in: rail, direction: direction) else { return }
        select(neighbor)
    }

    /// Le bouton d'affichage est un toucher côté publications : le focus y passe, la personne choisie reste choisie.
    func cyclePublicationMode() {
        focus = .publications
        publicationMode = publicationMode.next
        preferences.publicationMode = publicationMode
        refreshFramePublications()
    }

    /// ⌘1, ⌘2, ⌘3 (#22642) : l'affichage choisi au clavier, comme le bouton le fait tourner.
    func choosePublicationMode(_ mode: UnifiedMapPublicationMode) {
        focus = .publications
        publicationMode = mode
        preferences.publicationMode = mode
        refreshFramePublications()
    }

    func cycleStyle() {
        style = style.next
        preferences.style = style
    }

    /// Allume ou éteint un type. Le dernier type allumé le reste : une couche sans aucun type ne montre rien.
    func toggle(_ kind: PublicationKind) {
        guard enabledKinds.contains(kind) else {
            enabledKinds.insert(kind)
            return
        }
        guard enabledKinds.count > 1 else { return }
        enabledKinds.remove(kind)
    }

    /// Le cadre visible a bougé : la densité et les positions de ce cadre, chacune après son calme.
    func frameChanged(_ frame: UnifiedMapFrame) {
        self.frame = frame
        density.frameChanged(frame, isOffline: isOffline)
        refreshFramePublications()
        guard !isOffline else { return }
        people.regionChanged(frame.bounds)
    }

    /// Les publications du cadre se demandent en mode liste à toute échelle, ailleurs sur une vue assez serrée.
    private func refreshFramePublications() {
        guard let frame,
              UnifiedMapPublicationPins.loadsPublications(mode: publicationMode, radiusKm: frame.radiusKm) else {
            publications.clear()
            return
        }
        publications.frameChanged(frame, isOffline: isOffline)
    }

    // MARK: - Cycle de vie

    /// À l'ouverture : ma position si elle est déjà accordée (jamais de demande) ET le monde des positions, ensemble :
    /// un relevé GPS qui tarde ne retient pas le rattrapage.
    func appeared() async {
        async let position: Void = refreshMyPosition()
        await loadPeople()
        await position
    }

    /// Le bouton « ma position » : le seul endroit qui sollicite l'autorisation.
    func locateMe() async {
        if location.authorizationStatus == .notDetermined {
            location.requestAuthorization()
        }
        guard Self.isAuthorized(location.authorizationStatus) || location.authorizationStatus == .notDetermined else {
            isLocationRefused = true
            return
        }
        let coordinate = await location.currentCoordinate()
        isLocationRefused = !Self.isAuthorized(location.authorizationStatus)
        publish(coordinate)
    }

    func retry(_ layer: UnifiedMapLayer) async {
        switch layer {
        case .people: await loadPeople()
        case .publications:
            await density.reload(isOffline: isOffline)
            refreshFramePublications()
        }
    }

    // MARK: - Sources

    private func observeSources() {
        people.$pins
            .sink { [weak self] pins in self?.peopleChanged(pins) }
            .store(in: &cancellables)
        density.$grid
            .sink { [weak self] grid in self?.painted(grid) }
            .store(in: &cancellables)
        density.$state
            .sink { [weak self] state in self?.publicationsState = state }
            .store(in: &cancellables)
        publications.$posts
            .sink { [weak self] posts in self?.framePublications = posts }
            .store(in: &cancellables)
        zoneLoader.$posts
            .sink { [weak self] posts in self?.servedZonePublications = posts }
            .store(in: &cancellables)
        zoneLoader.$state
            .sink { [weak self] state in self?.zoneState = state }
            .store(in: &cancellables)
    }

    /// `isOfflinePublisher` livre hors du main : le saut précède le relais, sinon l'entrée dans cette classe trappe.
    private func observeNetwork() {
        network.isOfflinePublisher
            .receive(on: DispatchQueue.main)
            .relay(through: OrderedEventLane()) { [weak self] offline in
                await self?.applyReachability(offline: offline)
            }
            .store(in: &cancellables)
    }

    private func painted(_ grid: UnifiedMapDensityGrid?) {
        cells = grid?.cells ?? []
        cellSize = grid?.cellSize
    }

    /// Seule une TRANSITION agit : le moniteur redit l'état courant à l'abonnement, et le rejouer doublerait le
    /// rattrapage et la densité de l'ouverture.
    private func applyReachability(offline: Bool) async {
        guard offline != isOffline else { return }
        isOffline = offline
        guard !offline else { return }
        await density.reload(isOffline: false)
        refreshFramePublications()
        guard peopleState != .loaded else { return }
        await loadPeople()
    }

    private func loadPeople() async {
        guard !isOffline else {
            peopleState = .offline
            return
        }
        peopleState = pins.isEmpty ? .loading : .cachedStale
        let reached = await people.appeared()
        peopleState = reached ? .loaded : .error(UnifiedMapLayer.people.rawValue)
        guard reached else { return }
        peopleAreSettled = true
        reconcileSelection()
    }

    private func refreshMyPosition() async {
        guard Self.isAuthorized(location.authorizationStatus) else { return }
        publish(await location.currentCoordinate())
    }

    private func publish(_ coordinate: CLLocationCoordinate2D?) {
        guard let coordinate else { return }
        myPosition = UnifiedMapPoint(latitude: coordinate.latitude, longitude: coordinate.longitude)
        arrangeRail()
    }

    private static func isAuthorized(_ status: CLAuthorizationStatus) -> Bool {
        status == .authorizedWhenInUse || status == .authorizedAlways
    }

    // MARK: - Rail et sélection

    private func peopleChanged(_ pins: [SharedLocationPin]) {
        self.pins = pins
        arrangeRail()
        reconcileSelection()
    }

    private func arrangeRail() {
        let me = myPosition
        let placements = pins.map { pin in
            NearbyPlacement(id: pin.id, circle: pin.circle, distanceMeters: me.map { me in
                LocationMapRules.distanceMeters(fromLatitude: me.latitude, fromLongitude: me.longitude,
                                                toLatitude: pin.latitude, toLongitude: pin.longitude)
            })
        }
        let names = Dictionary(pins.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
        let arranged = UnifiedMapRail.order(placements, names: names)
        guard arranged != rail else { return }
        rail = arranged
    }

    private func select(_ personId: String, framing: UnifiedMapPersonFraming = .withMe) {
        selectedPersonId = personId
        selectionWasSeen = pins.contains { $0.id == personId }
        fly(to: personId, framing: framing)
    }

    /// Cadre la personne et moi ; ou, au balayage des fiches, elle seule et en ressort. Une personne sans position
    /// servie ne déplace pas la carte.
    private func fly(to personId: String, framing: UnifiedMapPersonFraming = .withMe) {
        guard let pin = pins.first(where: { $0.id == personId }) else { return }
        let region: LocationMapRegion?
        switch framing {
        case .withMe:
            let mine: LocationMapSpot? = myPosition.map { (latitude: $0.latitude, longitude: $0.longitude, radiusMeters: 0) }
            let hers: LocationMapSpot = (latitude: pin.latitude, longitude: pin.longitude, radiusMeters: pin.radiusMeters)
            region = LocationMapRegion.fitting([hers] + [mine].compactMap { $0 }, margin: Self.personFocusMargin)
        case .onHer:
            let hers: LocationMapSpot = (latitude: pin.latitude, longitude: pin.longitude,
                                         radiusMeters: max(pin.radiusMeters, UnifiedMapCamera.aroundRadiusMeters))
            region = LocationMapRegion.fitting([hers], margin: 1)
        }
        guard let region else { return }
        peopleFocus = LocationMapFocus(region: region, token: (peopleFocus?.token ?? 0) + 1,
                                       springs: framing == .onHer)
    }

    private static let personFocusMargin = 1.8

    /// La personne choisie s'efface quand son partage FINIT — vue puis disparue, ou absente du premier relevé abouti.
    /// Sur un magasin encore froid, la personne d'entrée (notification, « Voir sur la carte ») attend ce relevé.
    private func reconcileSelection() {
        guard let selected = selectedPersonId else { return }
        guard !pins.contains(where: { $0.id == selected }) else {
            let arrives = !selectionWasSeen
            selectionWasSeen = true
            if arrives { fly(to: selected) }
            return
        }
        guard selectionWasSeen || peopleAreSettled else { return }
        selectedPersonId = nil
        selectionWasSeen = false
    }
}

/// Ce qu'un vol vers une personne montre : elle et moi (rail, épingle, entrée), ou elle seule (balayage des fiches).
nonisolated enum UnifiedMapPersonFraming: Equatable, Sendable {
    case withMe, onHer
}
