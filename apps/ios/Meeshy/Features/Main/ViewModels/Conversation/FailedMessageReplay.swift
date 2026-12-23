import Foundation
import MeeshyE2EE
import MeeshySDK

/// Ce que le renvoi d'un message en échec rejoue : son contenu, sa langue
/// d'ORIGINE (le Prisme ne se réécrit pas à chaque retry), sa relation —
/// réponse ou transfert — et son lieu. Un message scellé se rejoue depuis le
/// clair du COFFRE (`sealed`), jamais depuis la ligne affichée : un sticker
/// scellé (#23431) y garde sa référence et l'empreinte de son manifeste, et
/// repart scellé, jamais en texte annoté.
enum FailedMessageReplay {

    static func outgoing(of failed: Message, conversationId: String, sealed: E2EEContent? = nil) -> OutgoingMessage {
        OutgoingMessage(
            conversationId: ConversationID(conversationId),
            content: sealed.map { $0.text ?? "" } ?? failed.content,
            relation: .legacy(
                replyToId: failed.replyToId,
                storyReplyToId: nil,
                storyReference: nil,
                forwardedFromId: failed.forwardedFromId,
                forwardedFromConversationId: failed.forwardedFromConversationId,
                attachmentReplyTo: nil
            ),
            attachments: .none,
            originalLanguage: failed.originalLanguage,
            reusedClientMessageId: MessageID(failed.id),
            location: sealed?.location?.place ?? failed.location,
            sticker: sealed?.sticker.map(MessageSticker.byReference),
            stickerRevision: sealed?.stickerRevision
        )
    }
}
