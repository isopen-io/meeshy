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
    @Published private(set) var myPosition: UnifiedMapPoint?
    /// L'accès à la position est refusé : le bouton « ma position » le dit au lieu de redemander.
    @Published private(set) var isLocationRefused = false
    @Published private(set) var isOffline: Bool
    @Published private(set) var peopleState: LoadState = .idle
    @Published private(set) var publicationsState: LoadState = .idle

    let people: SharedLocationsMapViewModel

    private let density: UnifiedMapDensityLoader
    private let location: NearbyLocationProviding
    private let network: NetworkMonitorProviding
    private let preferences: UnifiedMapPreferenceStoring
    private var frame: UnifiedMapFrame?
    private var pins: [SharedLocationPin] = []
    private var selectionWasSeen = false
    private var peopleAreSettled = false
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(
        entry: UnifiedMapEntry,
        people: SharedLocationsMapViewModel,
        density: UnifiedMapDensityLoader,
        location: NearbyLocationProviding,
        network: NetworkMonitorProviding,
        preferences: UnifiedMapPreferenceStoring = UnifiedMapDefaultsPreferences()
    ) {
        self.people = people
        self.density = density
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

    // MARK: - Gestes

    /// Ce qu'on touche choisit le focus ; toucher une personne (sur la carte ou dans le rail) la choisit.
    func touched(_ touch: UnifiedMapTouch, personId: String? = nil) {
        focus = focus.after(touch)
        guard let personId, touch == .person || touch == .rail else { return }
        select(personId)
    }

    /// Le balayage de la fiche : la personne voisine dans l'ordre du rail ; en bout de rail, la fiche résiste.
    func step(_ direction: UnifiedMapRail.Direction) {
        guard let neighbor = UnifiedMapRail.neighbor(of: selectedPersonId, in: rail, direction: direction) else { return }
        select(neighbor)
    }

    func cyclePublicationMode() {
        publicationMode = publicationMode.next
        preferences.publicationMode = publicationMode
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
        guard !isOffline else { return }
        people.regionChanged(frame.bounds)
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
        case .publications: await density.reload(isOffline: isOffline)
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

    private func select(_ personId: String) {
        selectedPersonId = personId
        selectionWasSeen = pins.contains { $0.id == personId }
    }

    /// La personne choisie s'efface quand son partage FINIT — vue puis disparue, ou absente du premier relevé abouti.
    /// Sur un magasin encore froid, la personne d'entrée (notification, « Voir sur la carte ») attend ce relevé.
    private func reconcileSelection() {
        guard let selected = selectedPersonId else { return }
        guard !pins.contains(where: { $0.id == selected }) else {
            selectionWasSeen = true
            return
        }
        guard selectionWasSeen || peopleAreSettled else { return }
        selectedPersonId = nil
        selectionWasSeen = false
    }
}
