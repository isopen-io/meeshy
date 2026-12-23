import Combine
import Foundation
import MeeshySDK
import MeeshyUI
import SwiftUI
import UIKit

/// Une route que l'app sait rouvrir à la relance (#26156). Des identifiants
/// seulement : ni titre, ni contenu ne partent dans les préférences.
///
/// Ce qui dépend d'un contexte perdu (création, réglages d'une communauté,
/// story d'une notification, carte) ne se grave pas.
nonisolated enum StoredRoute: Codable, Equatable {
    case conversation(id: String)
    case community(id: String)
    case post(id: String)
    case hashtag(String)
    case people(tab: String)
    case discovery(tab: String)
    case page(Page)

    enum Page: String, Codable, CaseIterable {
        case settings, profile, communities, notifications, userStats, progression
        case links, affiliate, trackingLinks, shareLinks, communityLinks, myAddresses
        case bookmarks, starredMessages, friendRequests
    }
}

extension StoredRoute.Page {
    var route: Route {
        switch self {
        case .settings: return .settings
        case .profile: return .profile
        case .communities: return .communityList
        case .notifications: return .notifications
        case .userStats: return .userStats
        case .progression: return .progression
        case .links: return .links
        case .affiliate: return .affiliate
        case .trackingLinks: return .trackingLinks
        case .shareLinks: return .shareLinks
        case .communityLinks: return .communityLinks
        case .myAddresses: return .myAddresses
        case .bookmarks: return .bookmarks
        case .starredMessages: return .starredMessages
        case .friendRequests: return .friendRequests
        }
    }
}

extension StoredRoute {
    init?(_ route: Route) {
        switch route {
        case .conversation(let conversation): self = .conversation(id: conversation.id)
        case .communityDetail(let id, _): self = .community(id: id)
        case .postDetail(let id, _, _, _, _): self = .post(id: id)
        case .hashtagResults(let tag): self = .hashtag(tag)
        case .contacts(let tab, _): self = .people(tab: tab.rawValue)
        case .peopleDiscovery(let tab): self = .discovery(tab: tab.rawValue)
        default:
            guard let page = Page.allCases.first(where: { $0.route == route }) else { return nil }
            self = .page(page)
        }
    }

    func route(conversation: (String) -> Conversation?) -> Route? {
        switch self {
        case .conversation(let id): return conversation(id).map { .conversation($0) }
        case .community(let id): return .communityDetail(id)
        case .post(let id): return .postDetail(id)
        case .hashtag(let tag): return .hashtagResults(tag: tag)
        case .people(let tab): return PeopleTab(rawValue: tab).map { .contacts($0) }
        case .discovery(let tab): return DiscoveryTab(rawValue: tab).map { .peopleDiscovery($0) }
        case .page(let page): return page.route
        }
    }
}

/// Le dernier écran, prêt à être posé par la racine.
struct LastScreen: Equatable {
    var routes: [Route]
    var showsFeed: Bool
}

/// **L'app rouvre sur l'écran où on l'avait laissée** (#26156).
///
/// iOS arrête une app suspendue quand il veut : la pile de navigation ne vivait
/// qu'en mémoire, et la relance ramenait à la liste. Chaque racine grave ici ce
/// qu'elle montre ; le lancement le relit SOUS le splash.
///
/// Un écran qui fait planter l'app ne doit pas la condamner : la restauration
/// lève un drapeau que seuls quelques secondes de vie, ou un passage en
/// arrière-plan, abaissent. Encore levé au lancement suivant, on part de la liste.
@MainActor
final class LastScreenKeeper {
    // iOS 26.1 : deinit synthétisée isolée → double-free au démontage hors tâche.
    // Garde : MainActorDeinitSourceGuardTests.
    nonisolated deinit {}

    static let shared = LastScreenKeeper()

    private struct Snapshot: Codable {
        let userId: String
        let routes: [StoredRoute]
        let showsFeed: Bool
    }

    private static let snapshotKey = "meeshy.lastScreen.v1"
    private static let unprovenKey = "meeshy.lastScreen.unproven.v1"
    private static let provenAfter: Duration = .seconds(5)

    private let defaults: UserDefaults
    private let currentUserId: () -> String?
    private let locks: ConversationLockProbing
    private let restored = CurrentValueSubject<LastScreen?, Never>(nil)
    private var foregroundWait: AnyCancellable?

    init(
        defaults: UserDefaults = .standard,
        currentUserId: @escaping () -> String? = { AuthManager.shared.currentUser?.id },
        locks: ConversationLockProbing = ConversationLockManager.shared
    ) {
        self.defaults = defaults
        self.currentUserId = currentUserId
        self.locks = locks
    }

    // MARK: - Graver

    /// La pile se grave jusqu'à la première route qui ne se rouvre pas.
    func record(routes: [Route], showsFeed: Bool) {
        guard let userId = currentUserId(), !userId.isEmpty else { return }
        var stored: [StoredRoute] = []
        for route in routes {
            guard let kept = StoredRoute(route) else { break }
            stored.append(kept)
        }
        let snapshot = Snapshot(userId: userId, routes: stored, showsFeed: showsFeed)
        guard let data = try? JSONEncoder().encode(snapshot) else { return }
        defaults.set(data, forKey: Self.snapshotKey)
    }

    func clear() {
        foregroundWait = nil
        restored.send(nil)
        defaults.removeObject(forKey: Self.snapshotKey)
        defaults.removeObject(forKey: Self.unprovenKey)
    }

    // MARK: - Relire

    /// Le dernier écran de CE compte. La pile s'arrête à la première
    /// conversation inconnue de l'appareil, ou qui peut être sous PIN.
    func lastScreen(conversations: [Conversation]) -> LastScreen? {
        guard let data = defaults.data(forKey: Self.snapshotKey),
              let snapshot = try? JSONDecoder().decode(Snapshot.self, from: data),
              snapshot.userId == currentUserId() else { return nil }
        var routes: [Route] = []
        for stored in snapshot.routes {
            let route = stored.route { id in
                guard !locks.mayBeLocked(id) else { return nil }
                return conversations.first { $0.id == id }
            }
            guard let route else { break }
            routes.append(route)
        }
        guard !routes.isEmpty || snapshot.showsFeed else { return nil }
        return LastScreen(routes: routes, showsFeed: snapshot.showsFeed)
    }

    /// Propose le dernier écran à la racine. Lancée en arrière-plan (push
    /// silencieux, tâche système), l'app attend le retour au premier plan : un
    /// fil restauré sans personne devant marquerait ses messages lus.
    func offer(conversations: [Conversation], isInBackground: Bool, center: NotificationCenter = .default) {
        guard !defaults.bool(forKey: Self.unprovenKey) else {
            clear()
            return
        }
        guard let screen = lastScreen(conversations: conversations) else { return }
        guard isInBackground else {
            publish(screen)
            return
        }
        foregroundWait = center.publisher(for: UIApplication.willEnterForegroundNotification)
            .first()
            .sink { [weak self] _ in self?.publish(screen) }
    }

    private func publish(_ screen: LastScreen) {
        foregroundWait = nil
        defaults.set(true, forKey: Self.unprovenKey)
        restored.send(screen)
        Task { [weak self] in
            guard await cancellableSleep(for: Self.provenAfter) else { return }
            self?.markProven()
        }
    }

    /// L'écran restauré a tenu : il se restaurera encore.
    func markProven() {
        defaults.removeObject(forKey: Self.unprovenKey)
    }

    // MARK: - Poser

    var restorations: AnyPublisher<LastScreen, Never> {
        restored.compactMap { $0 }.eraseToAnyPublisher()
    }

    /// Une seule racine, une seule fois.
    func take() -> LastScreen? {
        defer { if restored.value != nil { restored.send(nil) } }
        return restored.value
    }
}

// MARK: - Les deux racines

/// iPhone : la pile, et le fil par-dessus.
struct PhoneLastScreenLayer: ViewModifier {
    @ObservedObject var router: Router
    @Binding var showFeed: Bool
    @Binding var feedWasVisibleBeforeNav: Bool

    /// Le fil posé PAR-DESSUS une conversation (#21306) est ce qu'on regarde :
    /// c'est lui qui se rouvre.
    private var visible: LastScreen {
        showFeed
            ? LastScreen(routes: [], showsFeed: true)
            : LastScreen(routes: router.path, showsFeed: feedWasVisibleBeforeNav)
    }

    func body(content: Content) -> some View {
        content
            .adaptiveOnChange(of: visible) { _, screen in
                LastScreenKeeper.shared.record(routes: screen.routes, showsFeed: screen.showsFeed)
            }
            .onReceive(LastScreenKeeper.shared.restorations) { _ in restore() }
    }

    private func restore() {
        guard let screen = LastScreenKeeper.shared.take(), router.path.isEmpty, !showFeed else { return }
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) {
            if screen.routes.isEmpty {
                showFeed = screen.showsFeed
            } else {
                feedWasVisibleBeforeNav = screen.showsFeed
                router.path = screen.routes
            }
        }
    }
}

/// iPad : la conversation et le panneau qui la recouvre. Le fil y est la
/// colonne par défaut, il n'a rien à restaurer.
struct TabletLastScreenLayer: ViewModifier {
    let navigationStack: [Route]
    let restore: ([Route]) -> Void

    func body(content: Content) -> some View {
        content
            .adaptiveOnChange(of: navigationStack) { _, stack in
                LastScreenKeeper.shared.record(routes: stack, showsFeed: false)
            }
            // Au tour suivant : `restore` passe par les callbacks du routeur,
            // que la racine n'installe qu'à son `onAppear`.
            .onReceive(LastScreenKeeper.shared.restorations.receive(on: DispatchQueue.main)) { _ in
                guard let screen = LastScreenKeeper.shared.take(), navigationStack.isEmpty else { return }
                var transaction = Transaction()
                transaction.disablesAnimations = true
                withTransaction(transaction) { restore(screen.routes) }
            }
    }
}
