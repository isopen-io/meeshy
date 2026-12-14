import Combine
import Foundation
import MeeshySDK
import MeeshyUI

// MARK: - Ce que l'écran lit

/// Mon partage de position en direct dans UNE conversation (#23812, #23813).
struct ConversationLiveLocationShare: Equatable, Sendable {
    let conversationId: String
    let durationMinutes: Int
    let startedAt: Date
    let expiresAt: Date
}

/// Pourquoi un partage n'a pas démarré.
enum ConversationLiveLocationStartOutcome: Equatable, Sendable {
    case started
    case locationDenied
    case locationUnavailable
}

@MainActor
protocol ConversationLiveLocationSharing: AnyObject {
    var shares: [String: ConversationLiveLocationShare] { get }
    func start(conversationId: String, durationMinutes: Int) async -> ConversationLiveLocationStartOutcome
    func stop(conversationId: String)
}

// MARK: - L'émetteur

/// **L'ÉMETTEUR du partage de position en direct dans une conversation** (#23812).
///
/// Il suit l'appareil le temps du partage et publie, avec chaque point, l'état du téléphone (batterie au palier de
/// 5 %, charge, réseau) : c'est ce que la carte et les Instants vivants de lieu, de route et de téléphone lisent chez
/// les destinataires (#23813, #23815).
///
/// Ce qu'il garantit, chacun gardé par un témoin :
/// - **la précision choisie s'applique** : les coordonnées partent au grain de `LocationPrecision`, exactement comme
///   un lieu épinglé (#13320) ; un partage « Ville » ne révèle jamais la rue ;
/// - **le débit est celui du partage de personne à personne** (`SharedLocationUpdateGate`) : au plus un point toutes
///   les cinq secondes, un déplacement sous cinquante mètres est du bruit, et l'appareil immobile redit sa position
///   toutes les deux minutes — ce battement porte aussi l'état du téléphone ;
/// - **il s'arrête seul à l'échéance**, et l'arrêt part au serveur, qui retire l'épingle chez tous ;
/// - **le dernier partage arrêté rend l'appareil** : le suivi CoreLocation ne survit à aucun partage.
///
/// Ce qu'il ne fait PAS, et c'est écrit pour que personne ne le croie fait : il ne suit l'appareil que
/// « pendant l'utilisation ». App en arrière-plan, les points cessent jusqu'au retour, et l'épingle des destinataires
/// garde le dernier point connu jusqu'au terme (l'arrière-plan exige le mode `location` et l'autorisation
/// « Toujours », une décision produit et de revue App Store). La conversation chiffrée de bout en bout n'est pas son
/// affaire : la passerelle y refuse le partage en clair (#13365), et l'écran ne le propose pas.
@MainActor
final class ConversationLiveLocationSharer: ObservableObject, ConversationLiveLocationSharing {

    static let shared = ConversationLiveLocationSharer(
        fixes: SharedLocationFixSource(),
        battery: UIDeviceBatteryReader.shared,
        network: { NetworkConditionMonitor.shared.condition },
        sender: LocationService.shared,
        precision: { LocationSharingPreferencesStore.shared.preferences.precision }
    )

    @Published private(set) var shares: [String: ConversationLiveLocationShare] = [:]

    private let fixes: SharedLocationFixProviding
    private let battery: BatteryDeviceReading
    private let network: @MainActor () -> NetworkCondition
    private let sender: LocationServiceProviding
    private let precision: @MainActor () -> LocationPrecision
    private let wakes: SharedLocationWakeScheduling
    private let now: () -> Date

    private var lastSent: [String: SharedLocationUpdateGate.Sent] = [:]
    private var deadlines: [String: AnyCancellable] = [:]
    private var following = Set<AnyCancellable>()

    nonisolated deinit {}

    init(
        fixes: SharedLocationFixProviding,
        battery: BatteryDeviceReading,
        network: @escaping @MainActor () -> NetworkCondition,
        sender: LocationServiceProviding,
        precision: @escaping @MainActor () -> LocationPrecision,
        wakes: SharedLocationWakeScheduling = TaskSharedLocationWakeScheduler(),
        now: @escaping () -> Date = Date.init
    ) {
        self.fixes = fixes
        self.battery = battery
        self.network = network
        self.sender = sender
        self.precision = precision
        self.wakes = wakes
        self.now = now
    }

    // MARK: Démarrer

    /// Démarre (ou remplace) mon partage dans cette conversation. Le premier point part avec le démarrage.
    func start(conversationId: String, durationMinutes: Int) async -> ConversationLiveLocationStartOutcome {
        let fix: SharedLocationFix
        switch await fixes.currentFix() {
        case .fix(let found): fix = found
        case .denied: return .locationDenied
        case .unavailable: return .locationUnavailable
        }
        if battery.isTrackable { battery.enableMonitoring() }

        let published = coarsened(fix)
        let startedAt = now()
        sender.startLiveLocation(
            conversationId: conversationId,
            latitude: published.latitude,
            longitude: published.longitude,
            durationMinutes: durationMinutes,
            device: deviceState()
        )
        lastSent[conversationId] = .init(fix: published, at: startedAt)
        let share = ConversationLiveLocationShare(
            conversationId: conversationId,
            durationMinutes: durationMinutes,
            startedAt: startedAt,
            expiresAt: startedAt.addingTimeInterval(TimeInterval(durationMinutes) * 60)
        )
        shares[conversationId] = share
        armDeadline(for: share)
        startFollowing()
        return .started
    }

    // MARK: Arrêter

    /// Arrête mon partage dans cette conversation ; le dernier arrêté rend l'appareil.
    func stop(conversationId: String) {
        guard shares[conversationId] != nil else { return }
        sender.stopLiveLocation(conversationId: conversationId)
        end(conversationId)
    }

    // MARK: Suivre

    private func startFollowing() {
        guard following.isEmpty else { return }
        fixes.follow()
        let lane = OrderedEventLane()
        fixes.fixes
            .relay(through: lane) { [weak self] fix in await self?.didMove(to: fix) }
            .store(in: &following)
        lane.store(in: &following)
    }

    private func didMove(to fix: SharedLocationFix) {
        let published = coarsened(fix)
        let at = now()
        for share in shares.values where at < share.expiresAt {
            guard SharedLocationUpdateGate.shouldSend(published, now: at, last: lastSent[share.conversationId]) else {
                continue
            }
            sender.updateLiveLocation(
                conversationId: share.conversationId,
                latitude: published.latitude,
                longitude: published.longitude,
                altitude: nil,
                accuracy: published.accuracy,
                speed: nil,
                heading: nil,
                device: deviceState()
            )
            lastSent[share.conversationId] = .init(fix: published, at: at)
        }
    }

    // MARK: Échéance

    private func armDeadline(for share: ConversationLiveLocationShare) {
        let delay = max(0, share.expiresAt.timeIntervalSince(now()))
        let id = share.conversationId
        deadlines[id] = wakes.schedule(after: delay) { [weak self] in
            guard let self, self.shares[id]?.expiresAt == share.expiresAt else { return }
            self.stop(conversationId: id)
        }
    }

    private func end(_ conversationId: String) {
        shares[conversationId] = nil
        lastSent[conversationId] = nil
        deadlines[conversationId] = nil
        guard shares.isEmpty else { return }
        following.removeAll()
        fixes.stopFollowing()
    }

    // MARK: Ce qui part

    /// Le point au grain de la précision choisie. La précision du relevé ne part que pour un partage exact : arrondi,
    /// le rayon annoncé serait plus petit que l'arrondi lui-même.
    private func coarsened(_ fix: SharedLocationFix) -> SharedLocationFix {
        let chosen = precision()
        let point = chosen.coarsened(latitude: fix.latitude, longitude: fix.longitude)
        let accuracy = chosen.decimalPlaces == nil ? fix.accuracy : nil
        return SharedLocationFix(latitude: point.latitude, longitude: point.longitude, accuracy: accuracy) ?? fix
    }

    private func deviceState() -> LiveDeviceState? {
        let reading = battery.isTrackable ? battery.currentReading() : nil
        let state = LiveDeviceState(reading: reading, network: network())
        return state.isEmpty ? nil : state
    }
}
