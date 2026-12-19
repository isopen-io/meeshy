import Foundation
import Combine
import CoreLocation
import MeeshySDK
import os

// MARK: - Seams

/// Autorisation et relevé de position, injectables.
///
/// Le ViewModel ne crée JAMAIS de `CLLocationManager` : la spec §5 renvoie
/// explicitement à la vigilance d'isolation d'acteur du picker
/// (`LocationPickerModel` est `nonisolated` + `@unchecked Sendable` pour une
/// raison de deinit, pas par confort). Passer par ce protocole rend les cinq
/// états vides testables sans CoreLocation.
protocol NearbyLocationProviding: AnyObject, Sendable {
    var authorizationStatus: CLAuthorizationStatus { get }
    func requestAuthorization()
    /// Le dernier relevé connu, ou `nil` si aucun n'est disponible. Ne demande
    /// jamais l'autorisation elle-même.
    func currentCoordinate() async -> CLLocationCoordinate2D?
    /// Le dernier relevé que l'appareil tient, avec son instant et sa précision, sans rien demander.
    var lastLocation: CLLocation? { get }
}

extension NearbyLocationProviding {
    var lastLocation: CLLocation? { nil }
}

/// Le cache des résultats, injectable.
///
/// Il ne s'agit pas d'un magasin neuf : l'implémentation réelle passe par
/// `CacheCoordinator.shared.feed`, exactement comme la liste des signets. Le
/// protocole existe pour que les QUATRE cas de `CacheResult` soient exerçables
/// — un `.stale` ne se fabrique pas en attendant cinq minutes dans un test, et
/// c'est précisément le cas qui porte le Stale-While-Revalidate.
protocol NearbyPostCaching: Sendable {
    func load(key: String) async -> CacheResult<[FeedPost]>
    func save(_ posts: [FeedPost], key: String) async
}

/// L'implémentation réelle : le magasin de feed déjà en place, sous une clé
/// préfixée `nearby:` pour ne jamais écraser « main-feed » ni « bookmarks ».
struct NearbyFeedPostCache: NearbyPostCaching {
    private static let log = MeeshyLog.logger(.nearbyCache)

    func load(key: String) async -> CacheResult<[FeedPost]> {
        await CacheCoordinator.shared.feed.load(for: key)
    }

    func save(_ posts: [FeedPost], key: String) async {
        do {
            try await CacheCoordinator.shared.feed.save(posts, for: key)
        } catch {
            // Un cache non écrit dégrade l'écran suivant ; il ne casse pas
            // celui-ci. Mais un échec muet rend le symptôme (« ça repart
            // toujours d'un squelette ») introuvable.
            Self.log.error("nearby cache save failed: \(error.localizedDescription, privacy: .public)")
        }
    }
}

/// Le fournisseur réel de position pour l'écran de découverte.
///
/// `nonisolated` sur le TYPE + `@unchecked Sendable`, MÊME raison que
/// `LocationPickerModel` : la cible app compile sous
/// `SWIFT_DEFAULT_ACTOR_ISOLATION = MainActor`, et une classe `@MainActor`
/// sans deinit écrite reçoit une deinit ISOLÉE dont le shim de
/// rétro-déploiement libère deux fois le scope task-local sur iOS < 26.
///
/// L'invariant `@unchecked` est vérifié : `CLLocationManager` est créé sur le
/// main (le singleton naît au premier accès depuis la vue), ses callbacks de
/// delegate reviennent sur le fil qui l'a créé, et les continuations en
/// attente sont protégées par un verrou et reprises UNE seule fois.
nonisolated final class NearbyLocationProvider: NSObject, CLLocationManagerDelegate,
                                                NearbyLocationProviding, @unchecked Sendable {
    static let shared = NearbyLocationProvider()

    private let manager = CLLocationManager()
    nonisolated private struct Pending {
        var waiters: [CheckedContinuation<CLLocationCoordinate2D?, Never>] = []
        var isAwaitingFix = false
    }

    private let pending = Locked(uncheckedState: Pending())

    override init() {
        super.init()
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
    }

    var authorizationStatus: CLAuthorizationStatus {
        manager.authorizationStatus
    }

    var lastLocation: CLLocation? {
        manager.location
    }

    func requestAuthorization() {
        if manager.delegate == nil { manager.delegate = self }
        guard manager.authorizationStatus == .notDetermined else { return }
        manager.requestWhenInUseAuthorization()
    }

    /// **L'octroi est un ÉVÉNEMENT, pas un instant.**
    ///
    /// La boîte de dialogue système est asynchrone : au retour immédiat de
    /// `requestWhenInUseAuthorization()`, le statut est encore
    /// `.notDetermined`. Rendre `nil` là-dessus faisait annoncer un échec —
    /// « Position introuvable » — DERRIÈRE l'alerte que l'utilisateur n'avait
    /// pas encore fermée, et rien ne rattrapait le « Autoriser » qu'il tapait
    /// ensuite. Le tout premier usage de la fonctionnalité rendait donc un
    /// écran en erreur.
    ///
    /// On ATTEND donc la décision, et c'est
    /// `locationManagerDidChangeAuthorization` qui reprend les attentes : soit
    /// en demandant le relevé (accordé), soit en rendant `nil` (refusé), et
    /// l'appelant relit alors le statut pour nommer la bonne raison.
    func currentCoordinate() async -> CLLocationCoordinate2D? {
        if let known = manager.location?.coordinate { return known }
        if manager.delegate == nil { manager.delegate = self }
        switch manager.authorizationStatus {
        case .authorizedWhenInUse, .authorizedAlways, .notDetermined:
            break
        default:
            return nil
        }
        return await withCheckedContinuation { continuation in
            let shouldRequest = pending.mutateUnchecked { state -> Bool in
                state.waiters.append(continuation)
                defer { state.isAwaitingFix = true }
                return !state.isAwaitingFix
            }
            // Deux `requestLocation()` concurrents font annuler le premier par
            // CoreLocation, qui répond alors `kCLErrorLocationUnknown` — le
            // même piège que le picker a déjà payé. Et tant que la permission
            // n'est pas tranchée, il n'y a rien à demander : `requestLocation`
            // y échouerait, et c'est le delegate d'autorisation qui relancera.
            guard shouldRequest, Self.isAuthorized(manager.authorizationStatus) else { return }
            manager.requestLocation()
        }
    }

    private static func isAuthorized(_ status: CLAuthorizationStatus) -> Bool {
        status == .authorizedWhenInUse || status == .authorizedAlways
    }

    private func resumeWaiters(with coordinate: CLLocationCoordinate2D?) {
        let released = pending.mutateUnchecked { state -> [CheckedContinuation<CLLocationCoordinate2D?, Never>] in
            defer { state = Pending() }
            return state.waiters
        }
        released.forEach { $0.resume(returning: coordinate) }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        resumeWaiters(with: locations.last?.coordinate)
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        resumeWaiters(with: nil)
    }

    /// La moitié qui manquait : sans elle, une permission ACCORDÉE ne
    /// déclenchait rien du tout et l'écran restait sur son état d'erreur
    /// jusqu'à ce que l'utilisateur le quitte et y revienne.
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        if Self.isAuthorized(status) {
            let hasWaiters = pending.mutateUnchecked { !$0.waiters.isEmpty }
            guard hasWaiters else { return }
            manager.requestLocation()
            return
        }
        guard status != .notDetermined else { return }
        // Refus explicite : il n'y aura pas de relevé, et faire patienter
        // indéfiniment serait pire qu'un « non ».
        resumeWaiters(with: nil)
    }
}
