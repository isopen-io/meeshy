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
    /// Le premier point publié, au grain du partage : c'est lui que la carte du fil montre en premier (#24831).
    let origin: SharedLocationFix

    /// Le même partage, au grain resserré : le resserrement reste acquis même si le réglage se relâche ensuite.
    func narrowed(to precision: LocationPrecision) -> ConversationLiveLocationShare {
        ConversationLiveLocationShare(
            conversationId: conversationId,
            durationMinutes: durationMinutes,
            startedAt: startedAt,
            expiresAt: expiresAt,
            precision: precision,
            origin: origin
        )
    }
}

/// Ce qui met fin à mon partage sans que je l'aie demandé ICI (#23862).
enum LiveLocationShareEnding: Equatable, Sendable {
    /// La passerelle a fermé une session : terme atteint côté serveur, arrêt depuis un autre appareil, refus en cours
    /// de partage. `userId` dit QUI partageait.
    case stopped(conversationId: String, userId: String)
    /// La conversation est passée en chiffrement de bout en bout : plus aucune coordonnée en clair n'y part (#12949).
    case encrypted(conversationId: String)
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
/// - **rien ne part en clair dans une conversation chiffrée** : le refus est LOCAL, avant tout relevé ; une conversation
///   qui PASSE en chiffré pendant le partage l'arrête aussitôt ; et la passerelle refuse aussi (#13365, #23862) ;
/// - **l'appareil ne suit rien tant que la passerelle n'a pas ouvert le partage** : le démarrage attend son accusé, un
///   refus remonte avec son code, et un accusé perdu arrête le partage par prudence ;
/// - **une fin décidée par la passerelle est suivie, et fermée des deux côtés** : `location:live-stopped` qui me nomme
///   arrête le partage local ET émet un arrêt — l'événement peut être celui d'une session plus ancienne que l'accusé
///   qui l'a doublé, et l'arrêt referme alors ce que la passerelle tiendrait encore (#23862) ;
/// - **une socket perdue arrête tout** : la passerelle ferme les sessions de la socket morte, et ce qui a été manqué
///   pendant la coupure (un arrêt, un passage en chiffré) ne se rattrape pas ; rien n'est donc republié sur une session
///   que la passerelle ne connaît plus ;
/// - **un refus passager ne coupe pas un partage sain** : seul un refus CODÉ arrête le partage qu'un renouvellement
///   remplaçait, et le refus d'un clair (`E2EE_PLAINTEXT_REFUSED`) verrouille la conversation comme chiffrée ;
/// - **deux démarrages d'une même conversation passent l'un après l'autre** : le second n'émet qu'une fois le premier
///   conclu, et un démarrage remplacé ne ferme jamais celui qui le remplace (#23861) ;
/// - **la précision est celle du partage** : figée au démarrage, elle peut se resserrer si le réglage devient plus
///   grossier, et le resserrement reste acquis, renouvellement compris ; un partage « Ville » ne révèle jamais la rue ;
/// - **la cellule publiée tient** (`LocationPrecision.coarsened(…holding:)`) contre le bruit GPS à une frontière ;
/// - **le débit est celui du partage de personne à personne** (`SharedLocationUpdateGate`) ;
/// - **il s'arrête seul à l'échéance**, sans couper un renouvellement en cours, et un arrêt demandé PENDANT le
///   démarrage l'emporte ;
/// - **le dernier partage arrêté rend l'appareil**, et un changement de compte arrête tout sans rien émettre au nom du
///   compte suivant.
///
/// Ce qu'il ne fait PAS : il ne suit l'appareil que « pendant l'utilisation », et il ne survit pas à une socket perdue —
/// passage en arrière-plan, changement de réseau ou reconnexion forcée ARRÊTENT le partage, ils ne le suspendent pas
/// (la reprise est #23881). L'arrière-plan exige le mode `location` et l'autorisation « Toujours », une décision produit
/// et de revue App Store.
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
            .eraseToAnyPublisher(),
        endings: MessageSocketManager.shared.liveLocationStopped
            .map { LiveLocationShareEnding.stopped(conversationId: $0.conversationId, userId: $0.userId) }
            .merge(with: ConversationEncryptionChannel.shared.changed
                .filter { EndToEndSendGate.requiresSeal(conversationEncryptionModes: [$0.mode]) }
                .map { LiveLocationShareEnding.encrypted(conversationId: $0.conversationId) })
            .receive(on: DispatchQueue.main)
            .eraseToAnyPublisher(),
        disconnections: MessageSocketManager.shared.$isConnected
            .removeDuplicates()
            .dropFirst()
            .filter { !$0 }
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
    /// Ce qui retire un démarrage (arrêt, chiffrement, socket perdue, abandon) le retire POUR DE BON : un démarrage plus
    /// récent ne le fait pas renaître en « remplacé ». Un retrait avance l'époque de la conversation, ou toutes.
    private var withdrawals: [String: Int] = [:]
    private var generation = 0
    private var turns: [String: Task<ConversationLiveLocationStartOutcome, Never>] = [:]
    private var encrypted: Set<String> = []
    private var lastSent: [String: SharedLocationUpdateGate.Sent] = [:]
    private var deadlines: [String: AnyCancellable] = [:]
    private var following = Set<AnyCancellable>()
    private var watches = Set<AnyCancellable>()

    nonisolated deinit {}

    init(
        fixes: SharedLocationFixProviding,
        battery: BatteryDeviceReading,
        network: @escaping @MainActor () -> NetworkCondition,
        sender: LocationServiceProviding,
        precision: @escaping @MainActor () -> LocationPrecision,
        currentAccount: @escaping @MainActor () -> String?,
        accountChanges: AnyPublisher<Void, Never> = Empty().eraseToAnyPublisher(),
        endings: AnyPublisher<LiveLocationShareEnding, Never> = Empty().eraseToAnyPublisher(),
        disconnections: AnyPublisher<Void, Never> = Empty().eraseToAnyPublisher(),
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
        accountChanges
            .sink { [weak self] _ in self?.accountDidChange() }
            .store(in: &watches)
        endings
            .sink { [weak self] ending in self?.handle(ending) }
            .store(in: &watches)
        disconnections
            .sink { [weak self] _ in self?.abandon() }
            .store(in: &watches)
    }

    // MARK: Démarrer

    /// Démarre (ou remplace) mon partage dans cette conversation, une fois que la passerelle l'a ouvert. Les démarrages
    /// d'une même conversation passent l'un après l'autre.
    func start(conversationId: String, durationMinutes: Int, isEndToEnd: Bool) async -> ConversationLiveLocationStartOutcome {
        guard !isEndToEnd, !encrypted.contains(conversationId) else {
            encrypted.insert(conversationId)
            closeForEncryption(conversationId)
            return .endToEndEncrypted
        }
        let account = currentAccount()
        if owner != nil, owner != account { releaseShares() }
        let attempt = Attempt(
            conversationId: conversationId,
            token: UUID(),
            account: account,
            durationMinutes: durationMinutes,
            epoch: epoch(of: conversationId)
        )
        starting[conversationId] = attempt.token
        let previous = turns[conversationId]
        let turn = Task { [weak self] () -> ConversationLiveLocationStartOutcome in
            _ = await previous?.value
            guard let self else { return .cancelled }
            return await self.run(attempt)
        }
        turns[conversationId] = turn
        let outcome = await turn.value
        if turns[conversationId] == turn { turns[conversationId] = nil }
        return outcome
    }

    private struct Attempt {
        let conversationId: String
        let token: UUID
        let account: String?
        let durationMinutes: Int
        let epoch: Epoch
    }

    private struct Epoch: Equatable {
        let generation: Int
        let withdrawals: Int
    }

    private func epoch(of conversationId: String) -> Epoch {
        Epoch(generation: generation, withdrawals: withdrawals[conversationId, default: 0])
    }

    private func withdraw(_ conversationId: String) {
        starting[conversationId] = nil
        withdrawals[conversationId, default: 0] += 1
    }

    /// Où en est un démarrage : toujours voulu, remplacé par un démarrage plus récent, ou retiré (arrêt, compte changé).
    private enum Standing: Equatable {
        case wanted
        case superseded
        case withdrawn
    }

    private func standing(of attempt: Attempt) -> Standing {
        guard currentAccount() == attempt.account, epoch(of: attempt.conversationId) == attempt.epoch else { return .withdrawn }
        switch starting[attempt.conversationId] {
        case attempt.token: return .wanted
        case nil: return .withdrawn
        default: return .superseded
        }
    }

    private func run(_ attempt: Attempt) async -> ConversationLiveLocationStartOutcome {
        let id = attempt.conversationId
        guard standing(of: attempt) == .wanted else { return .cancelled }
        let fixResult = await fixes.currentFix()
        guard standing(of: attempt) == .wanted else { return .cancelled }
        let chosen = shares[id].map { $0.precision.coarser(precision()) } ?? precision()
        guard case .fix(let raw) = fixResult, let published = Self.coarsened(raw, at: chosen, holding: heldCell(id)) else {
            starting[id] = nil
            return fixResult == .denied ? .locationDenied : .locationUnavailable
        }
        let verdict = await sender.startLiveLocationConfirmed(
            conversationId: id,
            latitude: published.latitude,
            longitude: published.longitude,
            durationMinutes: attempt.durationMinutes,
            device: deviceState()
        )
        return conclude(attempt, verdict: verdict, published: published, precision: chosen)
    }

    /// Ce que l'accusé décide. Un démarrage REMPLACÉ conclut comme les autres : le suivant n'émet qu'après lui, et la
    /// passerelle remplace la session en silence ; il ne ferme donc jamais celle qui le remplace.
    private func conclude(
        _ attempt: Attempt,
        verdict: LiveLocationStartVerdict,
        published: SharedLocationFix,
        precision chosen: LocationPrecision
    ) -> ConversationLiveLocationStartOutcome {
        let id = attempt.conversationId
        switch standing(of: attempt) {
        case .withdrawn:
            if verdict == .started || verdict == .unconfirmed, currentAccount() == attempt.account {
                sender.stopLiveLocation(conversationId: id)
            }
            return .cancelled
        case .wanted:
            starting[id] = nil
        case .superseded:
            break
        }
        switch verdict {
        case .started:
            record(attempt, published: published, precision: chosen)
            return .started
        case .refused(let code):
            refuse(id, code: code)
            return .refused(code: code)
        case .offline:
            return .offline
        case .unconfirmed:
            sender.stopLiveLocation(conversationId: id)
            if shares[id] != nil { end(id) }
            return .unconfirmed
        }
    }

    /// Un refus laisse la session d'avant ouverte côté passerelle : il n'arrive qu'avant l'ouverture. Un refus sans code
    /// (débit, audience introuvable) est passager et ne coupe donc pas le partage en cours ; un refus codé le juge
    /// inadmissible et l'arrête. Le refus d'un clair dit que la conversation est chiffrée.
    private func refuse(_ conversationId: String, code: String?) {
        if code == EndToEndSendGate.serverPlaintextRefusalCode {
            encrypted.insert(conversationId)
            closeForEncryption(conversationId)
            return
        }
        guard code != nil, shares[conversationId] != nil else { return }
        sender.stopLiveLocation(conversationId: conversationId)
        end(conversationId)
    }

    private func record(_ attempt: Attempt, published: SharedLocationFix, precision chosen: LocationPrecision) {
        let id = attempt.conversationId
        let startedAt = now()
        owner = attempt.account
        lastSent[id] = .init(fix: published, at: startedAt)
        let share = ConversationLiveLocationShare(
            conversationId: id,
            durationMinutes: attempt.durationMinutes,
            startedAt: startedAt,
            expiresAt: startedAt.addingTimeInterval(TimeInterval(attempt.durationMinutes) * 60),
            precision: chosen,
            origin: published
        )
        shares[id] = share
        armDeadline(for: share)
        startFollowing()
    }

    // MARK: Arrêter

    /// Arrête mon partage dans cette conversation, y compris un démarrage encore en cours ; le dernier arrêté rend
    /// l'appareil.
    func stop(conversationId: String) {
        withdraw(conversationId)
        guard shares[conversationId] != nil else { return }
        sender.stopLiveLocation(conversationId: conversationId)
        end(conversationId)
    }

    /// Tout s'arrête ICI, démarrages en cours compris, sans rien émettre ; un démarrage que la passerelle ouvrirait
    /// encore est refermé à son accusé. C'est aussi ce que fait une socket perdue : la passerelle a fermé les sessions
    /// qu'elle portait.
    func abandon() {
        starting = [:]
        generation += 1
        releaseShares()
    }

    /// Le compte a changé : les partages du compte parti s'arrêtent sans rien émettre — la socket appartient désormais
    /// au compte suivant, et la passerelle ferme la session du compte parti à sa déconnexion ou à son terme (#18166).
    /// Un démarrage du compte suivant n'est pas touché ; ceux du compte parti se retirent d'eux-mêmes (`standing`).
    private func accountDidChange() {
        guard let owner, owner != currentAccount() else { return }
        releaseShares()
    }

    private func releaseShares() {
        shares = [:]
        lastSent = [:]
        deadlines = [:]
        owner = nil
        guard !following.isEmpty else { return }
        following.removeAll()
        fixes.stopFollowing()
    }

    // MARK: Ce que la passerelle décide

    private func handle(_ ending: LiveLocationShareEnding) {
        switch ending {
        case .stopped(let id, let userId):
            // Un arrêt qui me nomme ferme mon partage ICI et LÀ-BAS : rien ne dit qu'il vise la session que l'accusé le
            // plus récent a ouverte, donc on retire aussi un renouvellement en cours, que son accusé refermera. Sans
            // partage, il vise la session d'un autre appareil, que mon démarrage remplacera.
            guard userId == owner, shares[id] != nil else { return }
            stop(conversationId: id)
        case .encrypted(let id):
            encrypted.insert(id)
            closeForEncryption(id)
        }
    }

    /// Une conversation chiffrée de bout en bout ne reçoit plus aucune coordonnée en clair : le démarrage en cours est
    /// retiré, le partage en cours arrêté (l'arrêt ne porte aucune coordonnée).
    private func closeForEncryption(_ conversationId: String) {
        withdraw(conversationId)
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
        guard !shares.isEmpty else { return }
        guard currentAccount() == owner else {
            releaseShares()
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
        if chosen != share.precision { shares[id] = share.narrowed(to: chosen) }
        guard let published = Self.coarsened(fix, at: chosen, holding: heldCell(id)),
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

    private func heldCell(_ conversationId: String) -> (latitude: Double, longitude: Double)? {
        lastSent[conversationId].map { (latitude: $0.fix.latitude, longitude: $0.fix.longitude) }
    }

    // MARK: Échéance

    private func armDeadline(for share: ConversationLiveLocationShare) {
        let delay = max(0, share.expiresAt.timeIntervalSince(now()))
        let id = share.conversationId
        deadlines[id] = wakes.schedule(after: delay) { [weak self] in
            guard let self, self.shares[id]?.expiresAt == share.expiresAt else { return }
            self.expire(id)
        }
    }

    /// L'échéance met fin au partage sans toucher un renouvellement en cours : celui-ci remplacera la session côté
    /// passerelle, et un arrêt émis maintenant pourrait la fermer derrière lui. La passerelle tient sa propre échéance.
    private func expire(_ conversationId: String) {
        if starting[conversationId] == nil { sender.stopLiveLocation(conversationId: conversationId) }
        end(conversationId)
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
