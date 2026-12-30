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
/// Les chats protégés peuvent aussi n'obéir qu'à leur code (#26798) : les tirages passent alors des archives au Kernel.
nonisolated struct ConversationPullReveal: Equatable, Sendable {
    /// Au-delà, deux tirages ne se suivent plus.
    static let patience: TimeInterval = 30
    /// Le haut de la liste est quitté.
    static let departure: CGFloat = -120

    private(set) var pulls = 0
    private var offered: [ConversationShelf] = []
    /// Les chats protégés montrés par leur code : aucun tirage ne les montre ni ne les retire.
    private var byCode = false
    private var lastPull: Date?
    private var hasLeftTheTop = false

    /// `offered` : les entrées que les tirages montrent ici, dans l'ordre. `open` : celle qu'on est en train de lire,
    /// qu'aucun tirage ne retire. Rend `true` quand ce tirage doit actualiser.
    mutating func pulled(at now: Date, offered: [ConversationShelf], open: ConversationShelf? = nil) -> Bool {
        let follows = !hasLeftTheTop && lastPull.map { now.timeIntervalSince($0) <= Self.patience } ?? false
        lastPull = now
        hasLeftTheTop = false
        self.offered = offered
        let openPull = open.flatMap { offered.firstIndex(of: $0) }.map { $0 + 1 }
        if open != nil, openPull == nil { byCode = true }
        let next = follows ? min(pulls, offered.count) + 1 : 1
        guard next <= offered.count else { return true }
        pulls = max(next, openPull ?? 0)
        return next == 1
    }

    /// Le code des chats protégés vient d'être tapé.
    mutating func protectedCodeTyped() { byCode = true }

    /// Refermés, ils redemandent leur code. Les autres entrées restent.
    mutating func hideProtected() {
        byCode = false
        forgetProtectedPull()
    }

    /// Un code vient d'être posé : ce que les tirages avaient montré se retire, pas ce que le code a montré.
    mutating func forgetProtectedPull() {
        guard let rank = offered.firstIndex(of: .protected) else { return }
        offered.remove(at: rank)
        if pulls > rank { pulls -= 1 }
    }

    mutating func scrolled(to offset: CGFloat) {
        guard pulls > 0, offset < Self.departure else { return }
        hasLeftTheTop = true
    }

    func shows(_ shelf: ConversationShelf) -> Bool {
        offered.prefix(pulls).contains(shelf) || (byCode && shelf == .protected)
    }
}

/// Ce que la liste a le droit de lister (#26776) : un chat protégé n'y paraît que dans « Chats protégés », un chat rangé
/// dans le Kernel n'y paraît jamais. La recherche de la liste suit la même loi.
nonisolated struct ConversationListScope: Equatable, Sendable {
    var protected: Set<String> = []
    var inKernel: Set<String> = []
    var showsProtected = false

    /// Les chats rangés dans le Kernel à l'instant, pour un écran qui ne tient pas la liste.
    @MainActor static func keptInKernel() -> Set<String> { ConversationLockManager.shared.kernelConversationIds }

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
    private let asksCode: @MainActor () -> Bool
    private let now: () -> Date
    private var cancellables = Set<AnyCancellable>()

    init(protectedIds: @escaping @MainActor () -> Set<String> = { ConversationLockManager.shared.protectedConversationIds },
         kernelIds: @escaping @MainActor () -> Set<String> = { ConversationLockManager.shared.kernelConversationIds },
         offersKernel: @escaping @MainActor () -> Bool = {
             ConversationKernelMove.isOffered || !ConversationLockManager.shared.kernelConversationIds.isEmpty
         },
         asksCode: @escaping @MainActor () -> Bool = { ConversationLockManager.shared.asksProtectedCode },
         codeTyped: AnyPublisher<Void, Never> = Empty().eraseToAnyPublisher(),
         now: @escaping () -> Date = { Date() },
         center: NotificationCenter = .default) {
        self.protectedIds = protectedIds
        self.kernelIds = kernelIds
        self.offersKernel = offersKernel
        self.asksCode = asksCode
        self.now = now
        scope = ConversationListScope(protected: protectedIds(), inKernel: kernelIds())
        // Un Kernel qui cesse d'être servi rend ses chats aux protégés.
        center.publisher(for: .conversationContentLocksDidChange).merge(with: center.publisher(for: GatewayCapabilityMemory.didChange))
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.readLocks() }
            .store(in: &cancellables)
        // Le code des chats protégés, tapé dans la recherche, montre leur entrée (#26798).
        codeTyped
            .sink { [weak self] in self?.reveal.protectedCodeTyped() }
            .store(in: &cancellables)
        // L'app rendue à quelqu'un d'autre, ou à un autre compte, ne montre plus ce qui était rangé.
        center.publisher(for: UIApplication.didEnterBackgroundNotification)
            .merge(with: center.publisher(for: .conversationLockSessionDidExit))
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.putAway() }
            .store(in: &cancellables)
    }

    /// Un tirage : l'entrée suivante paraît. Rend `true` quand la liste doit aussi s'actualiser.
    func notePull() -> Bool {
        var next = reveal
        let refreshes = next.pulled(at: now(), offered: offered, open: scope.showsProtected ? .protected : nil)
        reveal = next
        return refreshes
    }

    private var offered: [ConversationShelf] {
        ConversationShelf.allCases.filter { shelf in
            switch shelf {
            case .archives: true
            case .protected: !asksCode()
            case .kernel: offersKernel()
            }
        }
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
        if !shows, asksCode() { reveal.hideProtected() }
    }

    func putAway() {
        if reveal != ConversationPullReveal() { reveal = ConversationPullReveal() }
        showProtected(false)
    }

    private func readLocks() {
        let next = ConversationListScope(protected: protectedIds(), inKernel: kernelIds(), showsProtected: scope.showsProtected)
        if next != scope { scope = next }
        guard asksCode(), !scope.showsProtected else { return }
        var hidden = reveal
        hidden.forgetProtectedPull()
        if hidden != reveal { reveal = hidden }
    }
}
