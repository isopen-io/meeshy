import Combine
import Foundation
import MeeshySDK

/// Ce que les écrans demandent à « Tu es où ? » : poser la question, et retirer ma dernière position chez quelqu'un.
@MainActor
protocol LocationAsking: AnyObject {
    func ask(userId: String) async -> LocationAskOutcome
    func withdrawMine(from userId: String) async -> LocationKnownWithdrawOutcome
    /// Ma position est-elle partie chez lui (avec une demande ou par un « Oui ») ?
    func hasSentMine(to userId: String) -> Bool
}

/// Ce qu'une réponse a donné, rangé par ce que la feuille en DIT.
nonisolated enum LocationAskReply: Sendable, Equatable {
    case answered
    case gone
    /// La localisation est refusée : la feuille renvoie vers les Réglages, rien ne part.
    case needsLocation
    /// L'appareil n'a rendu aucune mesure : la feuille reste, on peut réessayer.
    case noFix
    case failed
}

/// Le geste porté par une notification `location_ask`.
nonisolated enum LocationAskNotificationGesture: Sendable, Equatable {
    case tap
    case yes
    case no
}

/// « TU ES OÙ ? » SUR iOS (#23175) — les deux rôles, pour toute la durée de l'app :
///
/// - **demandeur** : la demande part avec MA position exacte si la localisation est autorisée et que je ne suis pas
///   en fantôme global, sans elle sinon. La réponse (`location:ask-answered`) pose la position de l'autre comme sa
///   dernière position connue chez moi et se dit en toast ;
/// - **sollicité** : `location:asked` (ou la notification) présente la feuille ; « Oui » lit ma position UNE fois, au
///   premier plan, et l'envoie ; « Non » n'envoie rien ; fermer n'envoie rien.
///
/// La passerelle a déjà jugé (Ami et au-dessus, blocage, délai, retrait) : ce centre ne rejuge rien.
@MainActor
final class LocationAskCenter: ObservableObject, LocationAsking {

    /// La demande à laquelle répondre ; `nil` : aucune.
    @Published private(set) var pending: LocationAsked?
    /// La localisation est refusée : la feuille montre le chemin des Réglages au lieu de « Oui ».
    @Published private(set) var needsLocation = false

    private let sender: LocationAskSending
    private let rest: LocationAskServiceProviding
    private let reader: LocationAskPositionReading
    private let isGhost: @MainActor () -> Bool
    private let poseKnown: @MainActor (LocationKnownPosition) -> Void
    private let sentLog: LocationKnownSentLogging
    private let announcer: CloseOneAnnouncing
    private let viewerId: () -> String?
    private let displayName: @Sendable @concurrent (String) async -> String?
    private let now: () -> Date
    private let notice: @MainActor (String) -> Void
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(
        sender: LocationAskSending,
        rest: LocationAskServiceProviding,
        reader: LocationAskPositionReading,
        isGhost: @escaping @MainActor () -> Bool,
        poseKnown: @escaping @MainActor (LocationKnownPosition) -> Void,
        sentLog: LocationKnownSentLogging,
        announcer: CloseOneAnnouncing,
        viewerId: @escaping () -> String?,
        displayName: @escaping @Sendable @concurrent (String) async -> String?,
        now: @escaping () -> Date = { Date() },
        notice: @escaping @MainActor (String) -> Void = { FeedbackToastManager.shared.showError($0) },
        asked: AnyPublisher<LocationAsked, Never> = LocationAskEvents.asked,
        answered: AnyPublisher<LocationAskAnswered, Never> = LocationAskEvents.answered
    ) {
        self.sender = sender
        self.rest = rest
        self.reader = reader
        self.isGhost = isGhost
        self.poseKnown = poseKnown
        self.sentLog = sentLog
        self.announcer = announcer
        self.viewerId = viewerId
        self.displayName = displayName
        self.now = now
        self.notice = notice
        let lane = OrderedEventLane()
        asked
            .relay(through: lane) { [weak self] event in await self?.receive(event) }
            .store(in: &cancellables)
        answered
            .relay(through: lane) { [weak self] event in await self?.receive(event) }
            .store(in: &cancellables)
        lane.store(in: &cancellables)
    }

    // MARK: - Demandeur

    func ask(userId: String) async -> LocationAskOutcome {
        let own = await ownPositionForAsk()
        let outcome = await sender.ask(userId: userId, own: own)
        if case .asked = outcome, own != nil { sentLog.insert(userId) }
        return outcome
    }

    /// Ma position ne part avec la demande que si l'appareil la donne déjà et que je ne suis pas en fantôme : demander
    /// ne fait jamais surgir l'invite de localisation.
    private func ownPositionForAsk() async -> LocationAskPosition? {
        guard reader.permission == .granted, !isGhost() else { return nil }
        return await reader.readPosition()
    }

    /// `location:ask-answered` : « Oui » pose sa dernière position connue chez moi ; la réponse se dit une fois.
    func receive(_ event: LocationAskAnswered) async {
        guard event.userId != viewerId() else { return }
        if event.answer == .yes, let position = event.position {
            poseKnown(LocationKnownPosition(userId: event.userId, position: position))
        }
        let name = await displayName(event.userId) ?? BatteryAnnouncementWording.someoneClose
        let shown = event.answer == .yes && event.position != nil ? LocationAskAnswer.yes : .no
        announcer.announce(CloseOneToast(userId: event.userId, name: name,
                                         label: LocationAskWording.answered(shown, name: name),
                                         destination: shown == .yes ? .map : .profile))
    }

    func withdrawMine(from userId: String) async -> LocationKnownWithdrawOutcome {
        let outcome = await rest.withdrawKnown(userId: userId)
        if outcome == .withdrawn { sentLog.remove(userId) }
        return outcome
    }

    func hasSentMine(to userId: String) -> Bool {
        sentLog.contains(userId)
    }

    // MARK: - Sollicité

    /// `location:asked`, ou la notification touchée : la feuille se présente, sauf pour une demande expirée ou la mienne.
    func receive(_ event: LocationAsked) async {
        guard event.asker.id != viewerId(), !event.isExpired(at: now()) else { return }
        needsLocation = reader.permission == .denied
        pending = event
    }

    /// Oui ou Non. « Oui » lit ma position une fois et l'envoie ; refusée, rien ne part et la feuille renvoie vers les
    /// Réglages. Une demande disparue se referme ; un échec réseau garde la feuille pour réessayer.
    @discardableResult
    func answer(_ answer: LocationAskAnswer) async -> LocationAskReply {
        guard let ask = pending else { return .gone }
        guard answer == .yes else { return await send(.no, position: nil, to: ask) }
        guard reader.permission != .denied else { return refuseForLocation() }
        guard let position = await reader.readPosition() else {
            return reader.permission == .denied ? refuseForLocation() : .noFix
        }
        return await send(.yes, position: position, to: ask)
    }

    func dismiss() {
        pending = nil
        needsLocation = false
    }

    private func refuseForLocation() -> LocationAskReply {
        needsLocation = true
        return .needsLocation
    }

    private func send(_ answer: LocationAskAnswer, position: LocationAskPosition?, to ask: LocationAsked) async -> LocationAskReply {
        let reply = Self.reply(await sender.answer(askId: ask.askId, answer: answer, position: position))
        if reply == .answered, answer == .yes { sentLog.insert(ask.asker.id) }
        if reply == .answered || reply == .gone, pending?.askId == ask.askId { dismiss() }
        return reply
    }

    static func reply(_ outcome: LocationAskAnswerOutcome) -> LocationAskReply {
        switch outcome {
        case .answered: return .answered
        case .gone: return .gone
        case .invalid, .rateLimited, .failed: return .failed
        }
    }
}

extension LocationAskCenter {

    /// Le câblage de production : le seul endroit qui nomme les singletons.
    static let live = LocationAskCenter(
        sender: LocationAskSocketSender.shared,
        rest: LocationAskService.shared,
        reader: LocationAskPositionReader.shared,
        isGhost: { UserDefaultsBloodGhostStore().isGhost },
        poseKnown: { SharedLocationsLiveHolder.live().receiveKnown($0) },
        sentLog: UserDefaultsLocationKnownSentLog(),
        announcer: LiveCloseOneAnnouncer.shared,
        viewerId: { AuthManager.shared.currentUser?.id },
        displayName: { userId in await BatteryCenter.cachedDisplayName(of: userId) }
    )

    /// Une notification `location_ask` : le toucher présente la feuille ; « Non » répond par REST sans ouvrir l'app ;
    /// « Oui » a ouvert l'app (`.foreground`) : la feuille se présente et la position se lit au premier plan.
    func handle(_ gesture: LocationAskNotificationGesture, userInfo: [AnyHashable: Any]) async {
        guard let ask = LocationAsked(pushUserInfo: userInfo, now: now()) else { return }
        switch gesture {
        case .no:
            _ = await rest.answerAsk(askId: ask.askId, answer: .no, position: nil)
            if pending?.askId == ask.askId { dismiss() }
        case .tap:
            await present(ask)
        case .yes:
            await present(ask)
            guard pending?.askId == ask.askId else { return }
            let reply = await answer(.yes)
            if let text = LocationAskWording.notice(for: reply), reply != .needsLocation { notice(text) }
        }
    }

    /// En mode privé, la charge ne nomme pas le demandeur : la feuille dit alors « Un proche ».
    func present(_ ask: LocationAsked) async {
        guard ask.asker.name.isEmpty else { return await receive(ask) }
        let named = LocationAsker(id: ask.asker.id, username: ask.asker.username,
                                  displayName: BatteryAnnouncementWording.someoneClose, avatar: ask.asker.avatar,
                                  profileDecor: ask.asker.profileDecor)
        await receive(LocationAsked(askId: ask.askId, askedAt: ask.askedAt, asker: named, askerPosition: ask.askerPosition))
    }
}
