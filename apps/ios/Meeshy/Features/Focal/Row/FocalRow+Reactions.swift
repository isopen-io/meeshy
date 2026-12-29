import SwiftUI
import MeeshySDK
import MeeshyUI

extension FocalRow {
    /// L'action de traduction et les réactions sur LA MÊME LIGNE, l'action en premier.
    /// Le (+) et les pastilles se montent selon la règle de la bulle —
    /// calculé HORS de `flagAndReactionsRow`.
    var mountsReactions: Bool {
        BubbleReactionsOverlay.isMounted(
            hasReactions: !content.reactions.isEmpty,
            isMe: content.isMe,
            isLastReceivedMessage: input.isLastReceivedMessage
        )
    }

    /// Le geste de traduction en actions nommées (#26430) : celui que la rangée montre, pour ce message seul quand il est
    /// élu, pour toute la suite sous son porteur.
    var translationAccessibilityActions: TranslationAccessibilityActions {
        guard let translation = content.translation, translation.action != .none, !content.requiresVeil else { return .none }
        let messageId = content.messageId
        if input.isFocused {
            return TranslationAccessibilityActions(
                action: translation.action, listens: translation.listens, onToggle: { actions.onSetActiveDisplayLanguage?(messageId, $0) },
                onExplore: actions.onShowTranslationDetail.map { open in { open(messageId) } }
            )
        }
        guard input.carriesGroupLanguageFlags else { return .none }
        return TranslationAccessibilityActions(
            action: translation.markAction, listens: translation.listens, onToggle: { actions.onSetActiveDisplayLanguageForGroup?(messageId, $0) },
            onExplore: actions.onShowTranslationDetail.map { open in { open(translation.aboutId ?? messageId) } }
        )
    }

    @ViewBuilder
    /// La ligne BASSE — action de traduction et réactions.
    ///
    /// **Elle ne se monte QUE si elle a quelque chose à montrer**, et c'est
    /// `mountsBottomLine` qui en décide.
    ///
    /// La date et les coches vivent dans une COLONNE à part : la ligne n'a donc
    /// aucune raison de se monter sans action ni réaction.
    var flagAndReactionsRow: some View {
        // `mountsReactions` lu DIRECTEMENT plutôt que lié à un `let` : la
        // liaison imposait un `return` explicite, qui DÉSARME le `ViewBuilder`
        // de la propriété. Inoffensif tant que le corps tient en une
        // expression — et un piège dès qu'on y ajoutera une seconde vue, qui
        // ne se monterait alors pas.
        let line = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: MeeshySpacing.xsPlus))
            : AnyLayout(HStackLayout(alignment: .center, spacing: MeeshySpacing.xsPlus))
        line {
            // Un contenu voilé ne dit pas sa langue : pas d'action. UNE SEULE action par groupe, sur son DERNIER message
            // traduisible (#24663) ; elle vaut pour tout le groupe. La magnification (`focusStrip`) vise UN message.
            if let translation = content.translation, translation.action != .none, !content.requiresVeil, input.carriesGroupLanguageFlags {
                TranslationActionMark(
                    action: translation.markAction, listens: translation.listens, face: translation.markFace, tint: Color(hex: input.accentHex),
                    onToggle: { actions.onSetActiveDisplayLanguageForGroup?(content.messageId, $0) },
                    onExplore: actions.onShowTranslationDetail.map { open in { open(translation.aboutId ?? content.messageId) } }
                )
                .accessibilityHidden(true)
                .transition(GroupFlagArrival.transition)
            }
            if mountsReactions {
                BubbleReactionsOverlay(
                    messageId: content.messageId,
                    summaries: content.reactions,
                    isMe: content.isMe,
                    isDark: input.isDark,
                    isLastReceivedMessage: input.isLastReceivedMessage,
                    accentHex: input.accentHex,
                    onAddReaction: actions.onAddReaction,
                    onToggleReaction: actions.onToggleReaction,
                    onOpenReactPicker: actions.onOpenReactPicker,
                    onShowReactions: actions.onShowReactions
                )
                .equatable()
                .animation(nil, value: input.carriesGroupLanguageFlags)
            }

            // Ni `Spacer` ni méta : la ligne se rétracte sur ce
            // qu'elle porte. La date et les coches vivent dans `FocalMetaColumn`.
        }
        .padding(.leading, indent)
    }
}
