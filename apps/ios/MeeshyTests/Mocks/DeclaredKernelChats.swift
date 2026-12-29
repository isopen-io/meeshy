@testable import Meeshy

/// Les chats que l'appareil tient pour protégés et rangés dans le Kernel, déclarés par le test.
@MainActor
final class DeclaredKernelChats: KernelConversationProbing, ConversationLockProbing {
    nonisolated deinit {}

    var ids: Set<String>

    init(_ ids: Set<String> = []) {
        self.ids = ids
    }

    func mayBeInKernel(_ conversationId: String) -> Bool { ids.contains(conversationId) }
    func mayBeLocked(_ conversationId: String) -> Bool { ids.contains(conversationId) }
}
