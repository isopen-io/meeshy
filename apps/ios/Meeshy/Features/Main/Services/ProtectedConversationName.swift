import Combine
import Foundation
import MeeshySDK

/// **Le nom d'une conversation protégée, sur les écrans qui sont hors d'elle** (#26800). Elle se dit, sans dire laquelle.
enum ProtectedConversationName {
    static var neutral: String {
        String(localized: "conversation.protected.name", defaultValue: "Conversation protégée", bundle: .main)
    }

    /// Le nom d'une conversation sur un écran qui se lit sans code.
    static func onLockScreen(_ name: String, of conversationId: String, locks: any ConversationLockProbing) -> String {
        locks.mayBeLocked(conversationId) ? neutral : name
    }
}

/// La question qu'un écran hors du Kernel pose avant de nommer un chat. Fail-closed comme `ConversationLockProbing` :
/// tant que les rangements ne sont pas lus, un chat protégé peut en être.
@MainActor
protocol KernelConversationProbing: AnyObject {
    func mayBeInKernel(_ conversationId: String) -> Bool
}

extension NotificationCenter {
    /// Une conversation vient d'être protégée, rangée ou rendue : ce qui la nommait se redemande.
    var conversationNamesDidChange: AnyPublisher<Void, Never> {
        publisher(for: .conversationContentLocksDidChange).map { _ in }.receive(on: DispatchQueue.main).eraseToAnyPublisher()
    }
}
