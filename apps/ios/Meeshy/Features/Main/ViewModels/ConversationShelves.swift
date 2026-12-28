import Combine
import Foundation
import MeeshySDK
import UIKit

/// Ce que la liste range à part, au-dessus de World (#26776, #26777), dans l'ordre où les tirages le montrent.
nonisolated enum ConversationShelf: Int, CaseIterable, Identifiable, Sendable {
    case archives = 1
    case protected
    case kernel

    var id: Int { rawValue }

    /// Celle que la liste montre en ce moment.
    static func open(_ scope: ConversationListScope, filters: Set<ConversationFilter>) -> ConversationShelf? {
        if scope.showsProtected { return .protected }
        return ConversationFilterComposition.includesArchived(filters) ? .archives : nil
    }

    /// Celle qui n'a rien à montrer quand la liste est vide. Un filtre de plus peut suffire à tout écarter : il ne le dit pas.
    static func emptied(_ scope: ConversationListScope, filters: Set<ConversationFilter>) -> ConversationShelf? {
        let unfiltered = scope.showsProtected ? ConversationFilterComposition.isNeutral(filters) : filters == [.archived]
        return unfiltered ? open(scope, filters: filters) : nil
    }
}

/// **Tirer la liste plusieurs fois de suite montre une entrée de plus à chaque fois** (#26776) : les archives, les chats
/// protégés, puis ceux du Kernel. Le premier tirage actualise aussi ; les suivants ne font que montrer, sans attendre le
/// réseau. Partir lire plus bas, ou laisser passer du temps, rompt la suite : le tirage d'après recommence au premier.
nonisolated struct ConversationPullReveal: Equatable, Sendable {
    /// Au-delà, deux tirages ne se suivent plus.
    static let patience: TimeInterval = 30
    /// Le haut de la liste est quitté.
    static let departure: CGFloat = -120

    private(set) var pulls = 0
    private var lastPull: Date?
    private var hasLeftTheTop = false

    /// `depth` : combien d'entrées cet appareil peut montrer. `open` : celle qu'on est en train de lire, qu'aucun tirage ne
    /// retire. Rend `true` quand ce tirage doit actualiser.
    mutating func pulled(at now: Date, depth: Int, open: ConversationShelf? = nil) -> Bool {
        let follows = !hasLeftTheTop && lastPull.map { now.timeIntervalSince($0) <= Self.patience } ?? false
        lastPull = now
        hasLeftTheTop = false
        let next = follows ? pulls + 1 : 1
        guard next <= depth else { return true }
        pulls = max(next, open?.rawValue ?? 0)
        return next == 1
    }

    mutating func scrolled(to offset: CGFloat) {
        guard pulls > 0, offset < Self.departure else { return }
        hasLeftTheTop = true
    }

    func shows(_ shelf: ConversationShelf) -> Bool { shelf.rawValue <= pulls }
}

/// Ce que la liste a le droit de lister (#26776) : un chat protégé n'y paraît que dans « Chats protégés », un chat rangé
/// dans le Kernel n'y paraît jamais. La recherche de la liste suit la même loi.
nonisolated struct ConversationListScope: Equatable, Sendable {
    var protected: Set<String> = []
    var inKernel: Set<String> = []
    var showsProtected = false

    /// Ce que les autres écrans peuvent nommer : tout, sauf ce qui est rangé dans le Kernel (#26777).
    func nameable(_ conversations: [Conversation]) -> [Conversation] { conversations.filter { !inKernel.contains($0.id) } }

    /// Hors de la liste ordinaire, archives comprises.
    func isPutAway(_ conversationId: String) -> Bool { protected.contains(conversationId) || inKernel.contains(conversationId) }

    func admits(_ conversationId: String) -> Bool {
        !inKernel.contains(conversationId) && protected.contains(conversationId) == showsProtected
    }
}

/// L'état des entrées de rangement. La liste le TIENT sans l'observer : elle ne se redessine pas pendant un tirage, ce qui
/// annulerait l'actualisation en cours (#23313) ; seules les entrées l'observent.
@MainActor
final class ConversationShelfModel: ObservableObject {
    nonisolated deinit {}

    @Published private(set) var reveal = ConversationPullReveal()
    @Published private(set) var scope: ConversationListScope

    private let protectedIds: @MainActor () -> Set<String>
    private let kernelIds: @MainActor () -> Set<String>
    private let offersKernel: @MainActor () -> Bool
    private let now: () -> Date
    private var cancellables = Set<AnyCancellable>()

    init(protectedIds: @escaping @MainActor () -> Set<String> = { ConversationLockManager.shared.protectedConversationIds },
         kernelIds: @escaping @MainActor () -> Set<String> = { ConversationLockManager.shared.kernelConversationIds },
         offersKernel: @escaping @MainActor () -> Bool = {
             ConversationKernelMove.isOffered || !ConversationLockManager.shared.kernelConversationIds.isEmpty
         },
         now: @escaping () -> Date = { Date() },
         center: NotificationCenter = .default) {
        self.protectedIds = protectedIds
        self.kernelIds = kernelIds
        self.offersKernel = offersKernel
        self.now = now
        scope = ConversationListScope(protected: protectedIds(), inKernel: kernelIds())
        center.publisher(for: .conversationContentLocksDidChange)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.readLocks() }
            .store(in: &cancellables)
        // L'app rendue à quelqu'un d'autre ne montre plus ce qui était rangé.
        center.publisher(for: UIApplication.didEnterBackgroundNotification)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.putAway() }
            .store(in: &cancellables)
    }

    /// Un tirage : l'entrée suivante paraît. Rend `true` quand la liste doit aussi s'actualiser.
    func notePull() -> Bool {
        var next = reveal
        let deepest: ConversationShelf = offersKernel() ? .kernel : .protected
        let refreshes = next.pulled(at: now(), depth: deepest.rawValue, open: scope.showsProtected ? .protected : nil)
        reveal = next
        return refreshes
    }

    /// Chemin chaud du défilement : n'écrit qu'une fois, quand la suite se rompt.
    func noteScroll(_ offset: CGFloat) {
        var next = reveal
        next.scrolled(to: offset)
        if next != reveal { reveal = next }
    }

    func showProtected(_ shows: Bool) {
        guard scope.showsProtected != shows else { return }
        scope.showsProtected = shows
    }

    func putAway() {
        if reveal != ConversationPullReveal() { reveal = ConversationPullReveal() }
        showProtected(false)
    }

    private func readLocks() {
        let next = ConversationListScope(protected: protectedIds(), inKernel: kernelIds(), showsProtected: scope.showsProtected)
        if next != scope { scope = next }
    }
}
