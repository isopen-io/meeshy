import Combine
import Foundation
import MeeshySDK

/// **Exécute `SharedLocationArrivalActivityLaw`** : ouvre, met à jour, remplace et ferme l'Activité en direct de
/// l'arrivée d'un Proche (#24881, moitié iOS de #24709).
///
/// Il lit le magasin des positions du compte connecté (`SharedLocationsLiveHolder`), nomme les personnes par l'annuaire
/// des cercles, puis laisse la loi décider. L'Activité est ouverte pour APNs : chacun de ses jetons part vers la
/// passerelle (`LiveActivityTokenProviding`, sorte `shared-location-arrival`), qui la met à jour à chaque relevé et la
/// clôt app suspendue. À la déconnexion, l'Activité se ferme sans s'afficher.
@MainActor
final class SharedLocationArrivalLiveActivityCoordinator {
    nonisolated deinit {}

    static let shared = SharedLocationArrivalLiveActivityCoordinator()

    private var host: (any LiveActivityHostProviding<SharedLocationArrivalActivityState>)?
    private var boundUserId: String?
    private var cancellable: AnyCancellable?
    private var accountWatch: AnyCancellable?
    private var shares: [String: SharedLocationEntry] = [:]
    private var shown: SharedLocationArrivalActivityLaw.Shown?
    /// L'activité ouverte et le Proche qu'elle montre : un jeton ne part qu'au nom de CE Proche.
    private var opened: (activityID: String, subjectUserId: String)?
    private var people: [String: CirclePerson] = [:]
    private var asking = Set<String>()
    private let resolver: CirclePeopleResolving
    private let tokens: LiveActivityTokenProviding
    private let now: () -> Date

    init(
        resolver: CirclePeopleResolving = CirclePeopleDirectory.shared,
        tokens: LiveActivityTokenProviding = LiveActivityTokenService.shared,
        now: @escaping () -> Date = { Date() }
    ) {
        self.resolver = resolver
        self.tokens = tokens
        self.now = now
    }

    /// Suit le compte connecté : un compte branche SON magasin, la déconnexion ferme l'Activité.
    func followAccounts(_ accounts: AnyPublisher<String?, Never> = AuthManager.shared.$currentUser.map { $0?.id }.eraseToAnyPublisher()) {
        guard accountWatch == nil else { return }
        accountWatch = accounts
            .removeDuplicates()
            .receive(on: DispatchQueue.main)
            .sink { [weak self] userId in
                guard let userId, !userId.isEmpty else {
                    self?.stop()
                    return
                }
                self?.start(userId: userId)
            }
    }

    /// Branche le magasin du compte connecté ; rebranche si le compte a changé.
    func start(userId: String?) {
        #if canImport(ActivityKit)
        guard let userId, !userId.isEmpty, userId != boundUserId else { return }
        guard #available(iOS 16.1, *) else { return }
        stop()
        boundUserId = userId
        let host = LiveActivityHost<SharedLocationArrivalActivityAttributes, SharedLocationArrivalActivityState>(pushable: true) { [weak self] in
            SharedLocationArrivalLiveActivityCoordinator.attributes(for: self?.shown?.identity)
        }
        bind(host)
        #endif
    }

    /// Le branchement d'un hôte, ouvert aux témoins : un hôte factice tient lieu d'ActivityKit.
    func bind(_ host: any LiveActivityHostProviding<SharedLocationArrivalActivityState>,
              shares source: AnyPublisher<[String: SharedLocationEntry], Never>? = nil) {
        host.onStarted = { [weak self] id in self?.started(id) }
        host.onPushToken = { [weak self] id, token in self?.register(token, of: id) }
        self.host = host
        host.endOrphans()
        cancellable = (source ?? SharedLocationsLiveHolder.live().$byUser.eraseToAnyPublisher())
            .receive(on: DispatchQueue.main)
            .sink { [weak self] byUser in
                self?.receive(byUser)
            }
    }

    /// Déconnexion : plus rien n'est montré, rien ne survit au compte.
    func stop() {
        cancellable = nil
        boundUserId = nil
        if shown != nil, let host {
            host.end(SharedLocationArrivalActivityLaw.ended(at: now()), dismissAfter: 0)
        }
        shown = nil
        opened = nil
        shares = [:]
        people = [:]
        asking = []
    }

    // MARK: - Interne

    private func receive(_ byUser: [String: SharedLocationEntry]) {
        shares = byUser
        apply()
        let unnamed = byUser.keys.filter { byUser[$0]?.arrival != nil && people[$0] == nil && !asking.contains($0) }
        guard !unnamed.isEmpty else { return }
        asking.formUnion(unnamed)
        Task { [weak self] in await self?.name(Array(unnamed)) }
    }

    private func name(_ ids: [String]) async {
        let found = await resolver.people(for: ids)
        asking.subtract(ids)
        guard !found.isEmpty else { return }
        people.merge(found) { _, new in new }
        apply()
    }

    private func apply() {
        let step = SharedLocationArrivalActivityLaw.step(shown: shown, shares: shares, people: people, now: now())
        shown = step.shown
        perform(step.action)
    }

    private func perform(_ action: SharedLocationArrivalActivityLaw.Action) {
        guard let host else { return }
        switch action {
        case .none:
            return
        case .start(let next):
            host.start(next.state)
        case .update(let next):
            host.update(next.state)
        case .replace(let next):
            opened = nil
            host.end(SharedLocationArrivalActivityLaw.ended(at: now()), dismissAfter: 0)
            host.start(next.state)
        case .end:
            opened = nil
            host.end(SharedLocationArrivalActivityLaw.ended(at: now()), dismissAfter: 0)
        }
    }

    private func started(_ activityID: String) {
        guard let subject = shown?.identity.userId else { return }
        opened = (activityID, subject)
    }

    private func register(_ token: Data, of activityID: String) {
        guard let opened, opened.activityID == activityID else { return }
        let subject = opened.subjectUserId
        Task { [tokens] in
            _ = try? await tokens.register(kind: .sharedLocationArrival, subjectUserId: subject, token: token)
        }
    }

    #if canImport(ActivityKit)
    @available(iOS 16.1, *)
    private static func attributes(for identity: LocationShareActivityLaw.Identity?) -> SharedLocationArrivalActivityAttributes {
        SharedLocationArrivalActivityAttributes(
            sharerId: identity?.userId ?? "",
            name: identity?.name ?? "",
            initials: identity?.initials ?? "",
            accentHex: identity?.accentHex ?? "",
            username: identity?.username
        )
    }
    #endif
}
