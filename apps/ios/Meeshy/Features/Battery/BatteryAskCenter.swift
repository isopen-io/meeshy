import Combine
import Foundation
import MeeshySDK

/// Ce que l'écran demande pour « Tu as la charge ? » : poser la question, mon niveau joint.
@MainActor
protocol BatteryAsking: AnyObject, Sendable {
    func ask(userId: String) async -> BatteryAskOutcome
}

/// « TU AS LA CHARGE ? » SUR iOS (spec « Tu as la charge ? » § 2) — les deux rôles, pour toute la durée de l'app :
///
/// - **demandeur** : « Tu as la charge ? » part avec MON relevé (`own`, le même constructeur que la cadence) ; la
///   réponse (`battery:ask-answered`) pose le niveau de l'autre sur son avatar (`BatteryStateStore`) et dit en toast
///   « Y a de la charge » / « Y n'a pas de charge » (`CloseOneAnnouncing`, l'annonce d'un proche sans entité) ;
/// - **destinataire** : `battery:asked` (ou le toucher de la notification) présente la modale ; Oui ou Non envoie mon
///   niveau UNE fois ; fermer n'envoie rien. L'action de notification en arrière-plan passe par REST.
///
/// La passerelle a déjà jugé (Sang, exclusion, cadence) : ce centre ne rejuge rien.
@MainActor
final class BatteryAskCenter: ObservableObject, BatteryAsking {

    /// La demande à laquelle répondre, présentée en modale ; `nil` : aucune.
    @Published private(set) var pending: BatteryAsked?

    private let sender: BatteryAskSending
    private let rest: BatteryServiceProviding
    private let ownReport: @MainActor () -> BatteryReport?
    private let store: BatteryStateStore
    private let announcer: CloseOneAnnouncing
    private let viewerId: () -> String?
    private let displayName: @Sendable @concurrent (String) async -> String?
    private let now: () -> Date
    private let notice: @MainActor (String) -> Void
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(
        sender: BatteryAskSending,
        rest: BatteryServiceProviding,
        ownReport: @escaping @MainActor () -> BatteryReport?,
        store: BatteryStateStore,
        announcer: CloseOneAnnouncing,
        viewerId: @escaping () -> String?,
        displayName: @escaping @Sendable @concurrent (String) async -> String?,
        now: @escaping () -> Date = { Date() },
        notice: @escaping @MainActor (String) -> Void = { FeedbackToastManager.shared.showError($0) },
        asked: AnyPublisher<BatteryAsked, Never> = BatteryEvents.asked,
        answered: AnyPublisher<BatteryAskAnswered, Never> = BatteryEvents.askAnswered
    ) {
        self.sender = sender
        self.rest = rest
        self.ownReport = ownReport
        self.store = store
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

    func ask(userId: String) async -> BatteryAskOutcome {
        await sender.ask(userId: userId, own: ownReport())
    }

    /// `battery:ask-answered` : le niveau de l'autre se pose sur son avatar, et la réponse se dit une fois.
    func receive(_ event: BatteryAskAnswered) async {
        guard event.userId != viewerId() else { return }
        store.applyAnswered(event.battery.readerState(of: event.userId))
        let name = await displayName(event.userId) ?? BatteryAnnouncementWording.someoneClose
        announcer.announce(CloseOneToast(userId: event.userId, name: name,
                                         label: BatteryAskWording.answered(event.answer, name: name),
                                         destination: .profile))
    }

    // MARK: - Destinataire

    /// Ma charge à cet instant : celle que Oui comme Non enverra.
    var ownBattery: BatteryReport? { ownReport() }

    /// `battery:asked`, ou la notification touchée : la modale se présente, sauf pour une demande expirée ou la mienne.
    func receive(_ event: BatteryAsked) async {
        guard event.asker.id != viewerId(), !event.isExpired(at: now()) else { return }
        pending = event
    }

    /// Oui ou Non : mon niveau part une fois. Une demande disparue (`BATTERY_ASK_GONE`) se referme sans rejeu ; un
    /// échec réseau garde la modale ouverte pour réessayer.
    @discardableResult
    func answer(_ answer: BatteryAskAnswer) async -> BatteryAskAnswerOutcome {
        guard let ask = pending else { return .gone }
        guard let report = ownReport() else {
            pending = nil
            return .invalid
        }
        let outcome = await sender.answer(askId: ask.askId, answer: answer, report: report)
        if BatteryAskWording.closesTheAsk(outcome), pending?.askId == ask.askId { pending = nil }
        return outcome
    }

    /// Fermer la modale n'envoie rien : la demande expirera d'elle-même.
    func dismiss() {
        pending = nil
    }

    /// L'action Oui / Non d'une notification, app en arrière-plan : REST directement (la socket n'est pas là).
    @discardableResult
    func answer(askId: String, with answer: BatteryAskAnswer) async -> BatteryAskAnswerOutcome {
        guard let report = ownReport() else { return .invalid }
        let outcome = await rest.answerAsk(askId: askId, answer: answer, report: report)
        if pending?.askId == askId, BatteryAskWording.closesTheAsk(outcome) { pending = nil }
        return outcome
    }
}

extension BatteryAskCenter {

    /// Le câblage de production : le seul endroit qui nomme les singletons.
    static let live = BatteryAskCenter(
        sender: BatteryAskSocketSender.shared,
        rest: BatteryService.shared,
        ownReport: { BatteryCenter.shared.reporter.currentReport() },
        store: .shared,
        announcer: LiveCloseOneAnnouncer.shared,
        viewerId: { AuthManager.shared.currentUser?.id },
        displayName: { userId in await BatteryCenter.cachedDisplayName(of: userId) }
    )

    /// La notification `device_battery_ask` touchée, ou reçue app ouverte : la modale, sans bannière.
    func present(pushUserInfo userInfo: [AnyHashable: Any]) async {
        guard let ask = BatteryAsked(pushUserInfo: userInfo, now: now()) else { return }
        await present(ask)
    }

    /// La ligne `device_battery_ask` de la liste des notifications touchée : la modale, ou « Cette demande n'existe
    /// plus » quand elle a expiré — jamais la fiche du demandeur.
    func open(_ ask: BatteryAsked) async {
        guard !ask.isExpired(at: now()) else { return notice(BatteryAskWording.gone) }
        await present(ask)
    }

    /// En mode privé, la charge ne nomme pas le demandeur : la modale dit alors « Un proche ».
    func present(_ ask: BatteryAsked) async {
        guard ask.asker.name.isEmpty else { return await receive(ask) }
        let named = BatteryAsker(id: ask.asker.id, username: ask.asker.username,
                                 displayName: BatteryAnnouncementWording.someoneClose, avatar: ask.asker.avatar)
        await receive(BatteryAsked(askId: ask.askId, askedAt: ask.askedAt, asker: named, askerBattery: ask.askerBattery))
    }
}
