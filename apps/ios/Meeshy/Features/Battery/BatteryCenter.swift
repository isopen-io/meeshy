import Combine
import Foundation
import MeeshySDK
import UIKit
import UserNotifications

/// LA BATTERIE DES PROCHES SUR iOS (#14147) — pour toute la durée de l'app, les deux rôles :
///
/// - **émetteur** : le téléphone relève sa batterie selon `BatteryReportCadence` tant que l'app a du temps
///   d'exécution, et relève MAINTENANT sur `battery:pull-requested` (le push silencieux passe par `reportNow`) —
///   sauf quand la passerelle nomme le demandeur : la demande attend alors « Envoyer » (`BatteryPullInbox`, #19565) ;
/// - **lecteur** : `battery:changed` / `battery:cleared` tiennent l'état cache-first (`BatteryStateStore`), et leur
///   annonce, quand la passerelle en sert une, passe en toast (`CloseOneToast`). Le push
///   `device_battery` reçu app ouverte devient la même annonce, sans bannière.
///
/// Le serveur a déjà jugé (cercle, consentement, mode de réception) : ce centre ne rejuge rien et n'avance jamais
/// l'épisode.
@MainActor
final class BatteryCenter {

    let store: BatteryStateStore
    let announcer: CloseOneAnnouncing
    let reporter: BatteryReportingProviding
    let pullInbox: BatteryPullInbox

    private let viewerId: () -> String?
    private let snapshot: @Sendable @concurrent () async throws -> [BatteryReaderState]
    private let displayName: @Sendable @concurrent (String) async -> String?
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    init(
        store: BatteryStateStore,
        announcer: CloseOneAnnouncing,
        reporter: BatteryReportingProviding,
        pullInbox: BatteryPullInbox = BatteryPullInbox(),
        viewerId: @escaping () -> String?,
        snapshot: @escaping @Sendable @concurrent () async throws -> [BatteryReaderState],
        displayName: @escaping @Sendable @concurrent (String) async -> String?,
        changedEvents: AnyPublisher<BatteryChanged, Never> = BatteryEvents.changed,
        clearedEvents: AnyPublisher<BatteryCleared, Never> = BatteryEvents.cleared,
        pullRequests: AnyPublisher<BatteryPullRequested, Never> = BatteryEvents.pullRequested,
        connected: AnyPublisher<Bool, Never>,
        opened: AnyPublisher<Void, Never> = Empty<Void, Never>().eraseToAnyPublisher()
    ) {
        self.store = store
        self.announcer = announcer
        self.reporter = reporter
        self.pullInbox = pullInbox
        self.viewerId = viewerId
        self.snapshot = snapshot
        self.displayName = displayName
        let lane = OrderedEventLane()
        changedEvents
            .relay(through: lane) { [weak self] event in await self?.receive(event) }
            .store(in: &cancellables)
        clearedEvents
            .relay(through: lane) { [weak self] event in await self?.receive(event) }
            .store(in: &cancellables)
        pullRequests
            .relay(through: lane) { [weak self] event in await self?.receive(event) }
            .store(in: &cancellables)
        connected
            .removeDuplicates()
            .filter { $0 }
            .relay(through: lane) { [weak self] _ in await self?.catchUp() }
            .store(in: &cancellables)
        opened
            .relay(through: lane) { [weak self] _ in await self?.catchUp() }
            .store(in: &cancellables)
        lane.store(in: &cancellables)
    }

    // MARK: - Lecteur

    func receive(_ event: BatteryChanged) async {
        guard event.userId != viewerId() else { return }
        store.apply(event)
        guard let announcement = event.announcement else { return }
        await announce(announcement, of: event.userId)
    }

    func receive(_ event: BatteryCleared) async {
        guard event.userId != viewerId() else { return }
        store.apply(event)
        guard let announcement = event.announcement else { return }
        await announce(announcement, of: event.userId)
    }

    /// Le rattrapage à chaque socket accrochée : l'instantané fait foi.
    func catchUp() async {
        guard let items = try? await snapshot() else { return }
        store.reconcile(with: items.filter { $0.userId != viewerId() })
    }

    /// Le push `device_battery` reçu app ouverte : il passe en toast, avec les mots que le serveur a déjà
    /// servis dans la langue du lecteur.
    func announce(push content: BatteryPushContent) {
        announcer.announce(CloseOneToast(userId: content.userId, label: content.label, destination: .profile))
    }

    private func announce(_ announcement: BatteryAnnouncement, of userId: String) async {
        let name = await displayName(userId) ?? BatteryAnnouncementWording.someoneClose
        let label = BatteryAnnouncementWording.label(
            kind: announcement.kind, name: name, level: announcement.level, threshold: announcement.threshold
        )
        announcer.announce(CloseOneToast(userId: userId, name: name, label: label, destination: .profile))
    }

    // MARK: - Émetteur

    @discardableResult
    func reportNow() async -> BatteryReportOutcome {
        await reporter.reportNow()
    }

    /// Une demande sans auteur se relève aussitôt (le comportement d'avant) ; une demande NOMMÉE attend la personne.
    func receive(_ event: BatteryPullRequested) async {
        guard !pullInbox.hold(event) else { return }
        await reportNow()
    }

    /// « Envoyer » : la demande part de l'écran tout de suite, le relevé suit ; un échec la rend et rend `false`.
    @discardableResult
    func send(_ requestId: String) async -> Bool {
        guard let request = pullInbox.take(requestId) else { return false }
        let outcome = await reportNow()
        guard outcome == .tracked || outcome == .ignored else {
            pullInbox.restore(request)
            return false
        }
        return true
    }

    /// Le compte change : l'état des autres ne survit pas au compte, l'émetteur suit la session.
    func accountChanged(to userId: String?) {
        guard userId != nil else {
            reporter.stop()
            store.reset()
            pullInbox.reset()
            return
        }
        reporter.start()
    }
}

/// Ce qu'un push `device_battery` apporte au toast.
nonisolated struct BatteryPushContent: Equatable, Sendable {
    let userId: String
    let kind: BatteryAnnouncementKind?
    let label: String

    /// `nil` pour tout autre push. Le libellé est le titre et le corps que la passerelle a composés pour CE lecteur.
    init?(userInfo: [AnyHashable: Any], title: String, body: String) {
        guard userInfo["type"] as? String == BatteryContract.notificationType else { return nil }
        let metadata = userInfo["metadata"] as? [String: Any]
        let userId = (userInfo["userId"] as? String) ?? (metadata?["userId"] as? String) ?? (userInfo["actorId"] as? String)
        let rawKind = (userInfo["batteryKind"] as? String) ?? (metadata?["batteryKind"] as? String)
        let parts = [title, body].map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        guard !parts.isEmpty else { return nil }
        self.userId = userId ?? "push"
        self.kind = rawKind.flatMap(BatteryAnnouncementKind.init(rawValue:))
        self.label = parts.joined(separator: " · ")
    }
}

extension BatteryCenter {

    /// Le câblage de production : le seul endroit qui nomme les singletons.
    static let shared = BatteryCenter(
        store: .shared,
        announcer: LiveCloseOneAnnouncer.shared,
        reporter: BatteryReporter(device: UIDeviceBatteryReader.shared, sender: BatterySocketReportSender.shared),
        viewerId: { AuthManager.shared.currentUser?.id },
        snapshot: circleStates.read,
        displayName: { userId in await BatteryCenter.cachedDisplayName(of: userId) },
        connected: MessageSocketManager.shared.$isConnected.eraseToAnyPublisher(),
        opened: circleStates.opened
    )

    private static let circleStates = CircleStatesCatchUp.shared.source(.battery, from: { $0.battery }, unit: {
        try await BatteryService.shared.snapshot()
    })

    private static var accountWatch: AnyCancellable?

    /// Dès l'ouverture de l'app : l'émetteur suit la session, le lecteur écoute.
    static func start() {
        guard accountWatch == nil else { return }
        let center = shared
        accountWatch = AuthManager.shared.currentUserPublisher
            .map { $0?.id }
            .removeDuplicates()
            .receive(on: DispatchQueue.main)
            .sink { userId in center.accountChanged(to: userId) }
    }

    /// Le nom d'une personne tel que la liste de conversations le connaît déjà (le direct avec elle).
    nonisolated static func cachedDisplayName(of userId: String) async -> String? {
        let result = await CacheCoordinator.shared.conversations.load(for: "list")
        guard let conversations = result.snapshot() else { return nil }
        let match = conversations.first { $0.type == .direct && $0.participantUserId == userId }
        return match?.displayName
    }

    /// Le push `device_battery` app ouverte : le toast le dit, aucune bannière. Rend `false` pour tout autre push.
    nonisolated static func routesForegroundPush(_ content: UNNotificationContent) -> Bool {
        if let routed = routesAskPush(content.userInfo) { return routed }
        guard let push = BatteryPushContent(userInfo: content.userInfo, title: content.title, body: content.body) else {
            return content.userInfo["type"] as? String == BatteryContract.notificationType
        }
        Task { @MainActor in shared.announce(push: push) }
        return true
    }

    /// « Tu as la charge ? » app ouverte : la demande présente sa modale, la réponse ne double pas le toast que
    /// `battery:ask-answered` a déjà dit. `nil` pour toute autre notification.
    nonisolated static func routesAskPush(_ userInfo: [AnyHashable: Any]) -> Bool? {
        let type = userInfo["type"] as? String
        if type == BatteryContract.askNotificationType {
            guard let ask = BatteryAsked(pushUserInfo: userInfo) else { return true }
            Task { @MainActor in await BatteryAskCenter.live.present(ask) }
            return true
        }
        let metadata = userInfo["metadata"] as? [String: Any]
        let kind = (userInfo["batteryKind"] as? String) ?? (metadata?["batteryKind"] as? String)
        return type == BatteryContract.notificationType && kind == "answer" ? true : nil
    }

    nonisolated static func handlesPullPush(_ userInfo: [AnyHashable: Any]) -> Bool {
        userInfo["type"] as? String == BatteryContract.pullPushType
    }

    /// Le push silencieux `battery_pull` : relever MAINTENANT, hors cadence (la socket si elle est là, sinon REST),
    /// puis rendre la main à iOS — sauf demande NOMMÉE, qui attend « Envoyer ». Rend `false` pour tout autre push.
    static func handledPullWake(
        _ userInfo: [AnyHashable: Any],
        completionHandler: @escaping (UIBackgroundFetchResult) -> Void
    ) -> Bool {
        guard handlesPullPush(userInfo) else { return false }
        let event = BatteryPullRequested(pushUserInfo: userInfo)
        Task { @MainActor in
            guard !shared.pullInbox.hold(event) else {
                completionHandler(.newData)
                return
            }
            let outcome = await shared.reportNow()
            completionHandler(outcome == .tracked || outcome == .ignored ? .newData : .noData)
        }
        return true
    }
}
