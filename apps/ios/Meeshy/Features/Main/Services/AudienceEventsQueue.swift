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

/// Une file d'impressions que le lot commun peut emporter (`ImpressionBatcher`).
/// La file garde sa persistance : ce qui part y reste écrit jusqu'au verdict.
@MainActor
protocol PendingImpressionsSource: AnyObject {
    /// Les impressions prêtes, `limit` au plus. Une carte encore en train de se
    /// mesurer attend, sauf `includingUnmeasured`.
    func takeImpressions(atMost limit: Int, includingUnmeasured: Bool) -> [StampedSocialEvent]
    func settleImpressions(_ eventIds: Set<String>, received: Bool)
}

/// Les événements d'audience d'un COMPTE partent en un lot par fenêtre (#26654).
///
/// Balayer un réel envoyait trois requêtes : la mesure du réel quitté, le
/// premier contact du suivant, sa vue. Les trois naissent dans le même geste ;
/// elles attendent ici `window`, puis partent ensemble. La fenêtre s'ouvre au
/// premier événement et ne se réarme pas : une vue prévient l'auteur et marque
/// lues les notifications du post, son retard est donc borné.
///
/// Trois règles tiennent le regroupement :
/// 1. chaque événement garde l'enveloppe posée quand il est DÉPOSÉ (#10500) :
///    un lot rejoué après une panne porte les mêmes `eventId` ;
/// 2. les mesures (`dwell`) restent dans `EngagementOutbox`, leur source
///    durable : seul l'envoi est regroupé, jamais la persistance ;
/// 3. un premier contact ne rejoint les autres qu'une fois que la passerelle a
///    annoncé qu'elle le connaît. Une plus ancienne refuserait le lot entier.
///
/// Les impressions des listes gardent leur file durable (`ImpressionBatcher`)
/// et montent dans chaque lot qui part. Une carte dont la visibilité se mesure
/// encore attend le suivant : l'emporter figerait une mesure trop courte. La
/// vue d'une story garde sa ligne d'outbox, retirée quand le lot est reçu.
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

    private let postService: PostServiceProviding
    private let outbox: EngagementOutbox
    private let accountId: @MainActor () -> String?
    private let isOnline: @MainActor () -> Bool
    private let retryLater: @MainActor () -> Void
    private let window: Duration
    private let clock: @MainActor () -> Date

    private var waiting: [StampedSocialEvent] = []
    /// Le compte sous lequel ce qui attend a été VU : rien ne part sous le
    /// jeton d'un autre.
    private var owner: String?
    /// Ce qui attend ET a une trace durable, par `eventId`.
    private var durable: [String: @MainActor () async -> Void] = [:]
    private var sources: [WeakImpressionsSource] = []
    /// Les files dont la surface se ferme : tenues jusqu'au prochain envoi, et
    /// prises en entier.
    private var leaving: [any PendingImpressionsSource] = []
    private var takesUnmeasured = false
    private var timer: Task<Void, Never>?
    private var isDraining = false
    private var mustDrainAgain = false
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
        clock: @escaping @MainActor () -> Date = { Date() }
    ) {
        self.postService = postService
        self.outbox = outbox
        self.accountId = accountId
        self.isOnline = isOnline
        self.retryLater = retryLater
        self.window = window
        self.clock = clock
        subscribeToAppLifecycle()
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

    /// Une file d'impressions rejoint les lots du compte. Tenue faiblement :
    /// elle vit et meurt avec sa surface.
    func join(_ source: any PendingImpressionsSource) {
        sources = sources.filter { $0.source != nil && $0.source !== source } + [WeakImpressionsSource(source: source)]
    }

    /// La surface de `source` se ferme : ses impressions partent avec la mesure
    /// que la fermeture vient de déposer, dans la fenêtre.
    func sendSoon(carrying source: any PendingImpressionsSource) {
        retain(source)
        sendSoon()
    }

    /// Les impressions de `source` ont assez attendu : elles partent maintenant,
    /// avec tout ce qui attend.
    func flushNow(carrying source: any PendingImpressionsSource) async {
        retain(source)
        await flushNow()
    }

    private func retain(_ source: any PendingImpressionsSource) {
        guard !leaving.contains(where: { $0 === source }) else { return }
        leaving.append(source)
    }

    /// Envoie tout ce qui attend, mesures durables comprises. Un appel arrivé
    /// pendant un envoi est repris par celui-ci.
    func flushNow() async {
        timer?.cancel()
        timer = nil
        guard isOnline() else {
            leaving.removeAll()
            takesUnmeasured = false
            dropDurable()
            retryLater()
            return
        }
        guard !isDraining else { mustDrainAgain = true; return }
        isDraining = true
        repeat {
            mustDrainAgain = false
            await drain()
        } while mustDrainAgain && !wasInterrupted && !Task.isCancelled
        isDraining = false
        leaving.removeAll()
        takesUnmeasured = false
        if wasInterrupted { retryLater() }
    }

    // MARK: - Interne

    private func drain() async {
        wasInterrupted = false
        let account = accountId()
        let dispatcher = EngagementDispatcher(
            record: { sessions in
                guard await self.deliver(sessions) else { throw UndeliveredSessions() }
            },
            currentUserId: { account })
        await outbox.flush { sessions in await dispatcher.dispatch(sessions) }
        var impressions = takeImpressions(atMost: Self.lotCap)
        while !(waiting.isEmpty && impressions.isEmpty), !wasInterrupted, !Task.isCancelled {
            _ = await deliver([], impressions: impressions)
            impressions = wasInterrupted ? [] : takeImpressions(atMost: Self.lotCap)
        }
        settle(impressions, .unsent)
    }

    /// Un lot : ce qui attend, plus les mesures que l'outbox vient de lire.
    /// Rend `true` quand la passerelle a reçu ces mesures.
    private func deliver(_ sessions: [EngagementSession], impressions carried: [StampedSocialEvent]? = nil) async -> Bool {
        let now = clock()
        let sender = accountId()
        let lot = takeWaiting(atMost: Self.lotCap - sessions.count - (carried?.count ?? 0), for: sender)
        let impressions = carried ?? takeImpressions(atMost: Self.lotCap - sessions.count - lot.count)
        let counted = lot.filter { !$0.event.isFirstContact }
        let firstContacts = lot.filter(\.event.isFirstContact)
        let measures = sessions.map { StampedSocialEvent.stamping(.dwell($0), at: now) }

        let fates: [Fate]
        if mergesFirstContact {
            fates = await send([counted, measures, impressions, firstContacts])
        } else {
            let common = await send([counted, measures, impressions])
            let isCut = common.contains(.unsent)
            fates = common + [isCut ? .unsent : await post(firstContacts)]
        }

        wasInterrupted = fates.contains(.unsent)
        settle(impressions, fates[2])
        let lost = (fates[0] == .unsent ? counted : []) + (fates[3] == .unsent ? firstContacts : [])
        let traced = releaseTraces(of: counted)
        keep(lost.filter { traced[$0.stamp.eventId] == nil }, of: sender)
        if fates[0] == .received { for whenReceived in traced.values { await whenReceived() } }
        return fates[1] == .received
    }

    /// Envoie des familles d'événements dans UNE requête et rend le sort de
    /// chacune. Un refus définitif vise le lot entier : chaque famille repart
    /// alors seule, pour qu'aucune n'emporte les autres.
    private func send(_ families: [[StampedSocialEvent]]) async -> [Fate] {
        let fate = await post(families.flatMap { $0 })
        guard fate == .refused, families.filter({ !$0.isEmpty }).count > 1 else {
            return families.map { $0.isEmpty ? .received : fate }
        }
        mergesFirstContact = false
        var fates: [Fate] = []
        for family in families { fates.append(await post(family)) }
        return fates
    }

    private func post(_ events: [StampedSocialEvent]) async -> Fate {
        guard !events.isEmpty else { return .received }
        do {
            let receipt = try await postService.recordSocialEvents(events, credential: .account)
            mergesFirstContact = receipt.acceptsFirstContact
            return .received
        } catch APIError.decodingError {
            // Une réponse 2xx illisible : le serveur a déjà compté.
            return .received
        } catch where SocialEventsDispatch.isPermanentRefusal(error) || ImpressionBatcher.isPermanentRejection(error) {
            Self.logger.error("audience lot refused (\(events.count, privacy: .public) events): \(error.localizedDescription, privacy: .public)")
            return .refused
        } catch {
            Self.logger.debug("audience lot kept for retry (\(events.count, privacy: .public) events): \(error.localizedDescription, privacy: .public)")
            return .unsent
        }
    }

    /// Une impression montrée par deux files (une surface remontée relit la même
    /// persistance) ne part qu'une fois.
    private func takeImpressions(atMost limit: Int) -> [StampedSocialEvent] {
        sources = sources.filter { $0.source != nil }
        let known = leaving + sources.compactMap(\.source).filter { source in !leaving.contains { $0 === source } }
        return known.reduce(into: []) { taken, source in
            let isLeaving = leaving.contains { $0 === source }
            let room = limit - taken.count
            guard room > 0 else { return }
            let ids = Set(taken.map(\.stamp.eventId))
            taken += source.takeImpressions(atMost: room, includingUnmeasured: isLeaving || takesUnmeasured)
                .filter { !ids.contains($0.stamp.eventId) }
        }
    }

    private func settle(_ impressions: [StampedSocialEvent], _ fate: Fate) {
        guard !impressions.isEmpty else { return }
        let ids = Set(impressions.map(\.stamp.eventId))
        let known = leaving + sources.compactMap(\.source)
        // Un refus définitif ne se rejoue pas : il vaut réception (#10398).
        known.forEach { $0.settleImpressions(ids, received: fate != .unsent) }
    }

    /// Ceux de ces événements qui ont leur trace ailleurs. Reçus ou non, ils
    /// ont quitté cette file.
    private func releaseTraces(of events: [StampedSocialEvent]) -> [String: @MainActor () async -> Void] {
        let ids = Set(events.map(\.stamp.eventId))
        let traced = durable.filter { ids.contains($0.key) }
        durable = durable.filter { !ids.contains($0.key) }
        return traced
    }

    /// Ce qui a sa trace ailleurs n'attend pas le réseau ici : il repartirait
    /// deux fois.
    private func dropDurable() {
        waiting.removeAll { durable[$0.stamp.eventId] != nil }
        durable.removeAll()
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

    /// L'app quitte l'écran : rien n'attend plus d'être mesuré.
    private func flushBeforeSuspension() async {
        takesUnmeasured = true
        await flushNow()
    }

    private func subscribeToAppLifecycle() {
        #if canImport(UIKit)
        for name in [UIApplication.willResignActiveNotification,
                     UIApplication.didEnterBackgroundNotification] {
            NotificationCenter.default.publisher(for: name)
                .map { _ in () }
                .relay(through: OrderedEventLane()) { [weak self] _ in await self?.flushBeforeSuspension() }
                .store(in: &cancellables)
        }
        #endif
    }
}

private struct WeakImpressionsSource {
    weak var source: (any PendingImpressionsSource)?
}

/// Le sort d'une famille d'événements dans un lot.
nonisolated private enum Fate: Equatable {
    case received
    case refused
    case unsent
}

/// Les mesures restent dans l'outbox, qui les reprendra après son délai.
nonisolated private struct UndeliveredSessions: Error {}
