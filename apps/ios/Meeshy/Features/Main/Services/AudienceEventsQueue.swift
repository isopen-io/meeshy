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
/// Les impressions des listes gardent leur file (`ImpressionBatcher`) : elles
/// attendent la mesure de visibilité de la carte, que cette fenêtre couperait.
/// La vue d'une story garde l'outbox hors ligne, qui part aussitôt.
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
        guard !events.isEmpty else { return }
        let account = accountId()
        if account != owner {
            waiting.removeAll()
            owner = account
        }
        let now = clock()
        let wasBelowCap = waiting.count < Self.lotCap
        waiting = Array((waiting + events.map { StampedSocialEvent.stamping($0, at: now) }).suffix(Self.waitingCap))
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

    /// Envoie tout ce qui attend, mesures durables comprises. Un appel arrivé
    /// pendant un envoi est repris par celui-ci.
    func flushNow() async {
        timer?.cancel()
        timer = nil
        guard isOnline() else { retryLater(); return }
        guard !isDraining else { mustDrainAgain = true; return }
        isDraining = true
        repeat {
            mustDrainAgain = false
            await drain()
        } while mustDrainAgain && !wasInterrupted && !Task.isCancelled
        isDraining = false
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
        while !waiting.isEmpty, !wasInterrupted, !Task.isCancelled {
            _ = await deliver([])
        }
    }

    /// Un lot : ce qui attend, plus les mesures que l'outbox vient de lire.
    /// Rend `true` quand la passerelle a reçu ces mesures.
    private func deliver(_ sessions: [EngagementSession]) async -> Bool {
        let now = clock()
        let sender = accountId()
        let lot = takeWaiting(atMost: Self.lotCap - sessions.count, for: sender)
        let counted = lot.filter { !$0.event.isFirstContact }
        let firstContacts = lot.filter(\.event.isFirstContact)
        let measures = sessions.map { StampedSocialEvent.stamping(.dwell($0), at: now) }

        let fates: [Fate]
        if mergesFirstContact {
            fates = await send([counted, measures, firstContacts])
        } else {
            let common = await send([counted, measures])
            let isCut = common.contains(.unsent)
            fates = common + [isCut ? .unsent : await post(firstContacts)]
        }

        wasInterrupted = fates.contains(.unsent)
        keep((fates[0] == .unsent ? counted : []) + (fates[2] == .unsent ? firstContacts : []), of: sender)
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

    private func takeWaiting(atMost room: Int, for sender: String?) -> [StampedSocialEvent] {
        guard owner == sender else {
            waiting.removeAll()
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

    private func subscribeToAppLifecycle() {
        #if canImport(UIKit)
        for name in [UIApplication.willResignActiveNotification,
                     UIApplication.didEnterBackgroundNotification] {
            NotificationCenter.default.publisher(for: name)
                .map { _ in () }
                .relay(through: OrderedEventLane()) { [weak self] _ in await self?.flushNow() }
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
