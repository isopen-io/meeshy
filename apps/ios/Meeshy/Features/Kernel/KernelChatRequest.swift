import SwiftUI

/// **Un chat rangé dans le Kernel, demandé d'ailleurs** (#26802) : une notification, la recherche, un widget, un lien. Le
/// Kernel s'ouvre — son code, s'il est fermé —, puis remet aussitôt l'ouverture demandée : on arrive sur le fil, jamais sur
/// la liste des chats rangés.
///
/// La feuille du Kernel est seule à la tenir : refermée sans avoir ouvert le Kernel, l'ouverture est oubliée avec elle.
@MainActor
final class KernelChatRequest {
    nonisolated deinit {}

    let conversationId: String
    private var opening: (@MainActor () -> Void)?

    init(conversationId: String, opening: @escaping @MainActor () -> Void) {
        self.conversationId = conversationId
        self.opening = opening
    }

    var isPending: Bool { opening != nil }

    /// Une seule fois : le Kernel qui se rouvre ensuite ne ramène pas au chat.
    func open() {
        guard let opening else { return }
        self.opening = nil
        opening()
    }
}

private struct KernelChatRequestKey: EnvironmentKey {
    static let defaultValue: KernelChatRequest? = nil
}

extension EnvironmentValues {
    /// Le chat pour lequel ce Kernel s'ouvre, posé par `KernelOpenPresenter`. `nil` : on l'ouvre pour lui-même.
    var kernelChatRequest: KernelChatRequest? {
        get { self[KernelChatRequestKey.self] }
        set { self[KernelChatRequestKey.self] = newValue }
    }
}

/// **Quitter le Kernel pour un chat qu'il range** : le Kernel ouvert vaut le code du chat pour UNE ouverture, puis se
/// referme (ou reste tenu le temps réglé) AVANT que le fil ne s'ouvre. La ligne touchée dans « Chats » et le chat demandé
/// d'ailleurs passent par ici.
@MainActor
struct KernelChatOpening {
    private let admit: @MainActor (_ conversationId: String) -> Void
    private let leaveKernel: @MainActor () -> Void
    private let closeHost: @MainActor () -> Void

    init(admit: @escaping @MainActor (_ conversationId: String) -> Void = { ConversationLockManager.shared.admitFromKernel($0) },
         leaveKernel: @escaping @MainActor () -> Void, closeHost: @escaping @MainActor () -> Void) {
        self.admit = admit
        self.leaveKernel = leaveKernel
        self.closeHost = closeHost
    }

    init(leaving model: KernelVaultModel, closeHost: @escaping @MainActor () -> Void) {
        self.init(leaveKernel: { KernelLingering.shared.leave(model, stay: .stored(for: model.account())) }, closeHost: closeHost)
    }

    /// Le chat demandé d'ailleurs part dès que le Kernel est ouvert. Absent de ce serveur, le Kernel ne range plus rien : le
    /// chat part aussi, et redemande son propre code au lieu de rester introuvable. Une panne passagère, elle, le garde.
    /// Effacé ou jamais créé, le Kernel libère d'abord ses chats (`KernelRootView`), puis remet celui-ci.
    nonisolated static func handsOver(phase: KernelPhase, keepsChat: Bool) -> Bool {
        switch phase {
        case .open: true
        case .unavailable: !keepsChat
        case .loading, .intro, .locked, .pausedUntil, .destroyed, .failed: false
        }
    }

    func open(_ conversationId: String, then open: @MainActor () -> Void) {
        admit(conversationId)
        leaveKernel()
        closeHost()
        open()
    }

    /// Le chat demandé d'ailleurs, s'il attend encore.
    func serve(_ request: KernelChatRequest?) {
        guard let request, request.isPending else { return }
        open(request.conversationId) { request.open() }
    }
}
