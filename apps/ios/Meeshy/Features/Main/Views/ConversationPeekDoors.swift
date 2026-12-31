import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - 👀 qui s'ouvre : l'en-tête et la liste principale (#26295)

/// 👀 sur l'avatar de l'en-tête d'une conversation ouverte, directe ou groupe, replié comme déplié : il dit que
/// quelqu'un épie, et son toucher dit qui. Le reste de l'avatar garde sa fiche.
struct ConversationHeaderPeekEyes: View {
    let conversation: Conversation?

    var body: some View {
        if let conversation {
            ConversationPeekOverlay(conversationId: conversation.id, avatarSize: AvatarContext.conversationHeaderCollapsed.size,
                                    ring: conversation.type == .direct ? conversation.participantRing : nil,
                                    onOpen: { ConversationPeekersPresenter.present(conversation) })
        }
    }
}

/// La cible de 👀 reposée AU-DESSUS de la ligne : la couche de gestes de la ligne couvre ce qui dépasse de la bande de
/// l'avatar, et l'avatar se tait pour VoiceOver. À monter dans le contenu de `SwipeableRow`, pour que le balayage garde
/// la main.
struct ConversationRowPeekDoor: ViewModifier {
    let conversation: Conversation

    func body(content: Content) -> some View {
        content.overlayPreferenceValue(ConversationPeekDoorKey.self) { door in
            ConversationPeekDoorTarget(door: door) { ConversationPeekersPresenter.present(conversation) }
        }
    }
}

/// Sous le nom de l'en-tête déplié : « Awa épie la conversation », deux noms, sinon un nombre. Rien quand personne n'épie.
struct ConversationPeekHeaderLine: View {
    let conversation: Conversation
    let accentColor: String
    @State private var reading: ConversationPeekReading?

    private var text: String? {
        ConversationPeekWording.headerLine(names: (reading?.peekers ?? []).map {
            ConversationPeekIdentity.of($0, in: conversation).name
        })
    }

    var body: some View {
        Group {
            if let text {
                Text(text)
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
                    .foregroundStyle(Color(hex: accentColor))
                    .fixedSize(horizontal: false, vertical: true)
                    .transition(.opacity)
            }
        }
        .meeshyMotion(.rise, value: text)
        .task(id: conversation.id) {
            reading = nil
            for await next in PresenceManager.shared.peekers.readings(of: conversation.id).values {
                reading = next
            }
        }
    }
}
