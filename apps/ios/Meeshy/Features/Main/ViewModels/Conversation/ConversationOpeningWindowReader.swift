import Foundation
import MeeshySDK
import os

/// La lecture d'une fenêtre d'ouverture, d'un bout à l'autre HORS du fil principal (#24171) : la base, le cache
/// des traductions et la conversion des messages. Chaque retour au fil principal entre deux étapes attendait
/// que l'écran de la conversation ait fini de se bâtir, et la fenêtre n'arrivait qu'après la première image.
nonisolated enum ConversationOpeningWindowReader {

    @concurrent
    static func read(
        conversationId: String, ownerId: String, prism: [String],
        persistence: MessagePersistenceActor, windowSize: Int
    ) async -> ConversationOpeningWindow? {
        let repository = MessageRepository(persistence: persistence)
        async let recent = (try? await repository.recentTranslations(
            conversationId: conversationId, limit: ConversationOpeningTranslations.recentLimit
        )) ?? [:]
        let records = (try? repository.messageWindow(
            conversationId: conversationId, mode: .latest, anchor: nil, initialWindowSize: windowSize
        )) ?? []
        guard !records.isEmpty else { return nil }
        let domain = MessageDomainPreparation.converting(records, currentUserId: ownerId)
        let translations = await ConversationOpeningTranslations.resolve(
            messageIds: records.map(\.localId), recent: await recent,
            reads: ConversationOpeningTranslations.Reads(
                cached: { await CacheCoordinator.shared.cachedTranslations(for: $0) },
                persisted: { (try? await repository.translations(forMessageIds: $0)) ?? [:] }
            ),
            prism: MessageTranslationMerge.prism(of: prism)
        )
        Logger.ui.notice("perf:ios.conversation.windowRead records=\(records.count, privacy: .public)")
        return ConversationOpeningWindow(
            ownerId: ownerId, prism: prism, records: records, translations: translations, domain: domain
        )
    }
}
