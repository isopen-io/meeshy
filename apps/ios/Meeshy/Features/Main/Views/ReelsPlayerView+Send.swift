import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - « Envoyer » un réel (#14310, #21306)
//
// Un geste, une feuille, un vocabulaire commun à la story, au réel et au
// post : « Envoyer » (rail et ⋯) ouvre la vue d'envoi Meeshy, qui crée le lien
// de l'utilisateur dès son ouverture. « Partager » hors de Meeshy vit DANS
// cette vue (`ShareSheetView`, outil `shareOut`), à côté d'« Enregistrer ».

/// La carte qu'« Envoyer » remet à la feuille Meeshy.
@MainActor
enum ReelSend {
    static func subject(for reel: FeedPost) -> ShareSubject {
        .publication(reel, isReel: true)
    }

    /// Le toucher : retour haptique, engagement compté, feuille ouverte
    /// AUSSITÔT — le lien se frappe pendant que la feuille charge.
    static func open(_ reel: FeedPost) -> SharedContentWrapper {
        EngagementTracker.shared.recordAction(.shared, surface: .reels)
        return SharedContentWrapper(subject: subject(for: reel))
    }
}

/// La vue d'envoi du lecteur de réels, présentée par sa racine stable.
struct ReelShareSheets: ViewModifier {
    @Binding var sent: SharedContentWrapper?
    let onClose: () -> Void
    /// « Enregistrer » le réel depuis la vue d'envoi (#21306).
    var onSave: (() -> Void)? = nil
    @Environment(\.routerCommands) private var router

    func body(content: Content) -> some View {
        content
            .sheet(item: $sent) { wrapper in
                ShareSheetView(
                    subject: wrapper.subject,
                    actions: ShareSheetHostActions(onOpenConversation: { conversation in
                        onClose()
                        router.navigateToConversation(conversation)
                    }, onSave: onSave),
                    onDismiss: { sent = nil }
                )
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
            }
    }
}
