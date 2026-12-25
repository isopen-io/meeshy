import SwiftUI
import MeeshySDK

// MARK: - La fiche de la conversation, et ce que son onglet Médias déclenche (#8103)

/// **Le montage de la fiche a quitté `ConversationView.body`** — l'hôte est
/// hors budget de taille, et câbler l'écran « Médias, liens et documents »
/// dans son corps était interdit avant d'en sortir quelque chose. Ce
/// modificateur emporte la feuille ET son câblage : l'hôte y perd des lignes.
///
/// Deux actions, deux SÉQUENCES :
/// - **toucher un média** : la galerie de la conversation (#8095) s'ouvre
///   PAR-DESSUS la fiche — celle du fil, qui sait répondre, réagir et
///   recomposer — et la fermer rend la fiche à son onglet Médias, à sa
///   position (#25189). Un geste qui continue dans le fil (composer,
///   transférer, citer) referme la fiche après la galerie, et c'est la
///   fermeture de la fiche qui le promeut ;
/// - **aller au message** : la fiche se ferme et le surlignage SCOPÉ du
///   routeur prend le relais — `ConversationView` le consomme par son chemin
///   unique (défilement si chargé, sinon fenêtre `around`).
struct ConversationInfoSheetLayer: ViewModifier {
    @Binding var composerState: ConversationComposerState
    let conversation: Conversation?
    let accentColor: String
    let messages: [Message]
    let router: Router
    let onConversationUpdated: (Conversation) -> Void
    /// La galerie de la conversation, hôte `.infoSheet`, ouverte sur la pièce liée.
    let gallery: (Binding<MessageAttachment?>) -> ConversationMediaGalleryLayer
    /// La pièce que la galerie montre PAR-DESSUS la fiche. Tenue ici, pas dans
    /// l'état du fil : une valeur de plus dans `ConversationScrollState` alourdit
    /// chaque couche qui le porte.
    @State private var galleryAttachment: MessageAttachment?

    func body(content: Content) -> some View {
        content.sheet(isPresented: $composerState.showConversationInfo, onDismiss: handOffAfterSheet) {
            sheetContent.modifier(gallery($galleryAttachment))
        }
    }

    @ViewBuilder
    private var sheetContent: some View {
        if let conversation {
            ConversationInfoSheet(
                conversation: conversation,
                accentColor: accentColor,
                messages: messages,
                opensOn: composerState.infoTab,
                mediaHubActions: actions(for: conversation),
                onConversationUpdated: onConversationUpdated
            )
        }
    }

    private func actions(for conversation: Conversation) -> ConversationMediaHubActions {
        ConversationMediaHubActions(
            openVisual: { attachment in
                GalleryPrewarm.warm(attachment)
                galleryAttachment = attachment
            },
            goToMessage: { messageId in
                router.pendingHighlightConversationId = conversation.id
                router.pendingHighlightMessageId = messageId
                composerState.showConversationInfo = false
            }
        )
    }

    private func handOffAfterSheet() {
        galleryAttachment = nil
        composerState.infoClosed()
        composerState.promoteDeferredHandoffs()
    }
}
