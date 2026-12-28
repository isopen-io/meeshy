import Foundation
import MeeshySDK

/// LA VUE D'UNE STORY, écrite puis envoyée (#26654) — le corps réel de `StoryViewModel.markViewedOutboxEnqueuer`.
@MainActor
enum StoryViewReporter {
    /// #26654 — la vue voyage dans le lot des mesures (`AudienceEventsQueue`),
    /// avec le premier contact de la même story. Sa ligne d'outbox est écrite
    /// AVANT et ne part seule qu'après `grace` : le lot reçu la retire,
    /// un lot perdu ou une app tuée la laisse rejouer sous le même `eventId`.
    static func report(
        _ storyId: String,
        entry: ContentEntry,
        outbox: OfflineQueue = .shared,
        audience: AudienceEventsQueue = .shared,
        flushOutbox: @MainActor () async -> Void = { await OutboxFlushTrigger.flushNow() }
    ) async throws {
        let payload = MarkStoryViewedPayload(
            clientMutationId: ClientMutationId.generate(),
            storyId: storyId,
            entry: entry
        )
        let viewedAt = Date()
        let rowId = try await outbox.enqueue(
            .markStoryViewed, payload: payload, conversationId: storyId,
            firstAttemptAt: viewedAt.addingTimeInterval(grace)
        )
        audience.record(DurableSocialEvent(stamped: OutboxDispatcher.storyView(payload, queuedAt: viewedAt)) {
            await outbox.withdraw(outboxId: rowId)
        })
        // Ce passage n'envoie pas la ligne différée : il arme son réveil. Sans
        // lui, la ligne dort `.pending` jusqu'à ce qu'une mutation SANS RAPPORT
        // (envoi, réaction) réveille le videur — la pastille affichait
        // « Synchronisation des vues story » en boucle sans jamais se vider.
        // Même correctif que `markAsRead` (cf. OutboxFlushTrigger).
        await flushOutbox()
    }

    /// Le temps laissé au lot commun avant que la vue reparte seule : sa fenêtre
    /// d'une seconde, puis un aller-retour sur un réseau lent.
    nonisolated static let grace: TimeInterval = 8
}
