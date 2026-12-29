import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Les réponses suggérées, posées au-dessus du composer (#22908).**
///
/// La couche tient le fil relu (`ConversationSuggestionFeed`) le temps que la conversation est à l'écran : elle
/// l'attache en arrivant, le jette en partant, et lui dit quand le bas du fil redevient visible. Elle ne lit ni
/// le texte du composer ni le modèle de vue dans son `body` : la frappe ne la ré-évalue pas. Seule la rangée
/// observe la liste, et une liste vide ne rend rien, ni hauteur ni marge.
///
/// Toucher une puce INSÈRE la réponse dans le composer (`onInsert`) ; rien ne part sans le geste d'envoi.
///
/// `isEnabled` dit si l'écran peut suggérer (ni aperçu, ni invité) ; le réglage de la personne, lui, est suivi par
/// le fil, pour que le couper ou le rallumer vaille conversation ouverte (#22911).
struct ConversationSuggestedRepliesLayer: ViewModifier {
    let viewModel: ConversationViewModel
    let composerText: ConversationComposerTextModel
    let accentColor: String
    let isEnabled: Bool
    let anchorDisplayed: Bool
    let onInsert: (String) -> Void

    @StateObject private var feed = ConversationSuggestionFeed()

    func body(content: Content) -> some View {
        VStack(spacing: 0) {
            SuggestedRepliesRow(coordinator: feed.coordinator, accentColor: accentColor, onInsert: onInsert)
            content
        }
        .onAppear { attach() }
        .onDisappear { feed.detach() }
        .adaptiveOnChange(of: anchorDisplayed) { _, displayed in feed.setAnchorDisplayed(displayed) }
    }

    private func attach() {
        guard isEnabled else { return }
        feed.attach(to: viewModel, composer: composerText, anchorDisplayed: anchorDisplayed)
    }
}

/// La rangée observe la liste du coordinateur, et elle seule.
struct SuggestedRepliesRow: View {
    @ObservedObject var coordinator: SuggestedRepliesCoordinator
    let accentColor: String
    let onInsert: (String) -> Void

    var body: some View {
        SuggestedRepliesChips(replies: coordinator.replies, accentColor: accentColor, onInsert: onInsert)
            .meeshyAnimation(MeeshyAnimation.springFast, reduced: MeeshyMotion.reducedFade, value: coordinator.replies)
    }
}

/// Les puces des réponses, aux couleurs de la conversation. Sans réponse, rien.
struct SuggestedRepliesChips: View {
    let replies: [SuggestedReply]
    let accentColor: String
    let onInsert: (String) -> Void

    var body: some View {
        if !replies.isEmpty {
            MeeshyChipRow(
                replies.map { reply in
                    MeeshyChip(
                        id: reply.text,
                        title: reply.text,
                        kind: .action,
                        tint: Color(hex: accentColor),
                        hint: SuggestedRepliesCopy.hint,
                        accessibilityIdentifier: "conversation.suggestedReplies.\(reply.stance.rawValue)"
                    )
                },
                selection: [],
                label: SuggestedRepliesCopy.label,
                mode: .actions,
                surface: .theme,
                inset: MeeshySpacing.md,
                haptic: .light,
                onChange: { _, _ in },
                onAction: onInsert
            )
            .padding(.vertical, MeeshySpacing.xs)
            .transition(.move(edge: .bottom).combined(with: .opacity))
            .accessibilityIdentifier("conversation.suggestedReplies")
        }
    }
}

nonisolated enum SuggestedRepliesCopy {
    static var label: String {
        String(localized: "conversation.suggestedReplies.a11y.label", defaultValue: "Suggested replies", bundle: .main)
    }

    static var hint: String {
        String(
            localized: "conversation.suggestedReplies.a11y.hint",
            defaultValue: "Inserts the reply into your message without sending it",
            bundle: .main
        )
    }
}
