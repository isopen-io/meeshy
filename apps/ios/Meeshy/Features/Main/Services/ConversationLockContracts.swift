import Foundation

// MARK: - Le contenu masqué (#11387)

extension Notification.Name {
    /// Le jeu des conversations verrouillées a changé : ce qui publie du
    /// contenu HORS de l'app (widget, cliché lu par l'extension de
    /// notification) se republie sans attendre la prochaine mise à jour de la
    /// liste.
    static let conversationContentLocksDidChange = Notification.Name("meeshy.conversationContentLocksDidChange")
    /// La session vient de se fermer ou d'être quittée : ce qu'un code avait ouvert se referme, les verrous restent.
    static let conversationLockSessionDidExit = Notification.Name("meeshy.conversationLockSessionDidExit")
}

// MARK: - La porte du routeur (#11386)

/// La SEULE question que le routeur pose au verrou avant de poser une
/// conversation à l'écran (`Router.admitConversation`).
///
/// `true` : la conversation n'est pas verrouillée, ou le PIN — ou la
/// biométrie — vient d'en autoriser UNE ouverture. Le laissez-passer se
/// consomme : la question suivante redemande le PIN.
@MainActor
protocol ConversationLockGating: AnyObject {
    func admitsOpening(_ conversationId: String) -> Bool
    /// Refusée, l'ouverture passe-t-elle par le code du Kernel plutôt que par celui de la conversation (#26777) ?
    func opensThroughKernel(_ conversationId: String) -> Bool
}

extension ConversationLockGating {
    func opensThroughKernel(_ conversationId: String) -> Bool { false }
}

// MARK: - La question des gestes de notification (#12655)

/// La SEULE question qu'un geste de notification (Répondre, Marquer comme lu,
/// Rejoindre, Ajouter le contact, Ouvrir dans Plans) pose au verrou :
/// `mayBeLocked`, fail-closed tant que la liste des verrous n'est pas lue.
/// `isLocked` n'y est pas : un geste ne peut pas lire une liste vide comme
/// « aucun verrou ».
@MainActor
protocol ConversationLockProbing: AnyObject {
    func mayBeLocked(_ conversationId: String) -> Bool
    /// Le même verrou, pour le compte qu'une notification vise. `nil` : elle ne le nomme pas, et tout compte de l'appareil compte.
    func mayBeLocked(_ conversationId: String, for recipient: String?) -> Bool
}

extension ConversationLockProbing {
    func mayBeLocked(_ conversationId: String, for recipient: String?) -> Bool { mayBeLocked(conversationId) }
}

// MARK: - Ce qu'une liste de contenus a le droit de montrer (#26286)

/// Les verrous tels qu'une surface qui puise dans PLUSIEURS conversations les lit : une valeur, passée hors du fil
/// principal. Tant que la liste des verrous n'est pas lue, rien ne se montre, et rien ne se conclut non plus.
nonisolated struct ConversationContentLocks: Equatable, Sendable {
    let isKnown: Bool
    let ids: Set<String>

    /// Un élément dont la conversation n'est pas dite (servi avant #26286) se cache dès qu'un verrou existe.
    func hides(_ conversationId: String?) -> Bool {
        guard isKnown else { return true }
        guard let conversationId else { return !ids.isEmpty }
        return ConversationLockManager.hidesContent(of: conversationId, lockedConversationIds: ids)
    }
}
