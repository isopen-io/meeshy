import Foundation

/// **Ce que l'app montre d'un appel réduit, selon l'écran où l'on est** (#18457,
/// #24156, directives porteur).
///
/// Dans la conversation de l'appel, l'en-tête porte le compteur « revenir à
/// l'appel » : un AUDIO n'y ajoute rien. Une VIDÉO y garde sa vignette flottante,
/// en plus du compteur : on écrit en voyant l'appel (#24191, qui remplace pour la
/// vidéo la directive « seulement le compteur en header »). Ailleurs, UNE forme :
/// bandeau en mode pastille, vignette en mode bulle. Le PiP système et le plein
/// écran gardent la main.
nonisolated enum CallReducedPresence: Equatable, Sendable {
    /// Le bandeau du haut (`FloatingCallPillView`).
    case pill
    /// La bulle flottante, là où l'utilisateur l'a posée (`CallBubbleView`).
    case bubble
    /// Rien d'autre que le compteur d'en-tête de la conversation.
    case headerOnly
    /// Aucun appel réduit : plein écran, PiP système ou aucun appel.
    case none

    static func resolve(
        displayMode: CallDisplayMode,
        isActive: Bool,
        isSystemPiPActive: Bool,
        isInCallConversation: Bool,
        isVideo: Bool
    ) -> Self {
        guard isActive, !isSystemPiPActive else { return .none }
        // Filtrage par motif, jamais `==` : la conformance `Equatable` synthétisée de
        // `CallDisplayMode` est isolée au MainActor, cette loi ne l'est pas.
        switch displayMode {
        case .fullScreen, .banner:
            return .none
        case .pip, .bubble:
            if isInCallConversation && !isVideo { return .headerOnly }
            if case .bubble = displayMode { return .bubble }
            return .pill
        }
    }

    /// L'écran visible est-il la conversation de l'appel ? Un appel dont la
    /// conversation est inconnue n'est celle d'aucun écran.
    static func isInCallConversation(visibleConversationId: String?, callConversationId: String?) -> Bool {
        guard let visibleConversationId, let callConversationId else { return false }
        return visibleConversationId == callConversationId
    }
}
