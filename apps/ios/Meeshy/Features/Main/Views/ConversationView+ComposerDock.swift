import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Le dock du composeur : suggestions et zone de saisie
//
// Extrait de `ConversationView.swift` (cohésion). Le dock empile, au bas de
// l'écran, deux choses qui partagent un même sol (la pastille de
// synchronisation) : la ZONE (composeur, barre de sélection ou zone
// « débloquer » — choisie par l'hôte, qui connaît l'état). Les mentions vivent
// dans la bande au-dessus du champ de la barre (#22484).
// Les emojis vivent dans le tiroir du (+) de la barre (#22112). La zone est un `@ViewBuilder`, pas un `AnyView` : la
// structure de la branche choisie reste celle que SwiftUI suivait avant.

struct ConversationComposerDock<Zone: View>: View {
    let viewModel: ConversationViewModel
    let composerText: ConversationComposerTextModel
    @Binding var composerState: ConversationComposerState
    let accentColor: String
    let onHeightChange: (CGFloat) -> Void
    let zone: Zone

    init(
        viewModel: ConversationViewModel,
        composerText: ConversationComposerTextModel,
        composerState: Binding<ConversationComposerState>,
        accentColor: String,
        onHeightChange: @escaping (CGFloat) -> Void,
        @ViewBuilder zone: () -> Zone
    ) {
        self.viewModel = viewModel
        self.composerText = composerText
        self._composerState = composerState
        self.accentColor = accentColor
        self.onHeightChange = onHeightChange
        self.zone = zone()
    }

    var body: some View {
        VStack {
            VStack(spacing: 0) {
                // #4005 — la barre de sélection REMPLACE le composer, jamais un
                // troisième bandeau au-dessus : composer un nouveau message et
                // sélectionner des anciens messages sont deux intentions qui ne
                // coexistent pas.
                zone
            }
            // Composer transparent, sans fond (#3920): le seul état qui dépendait de ce matériau
            // PARTAGÉ était le composer nu — `MentionSuggestionOverlay`,
            // `EmojiKeyboardPanel`, `closedConversationBanner` et
            // `blockedComposerZone` se dotent CHACUN de leur propre fond
            // (`.ultraThinMaterial`/`.regularMaterial`), donc aucun n'en
            // dépend plus ici.
            // La barre est le sol de la pastille de synchronisation, qui la
            // suit sur le clavier (#10840) ; sa hauteur brute sert toujours
            // la réserve basse du fil.
            .docksSyncPill(onHeightChange: onHeightChange)
            .modifier(FeedbackToastBarReport())
            // Un cadre aligné en bas, plutôt qu'un `Spacer` : sous Xcode 26, une pile à hauteur fixe qui ignore la zone
            // sûre restait posée au-dessus d'elle, et la bulle « revenir en bas » chevauchait la barre (#24961).
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
            .ignoresSafeArea(.container, edges: .bottom)
        }
    }
}
