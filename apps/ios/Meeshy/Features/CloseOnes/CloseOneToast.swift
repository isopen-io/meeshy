import Combine
import Foundation
import MeeshySDK
import MeeshyUI

/// Où mène le toucher d'une annonce (#22045) : là où l'on AGIT sur ce qu'elle dit.
nonisolated enum CloseOneToastDestination: Equatable, Sendable {
    /// Sa fiche : l'état s'y lit en entier (batterie, sommeil, heure locale, appel en cours).
    case profile
    /// Sa carte : « où est-elle ? » (chute, inactivité).
    case map
    /// Notre conversation, créée si elle n'existe pas : lui écrire, l'appeler (malaise, disponibilité aux appels).
    case conversation
}

/// L'annonce d'un proche (#22045, #25336) : une ligne passagère de la SyncPill, plus un toast. Un ÉVÉNEMENT, pas un état : il
/// passe, ne revient qu'avec un nouvel événement, et n'est jamais un message de conversation.
nonisolated struct CloseOneToast: Equatable, Sendable {
    let userId: String
    /// Le nom tel que l'annonce le dit ; `nil` quand elle ne nomme personne.
    let name: String?
    let label: String
    let destination: CloseOneToastDestination
    /// Une alerte (chute, malaise, inactivité) se lit en rouge ; le reste est une information.
    let isAlert: Bool

    init(userId: String, name: String? = nil, label: String, destination: CloseOneToastDestination, isAlert: Bool = false) {
        self.userId = userId
        self.name = name
        self.label = label
        self.destination = destination
        self.isAlert = isAlert
    }
}

@MainActor
protocol CloseOneAnnouncing: AnyObject {
    func announce(_ toast: CloseOneToast)
}

/// La carte qu'un toast demande. La racine (iPhone et iPad) la présente : `PersonMapCover` l'écoute et la pose par le
/// routeur, seul à savoir présenter la carte d'une personne.
@MainActor
final class CloseOneMapRequests: ObservableObject {

    static let shared = CloseOneMapRequests()

    @Published private(set) var pending: PersonMapTarget?

    nonisolated deinit {}

    func request(_ target: PersonMapTarget) {
        pending = target
    }

    func consume() -> PersonMapTarget? {
        guard let target = pending else { return nil }
        pending = nil
        return target
    }
}

/// Ce que le toucher ouvre, séparé du toast pour se tester sans interface.
@MainActor
struct CloseOneToastOpener {
    var openProfile: (String) -> Void = { DeepLinkRouter.shared.pendingDeepLink = .userProfile(username: $0) }
    var openMap: (PersonMapTarget) -> Void = { CloseOneMapRequests.shared.request($0) }
    var openConversation: (String) -> Void = { userId in Task { await LiveProfileLinkCardActions().write(to: userId) } }

    func open(_ toast: CloseOneToast) {
        switch toast.destination {
        case .profile: openProfile(toast.userId)
        case .map: openMap(PersonMapTarget(userId: toast.userId, displayName: toast.name ?? ""))
        case .conversation: openConversation(toast.userId)
        }
    }
}

/// Le câblage de production : la pastille de synchronisation (#25336), et la destination de l'annonce au toucher. Une
/// alerte (chute, malaise, inactivité) y entre en tête et ne se règle pas muette ; le reste suit le réglage « Mes
/// proches ». Une annonce du même proche et de la même nature remplace la précédente.
@MainActor
final class LiveCloseOneAnnouncer: CloseOneAnnouncing {

    static let shared = LiveCloseOneAnnouncer()

    private let opener: CloseOneToastOpener
    private let pill: SyncPillAnnouncing

    nonisolated deinit {}

    init(opener: CloseOneToastOpener = CloseOneToastOpener(), pill: SyncPillAnnouncing = SyncPillAnnouncements.shared) {
        self.opener = opener
        self.pill = pill
    }

    func announce(_ toast: CloseOneToast) {
        let opener = opener
        pill.post(Self.announcement(for: toast)) { opener.open(toast) }
    }

    nonisolated static func announcement(for toast: CloseOneToast) -> SyncPillAnnouncement {
        let category: SyncPillCategory = toast.isAlert ? .safety : .closeOnes
        return SyncPillAnnouncement(
            id: "closeOne.\(toast.userId).\(category.rawValue).\(toast.destination)",
            category: category,
            label: toast.label,
            iconName: toast.isAlert ? "exclamationmark.triangle.fill" : nil,
            dotStyle: toast.isAlert ? .error : .brand
        )
    }
}
