import Combine
import MeeshySDK
import MeeshyUI
import SwiftUI
import UIKit

/// **Ce qu'une fenêtre détachée a le droit de montrer de sa conversation** (#26803).
///
/// Une conversation à code ne se détache pas (`ConversationOpenRoute.mayDetach`). Mais iPadOS restaure une fenêtre à la
/// relance, et un code se pose aussi pendant qu'elle est ouverte : la question se repose à chaque montage et à chaque
/// changement des verrous.
nonisolated enum DetachedConversationAccess: Equatable, Sendable {
    case thread
    /// Les verrous ne sont pas lus : rien ne se montre, et aucun code ne se demande, il n'en existe peut-être pas.
    case locksUnread
    case code
    /// Le code de la conversation ne l'ouvre plus, seul celui du Kernel.
    case kernel

    static func resolve(mayBeLocked: Bool, isLocked: Bool, isInKernel: Bool, isAdmitted: Bool) -> DetachedConversationAccess {
        guard !isInKernel else { return .kernel }
        guard mayBeLocked, !isAdmitted else { return .thread }
        return isLocked ? .code : .locksUnread
    }
}

/// La porte d'UNE fenêtre détachée. Le code se demande par le routeur de la fenêtre (`Router.admitConversation`), comme
/// partout : elle ne retient que sa réponse.
@MainActor
final class DetachedConversationDoor: ObservableObject {
    // Même garde que `Router` : une deinit synthétisée isolée plante au démontage hors d'une tâche (iOS 26.1).
    nonisolated deinit {}

    @Published private(set) var access: DetachedConversationAccess = .locksUnread

    private let locks: ConversationLockManager
    private var conversationId: String?
    /// Le code donné vaut tant que CE verrou reste posé, comme pour un fil ouvert dans la fenêtre principale. Levé puis
    /// reposé, ou remplacé par le Kernel, il se redemande ; une sortie de session l'oublie aussi (#20761).
    private var isAdmitted = false
    private var lockWatch: AnyCancellable?
    private var exitWatch: AnyCancellable?

    init(locks: ConversationLockManager = .shared, center: NotificationCenter = .default) {
        self.locks = locks
        // Le retour au premier plan relit aussi : un serveur qui cesse de servir le Kernel ne l'annonce pas ici.
        lockWatch = center.publisher(for: .conversationContentLocksDidChange)
            .merge(with: center.publisher(for: UIApplication.didBecomeActiveNotification))
            .sink { [weak self] _ in self?.readLocks() }
        exitWatch = center.publisher(for: .conversationLockSessionDidExit).sink { [weak self] _ in
            self?.isAdmitted = false
            self?.readLocks()
        }
    }

    func watch(_ conversationId: String) {
        if conversationId != self.conversationId {
            self.conversationId = conversationId
            isAdmitted = false
        }
        readLocks()
    }

    /// Le routeur vient d'admettre l'ouverture de `conversationId`.
    func admit(_ conversationId: String) {
        guard conversationId == self.conversationId else { return }
        isAdmitted = true
        readLocks()
    }

    private func readLocks() {
        guard let conversationId else { return }
        let isInKernel = locks.isInKernel(conversationId)
        let mayBeLocked = locks.mayBeLocked(conversationId)
        if isInKernel || !mayBeLocked { isAdmitted = false }
        let next = DetachedConversationAccess.resolve(
            mayBeLocked: mayBeLocked, isLocked: locks.isLocked(conversationId), isInKernel: isInKernel, isAdmitted: isAdmitted
        )
        if next != access { access = next }
    }
}

/// La fenêtre d'une conversation à code, avant son code : ni nom, ni avatar, ni extrait.
struct DetachedConversationLockedView: View {
    let onUnlock: () -> Void

    var body: some View {
        VStack(spacing: MeeshySpacing.lg) {
            Image(systemName: "lock.fill")
                .font(MeeshyFont.relative(MeeshyFont.largeTitleSize, weight: .regular))
                .foregroundStyle(MeeshyColors.indigo500)
                .accessibilityHidden(true)
            Text(String(localized: "conversation.lock.title.locked", defaultValue: "Conversation verrouillée", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.titleSize, weight: .bold))
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            MeeshyButton(String(localized: "conversation.lock.title.unlock", defaultValue: "Déverrouiller", bundle: .main), action: onUnlock)
        }
        .padding(MeeshySpacing.xl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

extension DetachedWindowOpener {
    /// L'image qu'iPadOS garde d'une fenêtre passée derrière montre encore le fil d'une conversation qu'on vient de
    /// protéger : elle se refait, couverte.
    static func refreshBackgroundSnapshots() {
        guard UIApplication.shared.supportsMultipleScenes else { return }
        UIApplication.shared.openSessions
            .filter { keepsAnOldSnapshot($0.scene?.activationState) }
            .forEach { UIApplication.shared.requestSceneSessionRefresh($0) }
    }

    /// `nil` : la scène est débranchée, il ne reste d'elle que son image.
    nonisolated static func keepsAnOldSnapshot(_ state: UIScene.ActivationState?) -> Bool {
        switch state {
        case .foregroundActive?, .foregroundInactive?: false
        case .background?, .unattached?, nil: true
        @unknown default: true
        }
    }
}
