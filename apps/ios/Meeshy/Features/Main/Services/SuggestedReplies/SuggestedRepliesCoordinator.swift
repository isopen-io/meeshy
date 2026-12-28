import Foundation
import MeeshySDK

// MARK: - Le coordinateur des réponses suggérées (#22908, #22920)
//
// La loi du déclenchement décide s'il faut suggérer ; le moteur local rédige, s'il
// est là et s'il répond avant l'échéance ; la loi de sortie relit ce qu'il propose.
// UNE seule liste par ancre : celle du modèle s'il répond à temps, sinon le
// plancher, sinon rien. Une fois posée, elle ne change plus pour cette ancre.
//
// Ce qui interrompt l'interrompt vraiment : la frappe et le défilement cachent la
// liste (et coupent une rédaction en cours), une nouvelle ancre, un contenu protégé
// qui sort du témoin, le changement de régime de chiffrement et le départ de l'écran
// la jettent. Une seule rédaction à la fois. Tout vit en mémoire et meurt avec
// l'écran : rien ne s'écrit, rien ne se journalise.

@MainActor
final class SuggestedRepliesCoordinator: ObservableObject {
    nonisolated deinit {}

    static let defaultDeadline: Duration = .milliseconds(1500)

    /// Les silences qui CACHENT la liste sans la jeter : l'ancre et son contexte
    /// n'ont pas changé, seul l'écran ne la montre pas.
    private static let hidingReasons: Set<SuggestedReplySilenceReason> = [.anchorNotDisplayed, .composerNotEmpty]

    /// Les silences d'un fil qui attend une réponse : le bon moment pour préparer le modèle.
    private static let warmingReasons: Set<SuggestedReplySilenceReason> = [.lastIsMine, .anchorNotDisplayed, .composerNotEmpty]

    @Published private(set) var replies: [SuggestedReply] = []

    private let engine: any SuggestedReplyEngineProviding
    private let deadline: Duration
    private var regime: String?
    private var anchor: SuggestedRepliesAnchor?
    private var settled: [SuggestedReply]?
    private var generation = 0
    private var inference: Task<Void, Never>?
    private var watchdog: Task<Void, Never>?
    private var expiry: Task<Void, Never>?
    private var prewarmedLanguage: String?

    init(
        engine: any SuggestedReplyEngineProviding = SuggestedReplyEngineFactory.shared,
        deadline: Duration = SuggestedRepliesCoordinator.defaultDeadline
    ) {
        self.engine = engine
        self.deadline = deadline
    }

    /// Rejoue la loi sur l'état présent du fil. `regime` est le mode de chiffrement de
    /// la conversation : quand il change, tout ce qui précède est jeté.
    func update(_ input: SuggestedRepliesPlanInput, regime: String) {
        if regime != self.regime {
            reset()
            self.regime = regime
        }
        let plan = SuggestedReplyPlanLaw.plan(input)
        prewarmIfEligible(input, plan: plan)
        switch plan {
        case .silent(let reason) where Self.hidingReasons.contains(reason):
            hide()
        case .silent:
            reset()
        case .suggest(let suggestion):
            present(suggestion, incomingText: input.items.last?.text, now: input.now)
        }
    }

    /// Le départ de l'écran : la rédaction en cours s'arrête, la liste disparaît.
    func cancel() {
        reset()
        regime = nil
    }

    // MARK: Les états

    private func present(_ suggestion: SuggestedRepliesSuggestion, incomingText: String?, now: Int64) {
        let next = SuggestedRepliesAnchor(suggestion)
        if let anchor, anchor.stillHolds(for: next) {
            if let settled {
                show(settled)
            } else if inference == nil {
                self.anchor = next
                start(suggestion, incomingText: incomingText, now: now)
            }
            return
        }
        reset()
        anchor = next
        start(suggestion, incomingText: incomingText, now: now)
    }

    private func hide() {
        show([])
        guard settled == nil else { return }
        generation &+= 1
        stopWork(interruptingEngine: true)
    }

    private func reset() {
        generation &+= 1
        stopWork(interruptingEngine: true)
        expiry?.cancel()
        expiry = nil
        anchor = nil
        settled = nil
        show([])
    }

    private func show(_ list: [SuggestedReply]) {
        guard replies != list else { return }
        replies = list
    }

    // MARK: La rédaction

    private func start(_ suggestion: SuggestedRepliesSuggestion, incomingText: String?, now: Int64) {
        generation &+= 1
        let ticket = generation
        armExpiry(at: suggestion.context.expiresAt, now: now, ticket: ticket)
        guard engine.isAvailable(for: suggestion.replyLanguage) else {
            settle(suggestion.floor, ticket: ticket, interruptingEngine: false)
            return
        }
        inference = Task { [weak self] in
            await self?.draft(suggestion, incomingText: incomingText, ticket: ticket)
        }
        let deadline = deadline
        watchdog = Task { [weak self] in
            guard await cancellableSleep(for: deadline) else { return }
            self?.settle(suggestion.floor, ticket: ticket, interruptingEngine: true)
        }
    }

    private func draft(_ suggestion: SuggestedRepliesSuggestion, incomingText: String?, ticket: Int) async {
        let candidates: [SuggestedReplyCandidate]
        do {
            candidates = try await engine.suggest(context: suggestion.context, replyLanguage: suggestion.replyLanguage)
        } catch {
            guard !Task.isCancelled else { return }
            settle(suggestion.floor, ticket: ticket, interruptingEngine: false)
            return
        }
        guard !Task.isCancelled else { return }
        let accepted = SuggestedReplyOutputLaw.accept(
            candidates: candidates,
            replyLanguage: suggestion.replyLanguage,
            incomingText: incomingText,
            floor: suggestion.floor
        )
        settle(accepted ?? suggestion.floor, ticket: ticket, interruptingEngine: false)
    }

    private func settle(_ list: [SuggestedReply], ticket: Int, interruptingEngine: Bool) {
        guard ticket == generation, settled == nil else { return }
        stopWork(interruptingEngine: interruptingEngine)
        let kept = list.count >= 2 ? list : []
        settled = kept
        show(kept)
    }

    private func stopWork(interruptingEngine: Bool) {
        let wasDrafting = inference != nil
        inference?.cancel()
        inference = nil
        watchdog?.cancel()
        watchdog = nil
        if wasDrafting && interruptingEngine { engine.cancelPending() }
    }

    /// La liste meurt avec le premier contenu du contexte qui se détruit.
    private func armExpiry(at expiresAt: Int64?, now: Int64, ticket: Int) {
        expiry?.cancel()
        expiry = nil
        guard let expiresAt else { return }
        let delay = Duration.milliseconds(max(0, expiresAt - now))
        expiry = Task { [weak self] in
            guard await cancellableSleep(for: delay) else { return }
            self?.expire(ticket: ticket)
        }
    }

    private func expire(ticket: Int) {
        guard ticket == generation else { return }
        reset()
    }

    private func prewarmIfEligible(_ input: SuggestedRepliesPlanInput, plan: SuggestedRepliesPlan) {
        guard input.enabled, !input.readOnly,
              case .silent(let reason) = plan, Self.warmingReasons.contains(reason),
              let language = SuggestedReplyText.baseLanguage(input.readerLanguage),
              language != prewarmedLanguage,
              engine.isAvailable(for: language) else { return }
        prewarmedLanguage = language
        engine.prewarm(replyLanguage: language)
    }
}

/// Ce qui fait qu'une liste posée vaut encore : même ancre, même texte servi, même
/// langue, et aucun contenu protégé sorti du témoin depuis.
private struct SuggestedRepliesAnchor {
    let anchorId: String
    let replyLanguage: String
    let lastEntry: SuggestedReplyContextEntry?
    let protectedIds: Set<String>

    init(_ suggestion: SuggestedRepliesSuggestion) {
        anchorId = suggestion.anchorId
        replyLanguage = suggestion.replyLanguage
        lastEntry = suggestion.context.entries.last
        protectedIds = Set(suggestion.context.protectedIds)
    }

    func stillHolds(for next: SuggestedRepliesAnchor) -> Bool {
        anchorId == next.anchorId
            && replyLanguage == next.replyLanguage
            && lastEntry == next.lastEntry
            && protectedIds.isSubset(of: next.protectedIds)
    }
}
