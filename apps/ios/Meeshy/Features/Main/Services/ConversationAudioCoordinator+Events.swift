import Foundation

// MARK: - Ce que le coordinateur annonce

extension ConversationAudioCoordinator {
    /// Pourquoi la lecture s'est arrêtée (#8983) : la croix ferme le lecteur sur le champ, une file
    /// épuisée le laisse le temps d'un fondu. Les deux écrivent `activeContext = nil` ; seule cette
    /// raison les distingue, et elle est posée AVANT ce `nil`.
    public enum FinDeLecture: Equatable, Sendable {
        case fermee
        case epuisee
    }

    /// Event payload emitted on `attachmentFinishedPublisher` when an audio
    /// finishes natural playback or fails to load. Carries the
    /// `conversationId` so subscribers (typically `ConversationViewModel`s
    /// hooked on a process-wide singleton coordinator) can filter events
    /// that don't belong to their conversation — avoiding the cross-VM
    /// callback pollution that the previous mutable closure-based slot
    /// caused (most-recent setter wins, callback fires into the wrong VM).
    public struct AttachmentFinishedEvent: Sendable, Equatable {
        public let attachmentId: String
        public let conversationId: String

        public init(attachmentId: String, conversationId: String) {
            self.attachmentId = attachmentId
            self.conversationId = conversationId
        }
    }
}
