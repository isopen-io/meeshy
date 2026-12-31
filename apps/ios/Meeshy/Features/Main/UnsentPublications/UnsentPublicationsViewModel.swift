import Foundation
import Combine
import MeeshySDK

/// **Ce qui attend encore sur l'appareil** (#13415, #26958) : les publications
/// que le serveur n'a pas confirmées, et les brouillons. Chaque action répond
/// tout de suite ; la file confirme ensuite, et un refus remet la ligne à sa
/// place.
@MainActor
final class UnsentPublicationsViewModel: ObservableObject {
    @Published private(set) var publications: [UnsentPublication] = []
    @Published private(set) var drafts: [ComposerAutosaveSummary] = []
    @Published private(set) var hasLoaded = false
    @Published private(set) var reopenable: Set<String> = []
    /// La part envoyée de chaque publication, de 0 à 1.
    @Published private(set) var fractions: [String: Double] = [:]

    private let source: UnsentPublicationsSource
    private let drawers: UnsentPublicationDrafts
    private let changes: AnyPublisher<Void, Never>
    private let progress: AnyPublisher<[String: Double], Never>
    private let sleep: @concurrent @Sendable (Duration) async throws -> Void

    init(source: UnsentPublicationsSource = UnsentPublicationsLive.source,
         drafts: UnsentPublicationDrafts = UnsentPublicationsLive.drafts,
         changes: AnyPublisher<Void, Never> = UnsentPublicationsLive.changes,
         progress: AnyPublisher<[String: Double], Never> = UnsentPublicationsLive.progress,
         sleep: @escaping @concurrent @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) }) {
        self.source = source
        self.drawers = drafts
        self.changes = changes
        self.progress = progress
        self.sleep = sleep
    }

    nonisolated deinit {}

    /// Ce que la pastille de l'archive compte.
    var count: Int { publications.count + drafts.count }

    /// La publication dont la zone de création dit l'état : celle qui part,
    /// sinon celle qui a échoué, sinon la prochaine à partir.
    var headline: UnsentPublication? {
        publications.first { $0.state == .sending }
            ?? publications.first { $0.state == .failed }
            ?? publications.last
    }

    /// Relit la file et les tiroirs. La composition gardée d'une publication
    /// que la file ne tient plus est retirée : le serveur l'a confirmée, ou son
    /// auteur l'a supprimée.
    ///
    /// Les tiroirs se lisent AVANT la file : une publication y entre après
    /// avoir été acceptée, donc la lire en second ne peut pas la rater. Et une
    /// file illisible n'efface rien.
    func load() async {
        let contents = await drawers.drawers()
        guard let queue = await source.unsentPublicationsSnapshot() else {
            show(drafts: contents.drafts)
            hasLoaded = true
            return
        }
        contents.parkedIds.subtracting(queue.queuedIds).forEach(drawers.discardDraft(of:))
        show(drafts: contents.drafts)
        if publications != queue.publications { publications = queue.publications }
        let kept = contents.parkedIds.intersection(queue.publications.map(\.id))
        if reopenable != kept { reopenable = kept }
        if !hasLoaded { hasLoaded = true }
    }

    private func show(drafts lus: [ComposerAutosaveSummary]) {
        if drafts != lus { drafts = lus }
    }

    /// Suit la file tant que la vue vit. Les signaux disent qu'une ligne entre
    /// ou sort ; la relecture espacée couvre l'état d'un envoi, que rien
    /// n'annonce quand il s'arrête.
    func follow() async {
        await load()
        async let signals: Void = followChanges()
        async let states: Void = followStates()
        async let shares: Void = followProgress()
        _ = await (signals, states, shares)
    }

    private func followProgress() async {
        for await lues in progress.values where fractions != lues {
            fractions = lues
        }
    }

    private func followChanges() async {
        for await _ in changes.values {
            await load()
        }
    }

    private func followStates() async {
        while !Task.isCancelled {
            guard (try? await sleep(.seconds(4))) != nil else { return }
            guard !publications.isEmpty else { continue }
            await load()
        }
    }

    func canReopen(_ id: String) -> Bool {
        reopenable.contains(id)
    }

    /// Retire la publication de la file et rend sa composition au meuble. Un
    /// brouillon déjà en cours est rangé à côté, jamais écrasé.
    func reopen(_ id: String) async -> UnsentPublicationReopening {
        guard reopenable.contains(id) else { return .failed }
        switch await source.cancelPendingPublication(clientMutationId: id) {
        case .removed:
            drawers.resume(.publication(id))
            publications.removeAll { $0.id == id }
            reopenable.remove(id)
            return .reopened
        case .cancelRequested:
            drawers.keepAsDraft(id)
            await load()
            return .keptAsDraft
        case .notFound:
            await load()
            return .alreadySending
        case .failed:
            return .failed
        }
    }

    func resume(_ draft: ComposerAutosaveSummary) {
        drawers.resume(draft.slot)
    }

    func delete(_ draft: ComposerAutosaveSummary) {
        drafts.removeAll { $0.id == draft.id }
        drawers.discard(draft.slot)
    }

    /// `false` si la file n'a pas pu réarmer la ligne.
    @discardableResult
    func retry(_ id: String) async -> Bool {
        guard let index = publications.firstIndex(where: { $0.id == id }) else { return false }
        let before = publications[index]
        publications[index] = UnsentPublication(draft: before.draft, state: .waiting, lastError: nil)
        let rearmed = (try? await source.retryPublication(clientMutationId: id)) != nil
        await load()
        return rearmed
    }

    /// Le SEUL chemin par lequel une publication non envoyée quitte
    /// l'appareil sans être publiée.
    @discardableResult
    func delete(_ id: String) async -> PublicationCancellation {
        guard let index = publications.firstIndex(where: { $0.id == id }) else { return .notFound }
        let removed = publications.remove(at: index)
        let verdict = await source.cancelPendingPublication(clientMutationId: id)
        switch verdict {
        case .removed, .cancelRequested:
            drawers.discardDraft(of: id)
            reopenable.remove(id)
        case .notFound:
            break
        case .failed:
            publications.insert(removed, at: min(index, publications.count))
        }
        return verdict
    }
}
