import Foundation
import MeeshySDK
import MeeshyUI
import SwiftUI

/// « Kernel », au bord de tête d'un chat protégé (#26777) : le chat quitte « Chats protégés » et ne s'ouvre plus que derrière
/// le code du Kernel, sur cet appareil. **Son propre code se demande d'abord** (#26897) : une fois rangé, il ne se demande
/// plus, et le Kernel l'ouvrirait à qui n'a jamais su ce code. Sans Kernel, on mène à sa création plutôt que d'enfermer un
/// chat dans un coffre absent, sans demander un code pour rien.
@MainActor
struct ConversationKernelMove {
    enum Readiness: Equatable { case asksCode, needsKernel, failed }

    /// Un compte, sur un serveur connu pour servir le Kernel, avec le client qui l'ouvre. Sans requête.
    static var isOffered: Bool { KernelEntryAvailability.offersKeep(isRegistered: KernelEntryAvailability.accountIsRegistered) }

    var status: @MainActor () async throws -> KernelStatus = { try await KernelService.shared.status() }
    var move: @MainActor (String) -> Bool = { ConversationLockManager.shared.moveToKernelBehindCode($0) }

    func readiness() async -> Readiness {
        guard let status = try? await status() else { return .failed }
        return status.state == .active && status.ready != false ? .asksCode : .needsKernel
    }

    /// Le geste : la feuille du code se présente, seulement s'il y a un Kernel où ranger. Rien ne se présente si, le temps de
    /// la réponse, une autre feuille s'est ouverte ou « Chats protégés » s'est refermé (`isShown`).
    static func begin(
        _ conversation: Conversation, mode: Binding<ConversationLockSheet.Mode>, sheet: Binding<Conversation?>,
        isShown: @escaping @MainActor () -> Bool
    ) {
        Task {
            switch await ConversationKernelMove().readiness() {
            case .asksCode:
                guard sheet.wrappedValue == nil, isShown() else { return }
                mode.wrappedValue = .moveToKernel
                sheet.wrappedValue = conversation
            case .needsKernel:
                FeedbackToastManager.shared.showNotice(ConversationKernelCopy.needsKernel)
                openKernel()
            case .failed:
                FeedbackToastManager.shared.showError(ConversationKernelCopy.failed)
            }
        }
    }

    /// Le code du chat vient d'être accepté.
    static func finish(_ conversationId: String, name: String) {
        guard ConversationKernelMove().move(conversationId) else {
            return FeedbackToastManager.shared.showError(ConversationKernelCopy.failed)
        }
        FeedbackToastManager.shared.showSuccess(
            FeedbackToast(message: ConversationKernelCopy.moved(name), type: .success, actionLabel: KernelKeepCopy.open),
            tapAction: { openKernel() }
        )
    }

    private static func openKernel() { KernelOpenPresenter.shared.open(on: .chats) }
}

enum ConversationKernelCopy {
    static var action: String { String(localized: "kernel.title", defaultValue: "Kernel", bundle: .main) }
    static func moved(_ name: String) -> String {
        String(format: String(localized: "conversation.kernel.moved", defaultValue: "%@ est dans le Kernel de cet appareil", bundle: .main), name)
    }
    static func enterCode(_ name: String) -> String {
        String(format: String(localized: "conversation.kernel.enterCode", defaultValue: "Saisissez le code de %@ pour le ranger dans le Kernel", bundle: .main), name)
    }
    static var needsKernel: String {
        String(localized: "conversation.kernel.needsKernel", defaultValue: "Crée d'abord ton Kernel, puis range ce chat", bundle: .main)
    }
    static var failed: String {
        String(localized: "conversation.kernel.failed", defaultValue: "Ce chat n'a pas pu être rangé. Réessaie dans un instant.", bundle: .main)
    }
}
