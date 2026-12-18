import Foundation

/// **Le fil fermé ne tient pas pour vrai ce que la passerelle annonce en clair
/// dans une conversation chiffrée de bout en bout** (#24408) : la mémoire du
/// compte le dit (`remembered`), ou la ligne de liste que le cache garde.
/// La ligne de message, elle, se juge là où elle est lue
/// (`ServedSignalAdmission.applies`).
enum ServedSignalConversationGate {

    static func admits(
        _ conversationId: String, remembered: ServedSignalAdmission.ConversationSeals?, cache: CacheCoordinator
    ) async -> Bool {
        if remembered?(conversationId) == true { return false }
        let listed = await cache.conversations.loadIgnoringExpiry(for: "list")?.items ?? []
        return admits(conversationId, listed: listed)
    }

    /// Pur : le régime que la liste en cache sert pour cette conversation.
    static func admits(_ conversationId: String, listed: [MeeshyConversation]) -> Bool {
        !EndToEndPlaintextLaw.isEndToEndConversation(listed.first { $0.id == conversationId }?.encryptionMode)
    }
}
