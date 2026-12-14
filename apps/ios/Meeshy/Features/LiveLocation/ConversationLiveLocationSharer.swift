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
    /// La précision FIGÉE au démarrage : un réglage changé ensuite peut la resserrer, jamais la relâcher.
    let precision: LocationPrecision
}

/// Pourquoi un partage a démarré, ou pas.
enum ConversationLiveLocationStartOutcome: Equatable, Sendable {
    case started
    case locationDenied
    case locationUnavailable
    /// Conversation chiffrée de bout en bout : aucune coordonnée en clair ne part (#13365, #9224).
    case endToEndEncrypted
    /// La passerelle a refusé, avec son code (débit, conversation close, mineur dans Global…).
    case refused(code: String?)
    case offline
    /// L'accusé n'est pas revenu : le partage est arrêté par prudence.
    case unconfirmed
    /// Un arrêt, ou un changement de compte, est arrivé pendant le démarrage.
    case cancelled
}

@MainActor
protocol ConversationLiveLocationSharing: AnyObject {
    var shares: [String: ConversationLiveLocationShare] { get }
    func start(conversationId: String, durationMinutes: Int, isEndToEnd: Bool) async -> ConversationLiveLocationStartOutcome
    func stop(conversationId: String)
    func abandon()
}

// MARK: - L'émetteur

/// **L'ÉMETTEUR du partage de position en direct dans une conversation** (#23812).
///
/// Il suit l'appareil le temps du partage et publie, avec chaque point, l'état du téléphone (batterie au palier de
/// 5 %, charge, réseau) : c'est ce que la carte et les Instants vivants de lieu, de route et de téléphone lisent chez
/// les destinataires (#23813, #23815).
///
/// Ce qu'il garantit, chacun gardé par un témoin :
/// - **rien ne part en clair dans une conversation chiffrée** : le refus est LOCAL, avant tout relevé, et la
///   passerelle refuse aussi (#13365) ;
/// - **l'appareil ne suit rien tant que la passerelle n'a pas ouvert le partage** : le démarrage attend son accusé, un
///   refus remonte avec son code, et un accusé perdu arrête le partage par prudence ;
/// - **la précision est celle du partage** : figée au démarrage, elle peut se resserrer si le réglage devient plus
///   grossier, jamais se relâcher ; un partage « Ville » ne révèle jamais la rue ;
/// - **la cellule publiée tient** (`LocationPrecision.coarsened(…holding:)`) : le bruit GPS contre une frontière
///   d'arrondi ne fait pas alterner la cellule, ce qui situerait la personne plus finement que le grain annoncé ;
/// - **le débit est celui du partage de personne à personne** (`SharedLocationUpdateGate`) ;
/// - **il s'arrête seul à l'échéance**, et un arrêt demandé PENDANT le démarrage l'emporte ;
/// - **le dernier partage arrêté rend l'appareil**, et un changement de compte abandonne tout sans rien émettre au
///   nom du compte suivant.
///
/// Ce qu'il ne fait PAS : il ne suit l'appareil que « pendant l'utilisation ». App en arrière-plan, les points cessent
/// jusqu'au retour (l'arrière-plan exige le mode `location` et l'autorisation « Toujours », une décision produit et de
/// revue App Store).
@MainActor
final class ConversationLiveLocationSharer: ObservableObject, ConversationLiveLocationSharing {

    static let shared = ConversationLiveLocationSharer(
        fixes: SharedLocationFixSource(),
        battery: UIDeviceBatteryReader.shared,
        network: { NetworkConditionMonitor.shared.condition },
        sender: LocationService.shared,
        precision: { LocationSharingPreferencesStore.shared.preferences.precision },
        currentAccount: { AuthManager.shared.currentUser?.id },
        accountChanges: AuthManager.shared.$currentUser
            .map { $0?.id }
            .removeDuplicates()
            .dropFirst()
            .map { _ in () }
            .receive(on: DispatchQueue.main)
            .eraseToAnyPublisher()
    )

    @Published private(set) var shares: [String: ConversationLiveLocationShare] = [:]

    private let fixes: SharedLocationFixProviding
    private let battery: BatteryDeviceReading
    private let network: @MainActor () -> NetworkCondition
    private let sender: LocationServiceProviding
    private let precision: @MainActor () -> LocationPrecision
    private let currentAccount: @MainActor () -> String?
    private let wakes: SharedLocationWakeScheduling
    private let now: () -> Date

    private var owner: String?
    private var starting: [String: UUID] = [:]
    private var lastSent: [String: SharedLocationUpdateGate.Sent] = [:]
    private var deadlines: [String: AnyCancellable] = [:]
    private var following = Set<AnyCancellable>()
    private var accountWatch: AnyCancellable?

    nonisolated deinit {}

    init(
        fixes: SharedLocationFixProviding,
        battery: BatteryDeviceReading,
        network: @escaping @MainActor () -> NetworkCondition,
        sender: LocationServiceProviding,
        precision: @escaping @MainActor () -> LocationPrecision,
        currentAccount: @escaping @MainActor () -> String?,
        accountChanges: AnyPublisher<Void, Never> = Empty().eraseToAnyPublisher(),
        wakes: SharedLocationWakeScheduling = TaskSharedLocationWakeScheduler(),
        now: @escaping () -> Date = Date.init
    ) {
        self.fixes = fixes
        self.battery = battery
        self.network = network
        self.sender = sender
        self.precision = precision
        self.currentAccount = currentAccount
        self.wakes = wakes
        self.now = now
        accountWatch = accountChanges
            .sink { [weak self] _ in self?.abandon() }
    }

    // MARK: Démarrer

    /// Démarre (ou remplace) mon partage dans cette conversation, une fois que la passerelle l'a ouvert.
    func start(conversationId: String, durationMinutes: Int, isEndToEnd: Bool) async -> ConversationLiveLocationStartOutcome {
        guard !isEndToEnd else { return .endToEndEncrypted }
        let account = currentAccount()
        if owner != nil, owner != account { abandon() }
        let token = UUID()
        starting[conversationId] = token
        let attempt = Attempt(conversationId: conversationId, token: token, account: account)

        let fixResult = await fixes.currentFix()
        guard isWanted(attempt) else { return .cancelled }
        let chosen = precision()
        guard case .fix(let raw) = fixResult, let published = Self.coarsened(raw, at: chosen, holding: nil) else {
            starting[conversationId] = nil
            return fixResult == .denied ? .locationDenied : .locationUnavailable
        }

        let verdict = await sender.startLiveLocationConfirmed(
            conversationId: conversationId,
            latitude: published.latitude,
            longitude: published.longitude,
            durationMinutes: durationMinutes,
            device: deviceState()
        )
        return conclude(attempt, verdict: verdict, published: published, precision: chosen, durationMinutes: durationMinutes)
    }

    private struct Attempt {
        let conversationId: String
        let token: UUID
        let account: String?
    }

    /// Le démarrage est-il toujours voulu ? Un arrêt l'a retiré de `starting`, un changement de compte l'a abandonné.
    private func isWanted(_ attempt: Attempt) -> Bool {
        starting[attempt.conversationId] == attempt.token && currentAccount() == attempt.account
    }

    private func conclude(
        _ attempt: Attempt,
        verdict: LiveLocationStartVerdict,
        published: SharedLocationFix,
        precision chosen: LocationPrecision,
        durationMinutes: Int
    ) -> ConversationLiveLocationStartOutcome {
        let id = attempt.conversationId
        guard isWanted(attempt) else {
            if verdict == .started || verdict == .unconfirmed, currentAccount() == attempt.account {
                sender.stopLiveLocation(conversationId: id)
            }
            return .cancelled
        }
        starting[id] = nil
        switch verdict {
        case .started:
            break
        case .refused(let code):
            return .refused(code: code)
        case .offline:
            return .offline
        case .unconfirmed:
            sender.stopLiveLocation(conversationId: id)
            if shares[id] != nil { end(id) }
            return .unconfirmed
        }
        let startedAt = now()
        owner = attempt.account
        lastSent[id] = .init(fix: published, at: startedAt)
        let share = ConversationLiveLocationShare(
            conversationId: id,
            durationMinutes: durationMinutes,
            startedAt: startedAt,
            expiresAt: startedAt.addingTimeInterval(TimeInterval(durationMinutes) * 60),
            precision: chosen
        )
        shares[id] = share
        armDeadline(for: share)
        startFollowing()
        return .started
    }

    // MARK: Arrêter

    /// Arrête mon partage dans cette conversation, y compris un démarrage encore en cours ; le dernier arrêté rend
    /// l'appareil.
    func stop(conversationId: String) {
        starting[conversationId] = nil
        guard shares[conversationId] != nil else { return }
        sender.stopLiveLocation(conversationId: conversationId)
        end(conversationId)
    }

    /// Le compte change : tout s'arrête ICI, sans rien émettre — la socket appartient désormais au compte suivant, et
    /// la passerelle ferme la session du compte parti à sa déconnexion ou à son terme (#18166).
    func abandon() {
        starting = [:]
        shares = [:]
        lastSent = [:]
        deadlines = [:]
        owner = nil
        guard !following.isEmpty else { return }
        following.removeAll()
        fixes.stopFollowing()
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
        guard !shares.isEmpty else { return }
        guard currentAccount() == owner else {
            abandon()
            return
        }
        let at = now()
        for share in shares.values where at < share.expiresAt {
            publish(fix, for: share, at: at)
        }
    }

    private func publish(_ fix: SharedLocationFix, for share: ConversationLiveLocationShare, at: Date) {
        let id = share.conversationId
        let chosen = share.precision.coarser(precision())
        let held = lastSent[id].map { (latitude: $0.fix.latitude, longitude: $0.fix.longitude) }
        guard let published = Self.coarsened(fix, at: chosen, holding: held),
              SharedLocationUpdateGate.shouldSend(published, now: at, last: lastSent[id]) else { return }
        sender.updateLiveLocation(
            conversationId: id,
            latitude: published.latitude,
            longitude: published.longitude,
            altitude: nil,
            accuracy: published.accuracy,
            speed: nil,
            heading: nil,
            device: deviceState()
        )
        lastSent[id] = .init(fix: published, at: at)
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
        owner = nil
        following.removeAll()
        fixes.stopFollowing()
    }

    // MARK: Ce qui part

    /// Le point au grain de la précision, en tenant la cellule déjà publiée. La précision du relevé ne part que pour un
    /// partage exact : arrondi, le rayon annoncé serait plus petit que l'arrondi lui-même. `nil` plutôt qu'un repli sur
    /// le point brut : rien ne part plus précis que le grain choisi.
    private static func coarsened(
        _ fix: SharedLocationFix,
        at precision: LocationPrecision,
        holding held: (latitude: Double, longitude: Double)?
    ) -> SharedLocationFix? {
        let point = precision.coarsened(latitude: fix.latitude, longitude: fix.longitude, holding: held)
        let accuracy = precision.decimalPlaces == nil ? fix.accuracy : nil
        return SharedLocationFix(latitude: point.latitude, longitude: point.longitude, accuracy: accuracy)
    }

    /// Le lecteur de batterie est PARTAGÉ (`BatteryReporter` coupe la surveillance après un relevé ponctuel) : elle se
    /// rallume donc à chaque lecture, sans quoi la batterie disparaîtrait des points suivants.
    private func deviceState() -> LiveDeviceState? {
        var reading: BatteryReading?
        if battery.isTrackable {
            battery.enableMonitoring()
            reading = battery.currentReading()
        }
        let state = LiveDeviceState(reading: reading, network: network())
        return state.isEmpty ? nil : state
    }
}
