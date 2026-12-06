import Foundation
import Combine
import CoreLocation
import MeeshySDK
import os

// MARK: - ViewModel

/// L'état de l'écran « À proximité » (spec du 2026-08-02 §4).
///
/// Trois principes Instant App y sont tenus, et chacun est vérifiable :
///
/// - **Cache-first** : les résultats connus sont publiés AVANT le moindre
///   appel réseau. Le squelette n'apparaît qu'au démarrage à froid, quand il
///   n'y a réellement rien.
/// - **Stale-while-revalidate** : les quatre cas de `CacheResult` sont
///   traités séparément ; `.value` n'est jamais lu (il écraserait le signal de
///   fraîcheur).
/// - **Dégradation hors ligne** : la lecture est toujours servie depuis le
///   cache, et l'absence de réseau se DIT au lieu de vider la carte.
///
/// Ce qui n'est délibérément PAS fait : aucune mise à jour optimiste en
/// lecture. Un jeu de résultats à proximité est calculé par le serveur
/// (`$geoNear` + distances) ; le deviner localement afficherait des voisins
/// faux. Mieux vaut le dire que d'inventer une optimisation qui mentirait.
@MainActor
final class NearbyDiscoveryViewModel: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}

    /// Rayon de départ. Assez large pour qu'une ville dense rende quelque
    /// chose, assez étroit pour que « à proximité » veuille encore dire
    /// quelque chose.
    static let defaultRadiusKm: Double = 25
    /// Les rayons offerts. Bornés : le gateway rejette au-delà de 20 000 km,
    /// et un curseur libre n'apporterait rien qu'une chance de 400.
    static let offeredRadiiKm: [Double] = [5, 25, 100, 500]

    private static let pageLimit = 30

    /// **La SECTION courante (switch du haut).** Discover ne se pose que si le
    /// rôle le permet ; changer de section ramène le sous-mode au premier
    /// offert par la nouvelle section (jamais un mode d'une autre section).
    @Published var section: NearbyDiscoverySection = .nearby {
        didSet {
            if section == .discover, !canDiscover { section = .nearby; return }
            if !section.modes.contains(mode) { mode = section.modes.first ?? .density }
        }
    }
    /// Le sous-mode courant, TOUJOURS dans `section.modes`.
    @Published var mode: NearbyDiscoveryMode = .density
    @Published private(set) var posts: [FeedPost] = []
    /// **Discover** : les publications du fil qui portent un lieu affiché,
    /// servies depuis le cache `main-feed` — la source même de l'ancienne
    /// carte du header. Jamais lues pour un rôle non autorisé.
    @Published private(set) var discoverPosts: [FeedPost] = []
    /// Le rôle du lecteur tranche UNE fois, à la construction.
    let canDiscover: Bool

    static let discoverSourceKey = "main-feed"

    /// Les SECTIONS offertes — le SEUL site où le rôle décide si Discover
    /// existe. Nearby pour tous ; Discover pour le staff.
    var availableSections: [NearbyDiscoverySection] {
        canDiscover ? NearbyDiscoverySection.allCases : [.nearby]
    }

    /// Les sous-modes de la section courante (pour le picker contextuel).
    var availableModes: [NearbyDiscoveryMode] { section.modes }

    /// L'écran vide du mode Discover, distinct des raisons de proximité : une
    /// position refusée n'empêche pas de voir le fil sur la carte.
    var discoverEmptyReason: NearbyEmptyReason? {
        guard canDiscover, section == .discover, discoverPosts.isEmpty else { return nil }
        return .nothingOnTheMap
    }
    @Published private(set) var cells: [NearbyDensityCell] = []
    @Published private(set) var center: CLLocationCoordinate2D?
    @Published private(set) var radiusKm: Double = NearbyDiscoveryViewModel.defaultRadiusKm
    @Published private(set) var emptyReason: NearbyEmptyReason?
    /// `true` tant qu'aucune donnée — cache comprise — n'a été posée. C'est le
    /// SEUL état qui autorise un squelette.
    @Published private(set) var isColdStart = true
    /// Une revalidation silencieuse est en cours par-dessus des données déjà
    /// affichées. Rend une pastille discrète, jamais un voile.
    @Published private(set) var isRevalidating = false
    @Published private(set) var isOffline = false
    /// Âge des données servies depuis le cache, en secondes. `nil` quand elles
    /// viennent du réseau.
    @Published private(set) var cacheAge: TimeInterval?

    private let service: NearbyDiscoveryServiceProviding
    private let location: NearbyLocationProviding
    private let network: NetworkMonitorProviding
    private let cache: NearbyPostCaching
    private let languageProvider: LanguageProviding

    private var distancesByPostId: [String: Double] = [:]
    /// Le point CONSENTI de chaque publication, par identifiant — jamais son
    /// badge. Rempli depuis la réponse réseau, vidé quand l'écran est servi
    /// depuis le cache : le grain d'une publication ne se devine pas.
    private var placementsByPostId: [String: NearbyMapPin.Placement] = [:]
    /// Densité par clé de cache, pour la SESSION seulement.
    ///
    /// Elle n'est pas persistée, et c'est assumé : un comptage par cellule
    /// n'est qu'un agrégat, il se refait en une requête, et le persister
    /// aurait demandé un magasin de plus. Hors ligne, la carte retombe sur les
    /// pins du cache et le dit — jamais une carte vide.
    private var densityByKey: [String: [NearbyDensityCell]] = [:]
    private var nextOffset: Int?
    private var isLoading = false
    /// La demande de rechargement arrivée PENDANT un chargement, à rejouer.
    ///
    /// Le garde `!isLoading` protégeait d'un double appel réseau, mais il
    /// JETAIT la demande — alors que `setRadius` et `recenter` avaient déjà
    /// muté l'état publié. La barre de rayon s'allumait sur 100 km pendant que
    /// les données restaient celles de 25, définitivement : aucun geste des
    /// surfaces carte ne pouvait rattraper l'écart.
    private var pendingForceRefresh: Bool?
    private var cancellables = Set<AnyCancellable>()

    private static let log = MeeshyLog.logger(.nearby)

    init(
        initialCoordinate: CLLocationCoordinate2D? = nil,
        service: NearbyDiscoveryServiceProviding = NearbyDiscoveryService.shared,
        location: NearbyLocationProviding = NearbyLocationProvider.shared,
        network: NetworkMonitorProviding = NetworkMonitor.shared,
        cache: NearbyPostCaching = NearbyFeedPostCache(),
        languageProvider: LanguageProviding = AuthManagerLanguageProvider(),
        viewerRole: String? = AuthManager.shared.currentUser?.role
    ) {
        self.service = service
        self.location = location
        self.network = network
        self.cache = cache
        self.languageProvider = languageProvider
        self.canDiscover = NearbyDiscoverAccess.isAllowed(role: viewerRole)
        // La coordonnée d'entrée n'est qu'une GRAINE — voir `resolveCenter`.
        self.center = initialCoordinate
        self.isOffline = !network.isOnline
        observeNetwork()
    }

    /// La moitié « revalidate » du Stale-While-Revalidate : sans déclencheur,
    /// le retour du réseau ne relançait RIEN, et les surfaces carte n'offrent
    /// aucun tirer-pour-rafraîchir. L'écran restait sur ses dernières données
    /// et sur son bandeau hors ligne jusqu'à ce qu'on le quitte.
    ///
    /// **Le saut sur le main n'est pas décoratif.** `isOfflinePublisher`
    /// débounce sur `DispatchQueue.global(qos: .utility)` et LIVRE sur cette
    /// file ; la fermeture du `sink` appartient à une classe `@MainActor`, et
    /// le runtime vérifie l'exécuteur à son entrée. Sans `receive(on:)`, la
    /// première transition réseau après l'ouverture de l'écran trappait
    /// (`SIGTRAP`, `_dispatch_assert_queue_fail`) — le crash « Find nearby »
    /// quelques secondes après le tap. Même forme que
    /// `SyncPillViewModel`, l'autre abonné de ce publisher.
    private func observeNetwork() {
        network.isOfflinePublisher
            .receive(on: DispatchQueue.main)
            .relay(through: OrderedEventLane()) { [weak self] offline in
                await self?.applyReachability(offline: offline)
            }
            .store(in: &cancellables)
    }

    private func applyReachability(offline: Bool) async {
        isOffline = offline
        guard !offline else { return }
        await load()
    }

    // MARK: - Lecture

    func distanceMeters(for postId: String) -> Double? {
        distancesByPostId[postId]
    }

    /// **Les pins de la carte, plantés sur le point CONSENTI.**
    ///
    /// `Post.geoPoint` d'abord — la coordonnée quantifiée au grain que
    /// l'auteur a choisi, celle-là même depuis laquelle le serveur a mesuré la
    /// distance affichée à côté. Planter le badge (`post.location`) à sa place
    /// situait au mètre près quelqu'un qui avait choisi « Région », et faisait
    /// dire deux choses différentes au même écran.
    ///
    /// Le badge ne sert de repli que pour une publication servie depuis le
    /// CACHE, où le point consenti n'a pas été retenu : c'est alors le lieu
    /// que la publication affiche déjà publiquement, et le seul point
    /// disponible — l'alternative étant une carte vide. Aucun cercle n'y est
    /// dessiné, faute de grain connu.
    var mappablePins: [NearbyMapPin] {
        posts.compactMap { post in
            if let placement = placementsByPostId[post.id] {
                return NearbyMapPin(
                    post: post,
                    latitude: placement.latitude,
                    longitude: placement.longitude,
                    precision: placement.precision,
                    originCity: placement.originCity
                )
            }
            guard let badge = post.location else { return nil }
            return NearbyMapPin(
                post: post,
                latitude: badge.latitude,
                longitude: badge.longitude,
                precision: nil
            )
        }
    }

    var hasContent: Bool {
        !posts.isEmpty || !cells.isEmpty
    }

    var hottestCellCount: Int {
        cells.map(\.count).max() ?? 0
    }

    var cellSize: NearbyDensityCellSize {
        NearbyDensityCellSize.forRadius(kilometers: radiusKm)
    }

    /// **Ce que la carte dessine — et pourquoi elle n'est JAMAIS vide.**
    ///
    /// En densité, les cellules remplacent les points : un pin par publication
    /// par-dessus une carte de chaleur est illisible. Mais quand il n'y a
    /// AUCUNE cellule — hors ligne, ou densité pas encore revenue — masquer
    /// aussi les points laisserait une carte vide alors que le cache tient des
    /// publications parfaitement affichables. La densité n'est pas persistée
    /// (c'est un agrégat, il se refait en une requête) ; les publications, si.
    ///
    /// Un écran qui a quelque chose à montrer le montre.
    var showsIndividualPins: Bool {
        mode != .density || cells.isEmpty
    }

    // MARK: - Gestes

    /// **Une demande arrivée pendant un chargement est REJOUÉE, jamais
    /// jetée.** `setRadius` et `recenter` publient leur nouvel état AVANT
    /// d'appeler : l'avaler laissait l'écran affirmer un rayon ou un centre
    /// que les données ne servaient pas, sans aucun geste pour en sortir.
    func load(forceRefresh: Bool = false) async {
        guard !isLoading else {
            // Un rafraîchissement forcé l'emporte sur une simple relecture :
            // les deux demandes se fondent, la plus exigeante gagne.
            pendingForceRefresh = (pendingForceRefresh ?? false) || forceRefresh
            return
        }
        isLoading = true
        defer { isLoading = false }

        await performLoad(forceRefresh: forceRefresh)
        while let queued = pendingForceRefresh {
            pendingForceRefresh = nil
            await performLoad(forceRefresh: queued)
        }
    }

    private func performLoad(forceRefresh: Bool) async {
        // La vérité du réseau n'a pas à attendre une réponse HTTP : sans cette
        // ligne, une clé fraîche servie EN LIGNE sortait par le retour anticipé
        // ci-dessous sans jamais effacer un `isOffline` posé au tour précédent,
        // et l'écran affichait « Hors ligne » à un utilisateur connecté.
        isOffline = !network.isOnline

        // AVANT la position : Discover ne dépend ni d'un relevé ni du réseau,
        // et un modérateur qui a refusé la localisation doit quand même voir
        // le fil sur la carte.
        await serveDiscoverPosts()

        guard let coordinate = await resolveCenter() else { return }
        center = coordinate
        let key = NearbyDiscoveryQuery.cacheKey(
            latitude: coordinate.latitude,
            longitude: coordinate.longitude,
            radiusKm: radiusKm
        )

        var servedFromCache = false
        if !forceRefresh {
            switch await cache.load(key: key) {
            case .fresh(let cached, let age):
                serve(cached: cached, age: age)
                servedFromCache = true
                if let known = densityByKey[key] {
                    cells = known
                    isRevalidating = false
                    settle()
                    return
                }
            case .stale(let cached, let age):
                serve(cached: cached, age: age)
                servedFromCache = true
            case .expired, .empty:
                break
            }
        }

        guard network.isOnline else {
            isOffline = true
            settle()
            return
        }

        isRevalidating = servedFromCache
        await fetch(coordinate: coordinate, key: key)
    }

    /// Pull-to-refresh : court-circuite la lecture de cache. L'écriture qui
    /// suit remet la clé au frais.
    func refresh() async {
        await load(forceRefresh: true)
    }

    func setRadius(kilometers: Double) async {
        guard kilometers != radiusKm else { return }
        radiusKm = kilometers
        nextOffset = nil
        await load()
    }

    func recenter(on coordinate: CLLocationCoordinate2D) async {
        center = coordinate
        nextOffset = nil
        await load()
    }

    /// Taper une cellule de densité : on descend au niveau des publications,
    /// centré sur cette cellule (spec §4 — « zoomer ou taper une cellule
    /// bascule vers les pins individuels »).
    func focus(on cell: NearbyDensityCell) async {
        mode = .pins
        await recenter(on: CLLocationCoordinate2D(latitude: cell.cellLat, longitude: cell.cellLng))
    }

    func loadMore() async {
        guard !isLoading, let coordinate = center, let offset = nextOffset else { return }
        guard network.isOnline else {
            isOffline = true
            return
        }
        isLoading = true
        let radius = radiusKm
        do {
            let page = try await service.nearby(
                latitude: coordinate.latitude,
                longitude: coordinate.longitude,
                radiusKm: radius,
                cursor: offset,
                limit: Self.pageLimit
            )
            // Recentré ou rayon changé pendant l'attente : cette page suivait une
            // AUTRE recherche. L'ajouter montrait les posts de l'ancien centre
            // sous le nouveau, et son décalage faisait sauter les premiers
            // résultats du nouveau.
            if Self.sameSearch(coordinate, radius, as: center, radiusKm) {
                append(page: page.data)
                nextOffset = NearbyDiscoveryPage.nextOffset(from: page.pagination?.nextCursor)
            }
        } catch {
            if Self.sameSearch(coordinate, radius, as: center, radiusKm) { apply(failure: error) }
        }
        isLoading = false
        // Le rechargement demandé PENDANT la page (`recenter`, `setRadius`) était
        // mis en file par `load()`, que seul `load()` vidait : il ne partait jamais.
        if let queued = pendingForceRefresh {
            pendingForceRefresh = nil
            await load(forceRefresh: queued)
        }
    }

    private static func sameSearch(_ coordinate: CLLocationCoordinate2D, _ radius: Double,
                                   as current: CLLocationCoordinate2D?, _ currentRadius: Double) -> Bool {
        guard let current else { return false }
        return current.latitude == coordinate.latitude && current.longitude == coordinate.longitude && radius == currentRadius
    }

    // MARK: - Résolution du point de départ

    /// Rend la coordonnée de travail, ou `nil` après avoir posé la raison
    /// exacte pour laquelle il n'y en a pas.
    ///
    /// **Un centre déjà connu l'emporte sur CoreLocation, et c'est le SEUL
    /// court-circuit.** La coordonnée d'entrée (« Voir près d'ici ») sert de
    /// GRAINE, posée sur `center` à la construction : c'est ce qui fait marcher
    /// l'écran permission refusée. La relire ici la ferait GAGNER à chaque
    /// chargement, et tout geste de déplacement — recentrage, appui sur une
    /// cellule de densité — serait silencieusement annulé au tour suivant.
    /// Un point d'entrée est un point de DÉPART, pas une ancre.
    private func resolveCenter() async -> CLLocationCoordinate2D? {
        if let center { return center }

        switch location.authorizationStatus {
        case .denied, .restricted:
            isColdStart = false
            emptyReason = .locationDenied
            return nil
        case .notDetermined:
            location.requestAuthorization()
        default:
            break
        }

        // `currentCoordinate()` ATTEND la décision quand elle n'est pas encore
        // prise : au retour, le statut est tranché. C'est pourquoi la raison se
        // relit ICI et non avant — annoncer « Position introuvable » pendant que
        // l'alerte système est encore à l'écran nommait un échec que personne
        // n'avait causé, et un refus s'y serait affiché sous la mauvaise phrase.
        guard let fix = await location.currentCoordinate() else {
            isColdStart = false
            emptyReason = Self.reasonForMissingFix(status: location.authorizationStatus)
            return nil
        }
        return fix
    }

    private static func reasonForMissingFix(status: CLAuthorizationStatus) -> NearbyEmptyReason {
        switch status {
        case .denied, .restricted: return .locationDenied
        default:                   return .awaitingLocation
        }
    }

    // MARK: - Réseau

    /// **Les deux routes sont INDÉPENDANTES, et leurs échecs aussi.**
    ///
    /// Les attendre dans un même `do` faisait qu'un échec de la densité — une
    /// agrégation `$group`, un index pas encore posé — jetait une page de pins
    /// déjà décodée : l'écran se vidait entièrement et annonçait « aucune
    /// publication dans ce rayon » alors que le serveur venait d'en rendre
    /// trente. Rien côté serveur ne lie ces deux handlers ; rien ici non plus.
    ///
    /// Seul l'échec des PINS est une raison d'écran vide. La densité qui
    /// manque n'en est pas une : `showsIndividualPins` sait déjà retomber sur
    /// les points.
    private func fetch(coordinate: CLLocationCoordinate2D, key: String) async {
        async let pins = service.nearby(
            latitude: coordinate.latitude,
            longitude: coordinate.longitude,
            radiusKm: radiusKm,
            cursor: 0,
            limit: Self.pageLimit
        )
        async let density = service.density(
            latitude: coordinate.latitude,
            longitude: coordinate.longitude,
            radiusKm: radiusKm,
            cellSize: cellSize
        )

        do {
            let grid = try await density
            cells = grid
            densityByKey[key] = grid
        } catch {
            Self.log.error(
                "nearby density failed: \(error.localizedDescription, privacy: .public)"
            )
        }

        do {
            let page = try await pins
            replace(page: page.data)
            nextOffset = NearbyDiscoveryPage.nextOffset(from: page.pagination?.nextCursor)
            isOffline = false
            cacheAge = nil
            await cache.save(posts, key: key)
            isRevalidating = false
            settle()
        } catch {
            apply(failure: error)
        }
    }

    /// Traduit un échec en RAISON affichable.
    ///
    /// **Le type filtré est `MeeshyError`, et c'est tout le sujet.** Le
    /// transport de ces deux routes passe par `APIClient.request`, qui ne lève
    /// QUE des `MeeshyError` : filtrer sur `APIError` faisait échouer le cast
    /// à tous les coups en production, rendait mortes les branches 401 et
    /// réseau, et faisait retomber TOUT échec — y compris un 500 — sur
    /// « aucune publication dans ce rayon », avec un bouton « Élargir le
    /// rayon » qui ne pouvait rien y faire. Trois tests le prouvaient vert en
    /// injectant un type que le transport ne produit jamais.
    ///
    /// `MeeshyError.from` normalise les deux familles, donc un double qui lève
    /// encore un `APIError` reste correctement nommé.
    ///
    /// Un 401 est terminal et se pose directement : le faire retomber dans
    /// `settle()` le remplacerait par « aucun résultat dans ce rayon », qui
    /// enverrait l'utilisateur élargir un rayon alors qu'il lui manque un
    /// compte. C'est exactement la confusion que l'énumération existe pour
    /// éviter.
    private func apply(failure: Error) {
        isRevalidating = false

        switch MeeshyError.from(failure) {
        case .auth:
            isColdStart = false
            emptyReason = .signInRequired
        case .server(let statusCode, _) where statusCode == 401:
            isColdStart = false
            emptyReason = .signInRequired
        case .network:
            isOffline = true
            settle()
        case let other:
            Self.log.error(
                "nearby fetch failed: \(other.localizedDescription, privacy: .public)"
            )
            settle(reason: .serviceUnavailable)
        }
    }

    // MARK: - Publication de l'état

    /// Cache-first et cache-SEUL : le fil est déjà chargé et persisté par
    /// `FeedViewModel` sous `main-feed` ; ne retenir que ce qui porte un lieu.
    /// Un cache expiré ou vide rend une carte vide qui le DIT
    /// (`discoverEmptyReason`), jamais un appel réseau de plus.
    private func serveDiscoverPosts() async {
        guard canDiscover else { return }
        switch await cache.load(key: Self.discoverSourceKey) {
        case .fresh(let feed, _), .stale(let feed, _):
            discoverPosts = feed.filter { $0.location != nil }
        case .expired, .empty:
            discoverPosts = []
        }
    }

    private func serve(cached: [FeedPost], age: TimeInterval) {
        posts = cached
        // Une distance servie depuis le cache n'existe pas : elle a été
        // calculée depuis une position que le lecteur a quittée. Mieux vaut ne
        // rien dire qu'afficher un chiffre faux. Le point consenti part avec
        // elle, pour la raison jumelle : le cache ne retient que la
        // publication, pas le grain auquel son auteur l'a rendue trouvable.
        distancesByPostId = [:]
        placementsByPostId = [:]
        cacheAge = age
        isColdStart = false
        emptyReason = nil
    }

    private func replace(page: [NearbyPost]) {
        let preferred = languageProvider.preferredLanguages
        posts = page.map { $0.post.toFeedPost(preferredLanguages: preferred) }
        distancesByPostId = distances(in: page)
        placementsByPostId = placements(in: page)
        isColdStart = false
    }

    private func append(page: [NearbyPost]) {
        let preferred = languageProvider.preferredLanguages
        let known = Set(posts.map(\.id))
        posts += page
            .filter { !known.contains($0.id) }
            .map { $0.post.toFeedPost(preferredLanguages: preferred) }
        distancesByPostId.merge(distances(in: page)) { _, new in new }
        placementsByPostId.merge(placements(in: page)) { _, new in new }
        isColdStart = false
    }

    private func distances(in page: [NearbyPost]) -> [String: Double] {
        page.reduce(into: [String: Double]()) { partial, item in
            guard let meters = item.distanceMeters else { return }
            partial[item.id] = meters
        }
    }

    private func placements(in page: [NearbyPost]) -> [String: NearbyMapPin.Placement] {
        page.reduce(into: [String: NearbyMapPin.Placement]()) { partial, item in
            guard let point = item.geoPoint else { return }
            partial[item.id] = NearbyMapPin.Placement(
                latitude: point.latitude,
                longitude: point.longitude,
                precision: item.geoSource == .origin ? .city : item.geoPrecision,
                originCity: item.geoSource == .origin ? (item.originCity ?? UnifiedMapOriginZoneCopy.unnamedCity) : nil
            )
        }
    }

    /// Un état vide N'EST vide que lorsqu'il n'y a réellement rien à montrer.
    /// Tant qu'un cache tient l'écran, le hors-ligne est un BANDEAU, pas un
    /// état vide.
    private func settle(reason: NearbyEmptyReason? = nil) {
        isColdStart = false
        guard !hasContent else {
            emptyReason = nil
            return
        }
        emptyReason = reason ?? (isOffline ? .offline : .noneInRadius)
    }
}
