import Foundation
import Combine
import MeeshySDK
import os
#if canImport(UIKit)
import UIKit
#endif

/// Là où une surface dépose ce qu'elle a compté : une vue, l'impression d'un
/// détail, le premier contact d'une session.
protocol AudienceEventsRecording: AnyObject {
    @MainActor func record(_ events: [SocialEvent])
    /// `companion` est interrogé à chaque lot qui part, tant qu'il existe : la
    /// file ne le retient pas.
    @MainActor func carry(_ companion: any AudienceLotCompanion)
    /// Le lot part maintenant, avec tout ce qui attend.
    @MainActor func flushNow() async
}

/// Une file qui garde elle-même ce qu'elle a compté — les impressions d'une
/// surface (`ImpressionBatcher`) — et le confie au lot du compte quand il part,
/// au lieu de payer sa propre requête (#26654).
@MainActor
protocol AudienceLotCompanion: AnyObject {
    /// Vrai si un lot qui part maintenant aurait quelque chose à prendre.
    var hasReadyEvents: Bool { get }
    /// Confie au plus `room` événements prêts.
    func board(atMost room: Int) -> AudienceCargo
    /// L'app quitte le premier plan : ce qui attendait encore l'écran est prêt.
    func releaseOnScreen()
}

/// Ce qu'une file confie à un lot, et comment elle le reprend si le lot
/// n'arrive pas — sous les mêmes identifiants, que la passerelle déduplique.
struct AudienceCargo {
    let events: [StampedSocialEvent]
    let takeBack: @MainActor () -> Void
    /// Le lot est arrivé, ou refusé pour de bon : la file peut oublier.
    let settle: @MainActor () -> Void
}

/// Un événement qui a déjà sa trace durable ailleurs (la vue d'une story dans
/// l'outbox). La file l'emporte dans son lot ; reçu, elle le dit pour que la
/// trace s'efface. Pas reçu, elle l'oublie : la trace le rejoue, sous la même
/// enveloppe.
struct DurableSocialEvent {
    let stamped: StampedSocialEvent
    let whenReceived: @MainActor () async -> Void

    init(stamped: StampedSocialEvent, whenReceived: @escaping @MainActor () async -> Void) {
        self.stamped = stamped
        self.whenReceived = whenReceived
    }
}

/// Les événements d'audience d'un COMPTE partent en un lot par fenêtre (#26654).
///
/// Balayer un réel envoyait trois requêtes : la mesure du réel quitté, le
/// premier contact du suivant, sa vue. Les trois naissent dans le même geste ;
/// elles attendent ici `window`, puis partent ensemble. La fenêtre s'ouvre au
/// premier événement et ne se réarme pas : une vue prévient l'auteur et marque
/// lues les notifications du post, son retard est donc borné.
///
/// L'impression d'un réel quitté voyage dans le même lot : sa file la garde et
/// la mesure, celle-ci l'emporte (`AudienceLotCompanion`).
///
/// Cinq règles tiennent le regroupement :
/// 1. chaque événement garde l'enveloppe posée quand il est DÉPOSÉ (#10500) :
///    un lot rejoué après une panne porte les mêmes `eventId` ;
/// 2. les mesures (`dwell`) restent dans `EngagementOutbox`, et les
///    impressions dans la file de leur surface, leurs sources durables : seul
///    l'envoi est regroupé, jamais la persistance ;
/// 3. une carte encore à l'écran garde son impression : la fenêtre couperait sa
///    mesure de visibilité. Elle part quand la carte sort, ou quand l'app
///    quitte le premier plan ;
/// 4. un premier contact ne rejoint les autres qu'une fois que la passerelle a
///    annoncé qu'elle le connaît. Une plus ancienne refuserait le lot entier ;
/// 5. ce qui arrive PENDANT un envoi attend sa propre fenêtre. Repris aussitôt,
///    un défilement continu coûterait un lot par aller-retour du réseau.
///
/// La vue d'une story garde sa ligne d'outbox, retirée quand le lot est reçu
/// (`DurableSocialEvent`).
@MainActor
final class AudienceEventsQueue: AudienceEventsRecording {
    // iOS 26.1 : deinit synthétisée ISOLÉE → double-free au démontage hors
    // d'une tâche. Garde : MainActorDeinitSourceGuardTests.
    nonisolated deinit {}

    static let shared = AudienceEventsQueue()

    /// Le plafond d'un lot de `POST /social/events`.
    static let lotCap = 200
    /// Au-delà, les plus anciens tombent : un compteur ne justifie pas une file
    /// sans borne hors ligne.
    static let waitingCap = 500

    private static let logger = MeeshyLog.logger(.engagement)

    private struct WeakCompanion {
        weak var value: (any AudienceLotCompanion)?
    }

    private let postService: PostServiceProviding
    private let outbox: EngagementOutbox
    private let accountId: @MainActor () -> String?
    private let isOnline: @MainActor () -> Bool
    private let retryLater: @MainActor () -> Void
    private let window: Duration
    private let clock: @MainActor () -> Date

    private var waiting: [StampedSocialEvent] = []
    private var companions: [WeakCompanion] = []
    /// Les files à servir au lot suivant, retenues jusque-là : une surface qui se
    /// ferme pendant un envoi emporterait sinon ses impressions avec elle.
    private var heldCompanions: [any AudienceLotCompanion] = []
    /// Le compte sous lequel ce qui attend a été VU : rien ne part sous le
    /// jeton d'un autre.
    private var owner: String?
    /// Ce qui attend ET a une trace durable, par `eventId`.
    private var durable: [String: @MainActor () async -> Void] = [:]
    private var timer: Task<Void, Never>?
    private var isDraining = false
    private var mustDrainAgain = false
    /// Le dernier lot était plein : ce qui attendait n'y a peut-être pas tenu.
    private var lotWasFull = false
    private var wasInterrupted = false
    private var mergesFirstContact = false
    private var cancellables = Set<AnyCancellable>()

    init(
        postService: PostServiceProviding = PostService.shared,
        outbox: EngagementOutbox = .shared,
        accountId: @escaping @MainActor () -> String? = { AuthManager.shared.currentUser?.id },
        isOnline: @escaping @MainActor () -> Bool = { NetworkConditionMonitor.shared.isOnline },
        retryLater: @escaping @MainActor () -> Void = { EngagementRetryScheduler.shared.scheduleSoon() },
        window: Duration = .seconds(1),
        clock: @escaping @MainActor () -> Date = { Date() },
        notifications: NotificationCenter = .default
    ) {
        self.postService = postService
        self.outbox = outbox
        self.accountId = accountId
        self.isOnline = isOnline
        self.retryLater = retryLater
        self.window = window
        self.clock = clock
        subscribeToAppLifecycle(on: notifications)
    }

    var waitingEvents: [StampedSocialEvent] { waiting }

    func record(_ events: [SocialEvent]) {
        let now = clock()
        deposit(events.map { StampedSocialEvent.stamping($0, at: now) })
    }

    /// Dépose un événement déjà enregistré ailleurs, sous l'enveloppe de sa trace.
    func record(_ event: DurableSocialEvent) {
        adoptCurrentAccount()
        durable[event.stamped.stamp.eventId] = event.whenReceived
        deposit([event.stamped])
    }

    private func adoptCurrentAccount() {
        let account = accountId()
        guard account != owner else { return }
        waiting.removeAll()
        durable.removeAll()
        owner = account
    }

    private func deposit(_ events: [StampedSocialEvent]) {
        guard !events.isEmpty else { return }
        adoptCurrentAccount()
        let wasBelowCap = waiting.count < Self.lotCap
        waiting = Array((waiting + events).suffix(Self.waitingCap))
        if wasBelowCap, waiting.count >= Self.lotCap {
            Task { await flushNow() }
        } else {
            sendSoon()
        }
    }

    func carry(_ companion: any AudienceLotCompanion) {
        companions = companions.filter { $0.value != nil } + [WeakCompanion(value: companion)]
    }

    /// Ouvre la fenêtre d'envoi si aucune n'est ouverte.
    func sendSoon() {
        guard timer == nil else { return }
        timer = Task { [weak self] in
            guard let self else { return }
            guard await cancellableSleep(for: self.window), !Task.isCancelled else { return }
            self.timer = nil
            await self.flushNow()
        }
    }

    /// Envoie tout ce qui attend, mesures durables comprises. Un appel arrivé
    /// pendant un envoi est repris par celui-ci, avec les files qui existent à
    /// cet instant.
    func flushNow() async {
        timer?.cancel()
        timer = nil
        guard isOnline() else {
            dropDurable()
            retryLater()
            return
        }
        guard !isDraining else {
            mustDrainAgain = true
            heldCompanions = companions.compactMap { $0.value }
            return
        }
        isDraining = true
        repeat {
            mustDrainAgain = false
            await drain()
        } while mustDrainAgain && !wasInterrupted && !Task.isCancelled
        isDraining = false
        heldCompanions = []
        if wasInterrupted || Task.isCancelled { retryLater() }
    }

    // MARK: - Interne

    /// Envoie ce qui attend, en autant de lots pleins qu'il faut. Un lot qui n'est
    /// pas plein a tout pris : ce qui est arrivé depuis a ouvert sa fenêtre.
    private func drain() async {
        wasInterrupted = false
        lotWasFull = true
        let account = accountId()
        let dispatcher = EngagementDispatcher(
            record: { sessions in
                guard await self.deliver(sessions) else { throw UndeliveredSessions() }
            },
            currentUserId: { account })
        await outbox.flush { sessions in await dispatcher.dispatch(sessions) }
        while lotWasFull, hasSomethingToSend, !wasInterrupted, !Task.isCancelled {
            _ = await deliver([])
        }
    }

    private var hasSomethingToSend: Bool {
        !waiting.isEmpty || companions.contains { $0.value?.hasReadyEvents == true }
    }

    /// Un lot : ce qui attend, les mesures que l'outbox vient de lire, et les
    /// impressions prêtes de chaque surface dans la place qui reste. Rend `true`
    /// quand la passerelle a reçu ces mesures.
    private func deliver(_ sessions: [EngagementSession]) async -> Bool {
        let now = clock()
        let sender = accountId()
        let lot = takeWaiting(atMost: Self.lotCap - sessions.count, for: sender)
        let cargos = boardCompanions(atMost: Self.lotCap - sessions.count - lot.count)
        let counted = lot.filter { !$0.event.isFirstContact }
        let firstContacts = lot.filter(\.event.isFirstContact)
        let measures = sessions.map { StampedSocialEvent.stamping(.dwell($0), at: now) }
        let impressions = cargos.flatMap { $0.events }
        lotWasFull = lot.count + measures.count + impressions.count >= Self.lotCap

        let fates: [Fate]
        if mergesFirstContact {
            fates = await send([counted, measures, impressions, firstContacts], as: sender)
        } else {
            let common = await send([counted, measures, impressions], as: sender)
            let isCut = common.contains(.unsent)
            fates = common + [isCut ? .unsent : await post(firstContacts, as: sender)]
        }

        wasInterrupted = fates.contains(.unsent)
        let traces = releaseTraces(of: counted)
        let lost = (fates[0] == .unsent ? counted : []) + (fates[3] == .unsent ? firstContacts : [])
        keep(lost.filter { traces[$0.stamp.eventId] == nil }, of: sender)
        cargos.forEach { fates[2] == .unsent ? $0.takeBack() : $0.settle() }
        if fates[0] == .received { for whenReceived in traces.values { await whenReceived() } }
        return fates[1] == .received
    }

    /// Ceux de ces événements qui ont leur trace ailleurs. Reçus ou non, ils
    /// ont quitté cette file.
    private func releaseTraces(of events: [StampedSocialEvent]) -> [String: @MainActor () async -> Void] {
        let ids = Set(events.map(\.stamp.eventId))
        let traces = durable.filter { ids.contains($0.key) }
        durable = durable.filter { !ids.contains($0.key) }
        return traces
    }

    /// Ce qui a sa trace ailleurs n'attend pas le réseau ici : il repartirait
    /// deux fois.
    private func dropDurable() {
        waiting.removeAll { durable[$0.stamp.eventId] != nil }
        durable.removeAll()
    }

    private func boardCompanions(atMost room: Int) -> [AudienceCargo] {
        var room = room
        return companions.compactMap { companion in
            guard room > 0, let cargo = companion.value?.board(atMost: room), !cargo.events.isEmpty else { return nil }
            room -= cargo.events.count
            return cargo
        }
    }

    /// Envoie des familles d'événements dans UNE requête et rend le sort de
    /// chacune. Un refus définitif vise le lot entier : chaque famille repart
    /// alors seule, pour qu'aucune n'emporte les autres.
    private func send(_ families: [[StampedSocialEvent]], as sender: String?) async -> [Fate] {
        let fate = await post(families.flatMap { $0 }, as: sender)
        guard fate == .refused, families.filter({ !$0.isEmpty }).count > 1 else {
            return families.map { $0.isEmpty ? .received : fate }
        }
        mergesFirstContact = false
        var fates: [Fate] = []
        for family in families { fates.append(await post(family, as: sender)) }
        return fates
    }

    private func post(_ events: [StampedSocialEvent], as sender: String?) async -> Fate {
        guard !events.isEmpty else { return .received }
        // Le compte a pu changer pendant la requête précédente du même lot.
        guard accountId() == sender else { return .unsent }
        do {
            let receipt = try await postService.recordSocialEvents(events, credential: .account)
            mergesFirstContact = receipt.acceptsFirstContact
            return .received
        } catch APIError.decodingError {
            // Une réponse 2xx illisible : le serveur a déjà compté.
            return .received
        } catch MeeshyError.auth {
            // La session a expiré : ce qui a été vu l'a été, et repart une fois
            // le compte reconnecté (#10398). La route ne le dit pas par un 401 :
            // `UnadmittedSession` traduit son refus.
            Self.logger.debug("audience lot kept until the session is renewed (\(events.count, privacy: .public) events)")
            return .unsent
        } catch where SocialEventsDispatch.isPermanentRefusal(error) || Self.isPermanentRejection(error) {
            Self.logger.error("audience lot refused (\(events.count, privacy: .public) events): \(error.localizedDescription, privacy: .public)")
            return .refused
        } catch {
            Self.logger.debug("audience lot kept for retry (\(events.count, privacy: .public) events): \(error.localizedDescription, privacy: .public)")
            return .unsent
        }
    }

    /// Un refus que le rejeu ne changera jamais : un 4xx hors 408/429, le lot
    /// lui-même est invalide. Le réseau, les 5xx, les 429 restent rejouables.
    private static func isPermanentRejection(_ error: Error) -> Bool {
        guard case APIError.serverError(let code, _) = error else { return false }
        return (400..<500).contains(code) && code != 408 && code != 429
    }

    private func takeWaiting(atMost room: Int, for sender: String?) -> [StampedSocialEvent] {
        guard owner == sender else {
            waiting.removeAll()
            durable.removeAll()
            return []
        }
        let taken = Array(waiting.prefix(max(0, room)))
        waiting.removeFirst(taken.count)
        return taken
    }

    /// Ce qu'une panne a gardé revient en tête de la file de SON compte.
    private func keep(_ events: [StampedSocialEvent], of sender: String?) {
        guard !events.isEmpty, sender == owner else { return }
        waiting = Array((events + waiting).suffix(Self.waitingCap))
    }

    /// Les cartes encore à l'écran partent avec la mesure faite jusque-là, dans
    /// le même lot que le reste : rien ne garantit que l'app revienne.
    private func leaveForeground() async {
        companions.forEach { $0.value?.releaseOnScreen() }
        await flushNow()
    }

    private func subscribeToAppLifecycle(on notifications: NotificationCenter) {
        #if canImport(UIKit)
        for name in [UIApplication.willResignActiveNotification,
                     UIApplication.didEnterBackgroundNotification] {
            notifications.publisher(for: name)
                .map { _ in () }
                .relay(through: OrderedEventLane()) { [weak self] _ in await self?.leaveForeground() }
                .store(in: &cancellables)
        }
        #endif
    }
}

/// Le sort d'une famille d'événements dans un lot.
nonisolated private enum Fate: Equatable {
    case received
    case refused
    case unsent
}

/// Les mesures restent dans l'outbox, qui les reprendra après son délai.
nonisolated private struct UndeliveredSessions: Error {}
