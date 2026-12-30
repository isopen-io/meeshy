import MeeshySDK

/// **Ce que l'audio en cours dit de sa conversation, hors d'elle** (#26800).
extension ActiveAudioContext {
    /// L'écran verrouillé, le centre de contrôle, CarPlay et l'activité en direct se lisent sans code : tout chat à code
    /// s'y tait, comme sur sa bannière.
    func onLockScreen(_ locks: any ConversationLockProbing) -> ActiveAudioContext {
        locks.mayBeLocked(conversationId) ? unnamed : self
    }

    /// Le mini-lecteur, dans l'app : comme au journal d'appels, seul un chat rangé dans le Kernel s'y tait.
    func outsideKernel(_ kernel: any KernelConversationProbing) -> ActiveAudioContext {
        kernel.mayBeInKernel(conversationId) ? unnamed : self
    }

    /// Ni conversation, ni personne, ni photo, ni nom de fichier. Les identifiants restent : le toucher mène au fil,
    /// derrière son code.
    private var unnamed: ActiveAudioContext {
        ActiveAudioContext(
            attachmentId: attachmentId,
            messageId: messageId,
            conversationId: conversationId,
            conversationName: ProtectedConversationName.neutral,
            conversationArtworkURL: nil,
            senderName: title == nil ? MediaKindLabel.voiceMessageTitle() : MediaKindLabel.name(.audio),
            senderAvatarURL: nil,
            durationMs: durationMs,
            receivedAt: receivedAt,
            audioKind: audioKind
        )
    }
}
