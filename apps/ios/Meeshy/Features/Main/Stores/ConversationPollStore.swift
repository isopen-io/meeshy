import Combine
import Foundation
import MeeshySDK

/// Les sondages d'UNE conversation (#12640) : ce que la carte du fil et la
/// feuille des résultats lisent, et le seul chemin par lequel on vote.
///
/// - Cache d'abord : un sondage connu reste montré ; chaque carte le relit en
///   silence une fois par vie du magasin (`appeared`), une lecture manquée se retente.
/// - Vote optimiste : le toucher change le choix tout de suite ; la réponse de
///   la passerelle fait foi, un refus rend le dernier choix qu'elle a confirmé
///   et se dit (`notices`).
/// - En direct : `poll:voted` et `poll:closed` remplacent les décomptes en
///   gardant le choix du lecteur.
/// - Clos : rien ne part, et la carte le dit. Seul l'auteur clôt (`close`), et
///   le refus de la passerelle se dit dans la feuille des résultats.
@MainActor
final class ConversationPollStore: ObservableObject {
    nonisolated deinit {}

    @Published private(set) var polls: [String: PollViewerResults] = [:]
    @Published private(set) var missed: Set<String> = []
    @Published private(set) var notices: [String: PollVoteNotice] = [:]
    @Published private(set) var resultsTarget: PollResultsTarget?
    @Published private(set) var closing: Set<String> = []
    @Published private(set) var closeFailures: [String: PollCloseFailure] = [:]

    let conversationId: String
    private let service: PollServiceProviding
    private let now: () -> Date
    private var confirmedChoices: [String: [String]] = [:]
    private var voteGenerations: [String: Int] = [:]
    private var refreshed: Set<String> = []
    private var refreshing: Set<String> = []
    private var cancellables = Set<AnyCancellable>()

    init(
        conversationId: String,
        service: PollServiceProviding,
        voted: AnyPublisher<PollResults, Never>,
        closed: AnyPublisher<PollResults, Never>,
        now: @escaping () -> Date = { Date() }
    ) {
        self.conversationId = conversationId
        self.service = service
        self.now = now
        voted.merge(with: closed)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] pushed in self?.receive(pushed) }
            .store(in: &cancellables)
    }

    func phase(of messageId: String) -> PollCardPhase {
        PollCardPhase.of(poll: polls[messageId], missed: missed.contains(messageId), now: now())
    }

    // MARK: - Lecture

    /// La carte entre à l'écran : son sondage se relit une fois, sans rien
    /// retirer de ce qui est déjà montré.
    func appeared(_ messageId: String) async {
        guard !refreshed.contains(messageId) else { return }
        await reload(messageId)
    }

    /// Relit le sondage ; une lecture déjà en vol n'en lance pas une seconde.
    func reload(_ messageId: String) async {
        guard !refreshing.contains(messageId) else { return }
        refreshing.insert(messageId)
        defer { refreshing.remove(messageId) }
        let generation = voteGenerations[messageId]
        do {
            let served = try await service.results(conversationId: conversationId, messageId: messageId)
            refreshed.insert(messageId)
            missed.remove(messageId)
            guard voteGenerations[messageId] == generation else { return }
            settle(served, for: messageId)
        } catch {
            missed.insert(messageId)
        }
    }

    /// Le sondage connu, sinon celui que la passerelle sert ; `nil` : elle ne l'a pas servi. N'attend pas la lecture d'une carte.
    func read(_ messageId: String) async -> PollViewerResults? {
        if let known = polls[messageId] { return known }
        guard let served = try? await service.results(conversationId: conversationId, messageId: messageId) else { return nil }
        if polls[messageId] == nil {
            missed.remove(messageId)
            settle(served, for: messageId)
        }
        return polls[messageId]
    }

    // MARK: - Vote

    /// Le toucher d'une option. Choix unique : elle remplace le choix, retouchée
    /// elle le retire ; choix multiple : elle se coche ou se décoche.
    func vote(messageId: String, optionId: String) async {
        guard let current = polls[messageId] else { return }
        guard !current.results.isClosed(now: now()) else {
            notices[messageId] = .closed
            return
        }
        guard current.results.options.contains(where: { $0.id == optionId }) else { return }
        let choice = PollChoice.toggling(optionId, in: current.myOptionIds, multipleChoice: current.results.multipleChoice)
        notices.removeValue(forKey: messageId)
        let generation = (voteGenerations[messageId] ?? 0) + 1
        voteGenerations[messageId] = generation
        polls[messageId] = current.withMyChoice(choice)
        do {
            let served = try await send(choice, for: messageId)
            confirmedChoices[messageId] = served.myOptionIds
            guard voteGenerations[messageId] == generation else { return }
            polls[messageId] = served
        } catch {
            guard voteGenerations[messageId] == generation else { return }
            let confirmed = confirmedChoices[messageId] ?? []
            polls[messageId] = polls[messageId]?.withMyChoice(confirmed)
            let notice = PollVoteNotice.of(error)
            notices[messageId] = notice
            if notice == .closed { await reload(messageId) }
        }
    }

    private func send(_ choice: [String], for messageId: String) async throws -> PollViewerResults {
        guard !choice.isEmpty else {
            return try await service.retractVote(conversationId: conversationId, messageId: messageId)
        }
        return try await service.vote(conversationId: conversationId, messageId: messageId, optionIds: choice)
    }

    // MARK: - Résultats et clôture

    func openResults(_ messageId: String) {
        closeFailures.removeValue(forKey: messageId)
        resultsTarget = PollResultsTarget(messageId: messageId)
    }

    func closeResults() {
        resultsTarget = nil
    }

    /// « Clore le sondage ». Rien d'optimiste : un sondage ne se rouvre pas, la
    /// carte ne le dit donc clos que lorsque la passerelle l'a clos.
    func close(_ messageId: String) async {
        guard !closing.contains(messageId) else { return }
        closing.insert(messageId)
        closeFailures.removeValue(forKey: messageId)
        defer { closing.remove(messageId) }
        do {
            let served = try await service.close(conversationId: conversationId, messageId: messageId)
            voteGenerations[messageId] = (voteGenerations[messageId] ?? 0) + 1
            missed.remove(messageId)
            settle(served, for: messageId)
        } catch {
            guard PollErrorCode.refusal(of: error) != .closed else { return await reload(messageId) }
            closeFailures[messageId] = PollCloseFailure.of(error)
        }
    }

    // MARK: - En direct

    /// Les décomptes poussés à la room. Ceux d'une autre conversation, ou d'un
    /// sondage jamais lu ici, sont ignorés : la charge ne porte pas le choix du
    /// lecteur, et la carte le lira à son apparition.
    func receive(_ pushed: PollResults) {
        guard pushed.conversationId == conversationId, let current = polls[pushed.messageId] else { return }
        polls[pushed.messageId] = current.receiving(pushed)
    }

    private func settle(_ served: PollViewerResults, for messageId: String) {
        confirmedChoices[messageId] = served.myOptionIds
        if polls[messageId] != served { polls[messageId] = served }
    }
}

/// Un magasin par conversation, gardé le temps de la session pour qu'un fil
/// rouvert montre ses sondages sans attendre. Changer de compte vide tout.
@MainActor
final class ConversationPollStores {
    nonisolated deinit {}

    static let shared = ConversationPollStores()

    static let capacity = 12

    private let makeStore: @MainActor (String) -> ConversationPollStore
    private var stores: [String: ConversationPollStore] = [:]
    private var recency: [String] = []
    private var viewerId: String?

    init(makeStore: @escaping @MainActor (String) -> ConversationPollStore = ConversationPollStores.liveStore) {
        self.makeStore = makeStore
    }

    func store(for conversationId: String, viewerId: String? = AuthManager.shared.currentUser?.id) -> ConversationPollStore {
        if viewerId != self.viewerId {
            self.viewerId = viewerId
            stores = [:]
            recency = []
        }
        let store = stores[conversationId] ?? makeStore(conversationId)
        recency = recency.filter { $0 != conversationId } + [conversationId]
        let evicted = recency.dropLast(Self.capacity)
        stores = stores.filter { !evicted.contains($0.key) }
        stores[conversationId] = store
        recency = Array(recency.suffix(Self.capacity))
        return store
    }

    static func liveStore(_ conversationId: String) -> ConversationPollStore {
        ConversationPollStore(
            conversationId: conversationId,
            service: PollService.shared,
            voted: PollChannel.shared.voted.eraseToAnyPublisher(),
            closed: PollChannel.shared.closed.eraseToAnyPublisher()
        )
    }
}
