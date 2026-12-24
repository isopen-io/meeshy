import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// Toucher 👀 dit qui épie (#26295). La modale se pose par-dessus ce qui est DÉJÀ présenté (une conversation ouverte en
/// regard, une fenêtre d'iPad), comme « Notre cercle » ouvert depuis sa pastille.
@MainActor
enum ConversationPeekersPresenter {
    static func present(_ conversation: Conversation) {
        guard let window = DeviceLayout.activeWindow, let root = window.rootViewController else { return }
        let host = sequence(first: root, next: \.presentedViewController).reduce(root) { _, next in next }
        // Une seconde touche pendant que la feuille monte n'en empile pas une autre.
        guard !(host is ConversationPeekersHostingController) else { return }
        let sheet = ConversationPeekersHostingController(rootView: ConversationPeekersPresentedSheet(conversation: conversation))
        sheet.overrideUserInterfaceStyle = window.overrideUserInterfaceStyle
        sheet.modalPresentationStyle = .pageSheet
        if let feuille = sheet.sheetPresentationController {
            feuille.detents = window.traitCollection.preferredContentSizeCategory.isAccessibilityCategory
                ? [.large()] : [.medium(), .large()]
            feuille.prefersGrabberVisible = true
        }
        host.present(sheet, animated: !UIAccessibility.isReduceMotionEnabled)
    }
}

/// L'hôte UIKit de la modale : un type à lui, pour qu'un double toucher se reconnaisse.
final class ConversationPeekersHostingController: UIHostingController<ConversationPeekersPresentedSheet> {
    nonisolated deinit {}
}

/// La modale, avec ce que l'environnement de la racine ne lui apporte pas.
struct ConversationPeekersPresentedSheet: View {
    let conversation: Conversation

    var body: some View {
        ConversationPeekersSheet(conversation: conversation, peekers: PresenceManager.shared.peekers)
            .environment(\.conversationPeekSource, PresenceManager.shared.peekers.source)
            .environment(\.meeshyForceReduceMotion, MeeshyAccessibilityPreferences.shared.reduceMotion)
    }
}
