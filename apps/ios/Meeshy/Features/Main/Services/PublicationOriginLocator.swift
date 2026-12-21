import CoreLocation
import Foundation
import MeeshySDK
import os

/// UN RELEVÉ DE L'APPAREIL, en valeur : il traverse les tâches sans emporter de `CLLocation`.
nonisolated struct PublicationFix: Sendable, Equatable {
    let latitude: Double
    let longitude: Double
    let timestamp: Date

    init(latitude: Double, longitude: Double, timestamp: Date) {
        self.latitude = latitude
        self.longitude = longitude
        self.timestamp = timestamp
    }

    init(_ location: CLLocation) {
        self.init(latitude: location.coordinate.latitude, longitude: location.coordinate.longitude,
                  timestamp: location.timestamp)
    }

    /// La cellule CITY du relevé : la clé sous laquelle un nom de ville se garde.
    var cityCell: String {
        "\(PostOriginPosition.rounded(latitude))|\(PostOriginPosition.rounded(longitude))"
    }
}

/// Le nom que le géocodage inverse de l'appareil rend pour un relevé.
nonisolated struct PublicationPlaceName: Sendable, Equatable {
    let city: String?
    let countryCode: String?
}

/// **QUAND UNE PUBLICATION EMPORTE SA VILLE** (spec « ville des publications » § 1) — les règles, sans appareil :
/// - seulement si l'accès à la position est DÉJÀ accordé — publier ne le demande jamais ;
/// - seulement si le réglage « Joindre ma ville à mes publications » n'est pas coupé ;
/// - jamais au prix d'une attente : au plus `deadline` secondes, dernière position connue acceptée.
nonisolated enum PublicationOriginRule {
    /// Ce que publier accepte d'attendre, au total.
    static let deadline: TimeInterval = 1.5
    /// La part du délai laissée au relevé quand aucune position récente n'est connue.
    static let fixBudget: TimeInterval = 1.0
    /// Le géocodage garde au moins ce temps, même quand le relevé a tardé.
    static let minimumGeocodeBudget: TimeInterval = 0.3
    /// Une position plus vieille ne dit plus la ville d'où l'on publie.
    static let freshness: TimeInterval = 30 * 60

    static func mayLocate(_ status: CLAuthorizationStatus) -> Bool {
        status == .authorizedWhenInUse || status == .authorizedAlways
    }

    static func isFresh(_ fix: PublicationFix, now: Date) -> Bool {
        abs(now.timeIntervalSince(fix.timestamp)) <= freshness
    }

    /// L'origine qui part : le relevé ramené à la cellule CITY, avec le nom quand il est connu.
    static func origin(of fix: PublicationFix, name: PublicationPlaceName?) -> PostOriginPosition? {
        PostOriginPosition(latitude: fix.latitude, longitude: fix.longitude,
                           city: name?.city, countryCode: name?.countryCode)
    }

    /// La ville qu'une ligne d'outbox emporte au flush : celle relevée à la publication, sinon un relevé maintenant.
    /// C'est ce qui porte la ville des publications à médias, que la file enfile sans relevé, et des lignes d'avant.
    static func resolved(
        carried: PostOriginPosition?,
        now resolve: @concurrent @Sendable () async -> PostOriginPosition?
    ) async -> PostOriginPosition? {
        if let carried { return carried }
        return await resolve()
    }

    /// Le temps laissé au géocodage une fois le relevé obtenu.
    static func geocodeBudget(elapsed: TimeInterval) -> TimeInterval {
        max(minimumGeocodeBudget, deadline - elapsed)
    }
}

/// Ce que publier demande à l'appareil : la ville d'où part la publication, ou rien.
@MainActor
protocol PublicationOriginLocating: AnyObject, Sendable {
    /// Au plus `PublicationOriginRule.deadline` secondes ; `nil` sans accès, réglage coupé ou position indisponible.
    func origin() async -> PostOriginPosition?
    /// Sans attente : la dernière position connue et récente, avec le nom déjà trouvé pour sa cellule. Sert là où
    /// publier ne doit pas même attendre une seconde (insertion optimiste d'un post texte).
    func cachedOrigin() -> PostOriginPosition?
}

/// **LA VILLE D'ORIGINE D'UNE PUBLICATION** (spec « ville des publications » § 1). L'appareil donne la position, jamais plus fine
/// que la ville une fois partie (`PostOriginPosition` arrondit avant tout envoi) ; le géocodage inverse se fait sur
/// l'appareil, et les noms se gardent par cellule le temps de la session.
@MainActor
final class PublicationOriginLocator: PublicationOriginLocating {
    nonisolated deinit {}

    /// Le câblage de production : le seul endroit qui nomme les singletons.
    static let live = PublicationOriginLocator(
        attachesCity: { UserPreferencesManager.shared.privacy.attachCityToPublications },
        device: PublicationLocationSource.shared
    )

    private let attachesCity: @MainActor () -> Bool
    private let device: PublicationLocationReading
    private let now: @MainActor () -> Date
    private var names: [String: PublicationPlaceName] = [:]

    init(
        attachesCity: @escaping @MainActor () -> Bool,
        device: PublicationLocationReading,
        now: @escaping @MainActor () -> Date = { Date() }
    ) {
        self.attachesCity = attachesCity
        self.device = device
        self.now = now
    }

    private var mayLocate: Bool {
        attachesCity() && PublicationOriginRule.mayLocate(device.authorizationStatus)
    }

    private var freshFix: PublicationFix? {
        device.lastFix.flatMap { PublicationOriginRule.isFresh($0, now: now()) ? $0 : nil }
    }

    func cachedOrigin() -> PostOriginPosition? {
        guard mayLocate, let fix = freshFix else { return nil }
        return PublicationOriginRule.origin(of: fix, name: names[fix.cityCell])
    }

    func origin() async -> PostOriginPosition? {
        guard mayLocate else { return nil }
        let started = now()
        let device = self.device
        let fix: PublicationFix?
        if let known = freshFix {
            fix = known
        } else {
            fix = await PublicationDeadline.within(PublicationOriginRule.fixBudget) { await device.requestFix() }
        }
        guard let fix else { return nil }
        let name = await name(of: fix, budget: PublicationOriginRule.geocodeBudget(elapsed: now().timeIntervalSince(started)))
        return PublicationOriginRule.origin(of: fix, name: name)
    }

    private func name(of fix: PublicationFix, budget: TimeInterval) async -> PublicationPlaceName? {
        if let known = names[fix.cityCell] { return known }
        let device = self.device
        let found = await PublicationDeadline.within(budget) { await device.placeName(of: fix) }
        if let found { names[fix.cityCell] = found }
        return found
    }
}

/// Une attente BORNÉE : rend la valeur si elle arrive avant l'échéance, sinon `nil` — sans attendre la fin de
/// l'opération (un relevé ou un géocodage ne se laisse pas annuler).
nonisolated enum PublicationDeadline {
    static func within<T: Sendable>(_ seconds: TimeInterval, _ operation: @escaping @concurrent @Sendable () async -> T?) async -> T? {
        let gate = OnceGate<T>()
        return await withCheckedContinuation { (continuation: CheckedContinuation<T?, Never>) in
            Task { await gate.resume(continuation, with: await operation()) }
            Task {
                do { try await Task.sleep(for: .seconds(seconds)) } catch {}
                await gate.resume(continuation, with: nil)
            }
        }
    }

    private actor OnceGate<T: Sendable> {
        private var resumed = false

        func resume(_ continuation: CheckedContinuation<T?, Never>, with value: T?) {
            guard !resumed else { return }
            resumed = true
            continuation.resume(returning: value)
        }
    }
}

// MARK: - L'appareil

/// Ce que l'appareil sait de sa position. Isolé pour être remplacé en test.
@MainActor
protocol PublicationLocationReading: AnyObject, Sendable {
    var authorizationStatus: CLAuthorizationStatus { get }
    /// La dernière position connue de l'appareil, sans rien demander.
    var lastFix: PublicationFix? { get }
    /// Un relevé unique (`requestLocation`) — jamais une demande d'accès.
    func requestFix() async -> PublicationFix?
    /// Le géocodage inverse de l'appareil ; `nil` hors réseau ou sans résultat.
    func placeName(of fix: PublicationFix) async -> PublicationPlaceName?
}

/// `CLLocationManager` + `CLGeocoder`, à la précision de la ville (`kCLLocationAccuracyKilometer`). Ne demande JAMAIS
/// l'accès : sans autorisation déjà accordée, rien n'est relevé.
@MainActor
final class PublicationLocationSource: NSObject, PublicationLocationReading, CLLocationManagerDelegate {
    nonisolated deinit {}

    static let shared = PublicationLocationSource()

    private let manager = CLLocationManager()
    private var waiting: [CheckedContinuation<PublicationFix?, Never>] = []

    override init() {
        super.init()
        manager.desiredAccuracy = kCLLocationAccuracyKilometer
    }

    var authorizationStatus: CLAuthorizationStatus { manager.authorizationStatus }

    var lastFix: PublicationFix? { manager.location.map(PublicationFix.init) }

    func requestFix() async -> PublicationFix? {
        guard PublicationOriginRule.mayLocate(manager.authorizationStatus) else { return nil }
        if manager.delegate == nil { manager.delegate = self }
        return await withCheckedContinuation { continuation in
            waiting.append(continuation)
            if waiting.count == 1 { manager.requestLocation() }
        }
    }

    func placeName(of fix: PublicationFix) async -> PublicationPlaceName? {
        let location = CLLocation(latitude: fix.latitude, longitude: fix.longitude)
        guard let placemark = try? await CLGeocoder().reverseGeocodeLocation(location).first else { return nil }
        let city = placemark.locality ?? placemark.subAdministrativeArea ?? placemark.administrativeArea
        return PublicationPlaceName(city: city, countryCode: placemark.isoCountryCode)
    }

    private func deliver(_ fix: PublicationFix?) {
        let pending = waiting
        waiting = []
        pending.forEach { $0.resume(returning: fix) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let fix = locations.last.map(PublicationFix.init)
        Task { @MainActor [weak self] in self?.deliver(fix) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        Logger.media.debug("publication origin unavailable: \(error.localizedDescription, privacy: .public)")
        Task { @MainActor [weak self] in self?.deliver(nil) }
    }
}
