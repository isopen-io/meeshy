import Combine
import CryptoKit
import Foundation
import MeeshySDK

/// Le centre du compte connecté : un autre compte sur le même appareil repart d'une liste vide.
enum SharedLocationSharingHolder {
    private static var current: (userId: String, center: SharedLocationSharingCenter, journeys: SharedLocationJourneyStore)?
    private static var accountWatch: AnyCancellable?

    /// Le centre naît avec la session du compte, pas avec la première fiche ouverte : un retrait ou une échéance gardés
    /// d'un lancement précédent partent à la première socket accrochée, même si l'on n'ouvre aucun profil (#18204).
    static func followAccounts() {
        accountWatch = warmOnEachAccount(AuthManager.shared.$currentUser.map { $0?.id }.eraseToAnyPublisher()) { _ = center() }
    }

    /// Réveille `warm` une fois par compte connecté, jamais pour une session sans compte.
    static func warmOnEachAccount(_ accounts: AnyPublisher<String?, Never>, warm: @escaping () -> Void) -> AnyCancellable {
        accounts
            .compactMap { $0.flatMap { $0.isEmpty ? nil : $0 } }
            .removeDuplicates()
            .sink { _ in warm() }
    }

    /// La liste du compte, marquée par l'identifiant d'installation que le trousseau TIENT : un identifiant de passage
    /// ferait prendre cet appareil pour un autre et effacerait sa liste (#19929).
    static func rosterStore(
        userId: String,
        keychain: any KeychainStoring = KeychainManager.shared,
        defaults: UserDefaults = .standard
    ) -> UserDefaultsSharedLocationRosterStore {
        UserDefaultsSharedLocationRosterStore(
            userId: userId,
            deviceId: PushDeviceIdentity.settledInstallationId(keychain: keychain),
            defaults: defaults
        )
    }

    /// Le trajet « jusqu'à l'arrivée » du compte connecté (#24709), né avec son centre : un autre compte n'en hérite pas.
    static func journeys() -> SharedLocationJourneyStore {
        _ = center()
        return current?.journeys ?? SharedLocationJourneyStore()
    }

    static func center() -> SharedLocationSharingCenter {
        let userId = AuthManager.shared.currentUser?.id ?? ""
        if let current, current.userId == userId { return current.center }
        current?.center.abandon()
        current?.journeys.end()
        let journeys = SharedLocationJourneyStore()
        let arrival = SharedLocationArrivalStop(journeys: journeys)
        let center = SharedLocationSharingCenter(
            emitter: SharedLocationArrivalTaggingEmitter(
                inner: SharedLocationMotionTaggingEmitter(inner: SharedLocationSocketEmitter.shared, motion: SharedLocationMotionSource()),
                journeys: journeys,
                estimator: MapKitSharedLocationArrivalEstimator(),
                onArrived: { arrival.fire() }
            ),
            fixes: SharedLocationFixSource(),
            store: rosterStore(userId: userId),
            owner: userId,
            currentAccount: { AuthManager.shared.currentUser?.id },
            socketReady: MessageSocketManager.shared.$connectionState
                .map { $0 == .connected }
                .removeDuplicates()
                .filter { $0 }
                .map { _ in () }
                .eraseToAnyPublisher(),
            ownChanged: SharedLocationEvents.ownChanged,
            served: { try await SharedLocationServedRead.answer { try await RelationsService.shared.ownSharedLocation() } },
            stoppedFollowing: { journeys.end() }
        )
        arrival.center = center
        current = (userId, center, journeys)
        return center
    }
}

/// L'arrivée arrête le partage HORS du verrou du centre : elle est constatée pendant un envoi qui le tient encore. Un
/// nouveau trajet posé entre-temps (un « Partager » passé avant elle) n'est jamais arrêté par l'arrivée du précédent.
@MainActor
final class SharedLocationArrivalStop {
    weak var center: SharedLocationSharingCenter?
    private let journeys: SharedLocationJourneyStore

    nonisolated deinit {}

    init(journeys: SharedLocationJourneyStore) {
        self.journeys = journeys
    }

    func fire() {
        guard let center else { return }
        let journeys = self.journeys
        Task {
            guard journeys.current == nil else { return }
            switch await center.stopForArrival() {
            case nil: FeedbackToastManager.shared.showSuccess(ShareMyLocationArrivalCopy.arrived)
            case let problem?: FeedbackToastManager.shared.showNotice(ShareLocationWording.problem(problem))
            }
        }
    }
}

/// La relecture du partage servi a TROIS issues (#19928) : une réponse, une passerelle d'avant `GET /locations/mine`
/// (`nil`), ou une panne (toute autre erreur, relevée). Seules les deux premières lèvent l'attente d'un appareil
/// relancé : réduire la panne à « rien » le laissait publier toute la session à côté de l'appareil qui a repris.
/// Une passerelle d'avant se reconnaît au « route inconnue » de Fastify (`Route GET:… not found`) : un 404 d'un
/// intermédiaire (Traefik pendant un redéploiement, portail captif, proxy) est une panne (#20029).
enum SharedLocationServedRead {
    static func answer(_ read: () async throws -> SharedLocationOwnSnapshot) async throws -> SharedLocationOwnSnapshot? {
        do {
            return try await read()
        } catch MeeshyError.server(404, let served) where isUnknownRoute(served) {
            return nil
        } catch APIError.serverError(404, let served?) where isUnknownRoute(served) {
            return nil
        }
    }

    private static func isUnknownRoute(_ served: String) -> Bool {
        served.hasPrefix("Route GET:") && served.hasSuffix("not found")
    }
}
