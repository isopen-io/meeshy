import Foundation
import MeeshySDK
import MeeshyUI

/// « Kernel », au bord de tête d'un chat protégé (#26777) : le chat quitte « Chats protégés » et ne s'ouvre plus que derrière
/// le code du Kernel, sur cet appareil. Sans Kernel, on mène à sa création plutôt que d'enfermer un chat dans un coffre absent.
@MainActor
struct ConversationKernelMove {
    enum Outcome: Equatable { case moved, needsKernel, failed }

    /// Un compte, sur un serveur connu pour servir le Kernel, avec le client qui l'ouvre. Sans requête.
    static var isOffered: Bool { KernelEntryAvailability.offersKeep(isRegistered: KernelEntryAvailability.accountIsRegistered) }

    var status: @MainActor () async throws -> KernelStatus = { try await KernelService.shared.status() }
    var move: @MainActor (String) -> Bool = { ConversationLockManager.shared.moveToKernel($0) }

    func run(_ conversationId: String) async -> Outcome {
        guard let status = try? await status() else { return .failed }
        guard status.state == .active, status.ready != false else { return .needsKernel }
        return move(conversationId) ? .moved : .failed
    }

    static func perform(on conversationId: String, name: String) {
        Task {
            let openKernel = { KernelOpenPresenter.shared.open(on: .chats) }
            switch await ConversationKernelMove().run(conversationId) {
            case .moved:
                FeedbackToastManager.shared.showSuccess(
                    FeedbackToast(message: ConversationKernelCopy.moved(name), type: .success, actionLabel: KernelKeepCopy.open), tapAction: openKernel)
            case .needsKernel:
                FeedbackToastManager.shared.showNotice(ConversationKernelCopy.needsKernel)
                openKernel()
            case .failed:
                FeedbackToastManager.shared.showError(ConversationKernelCopy.failed)
            }
        }
    }
}

enum ConversationKernelCopy {
    static var action: String { String(localized: "kernel.title", defaultValue: "Kernel", bundle: .main) }
    static func moved(_ name: String) -> String {
        String(format: String(localized: "conversation.kernel.moved", defaultValue: "%@ est dans le Kernel de cet appareil", bundle: .main), name)
    }
    static var needsKernel: String {
        String(localized: "conversation.kernel.needsKernel", defaultValue: "Crée d'abord ton Kernel, puis range ce chat", bundle: .main)
    }
    static var failed: String {
        String(localized: "conversation.kernel.failed", defaultValue: "Ce chat n'a pas pu être rangé. Réessaie dans un instant.", bundle: .main)
    }
}
