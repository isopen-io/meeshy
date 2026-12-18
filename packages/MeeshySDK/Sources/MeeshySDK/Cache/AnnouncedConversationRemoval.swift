import Foundation

/// **Une conversation annoncée retirée ne perd pas sa copie locale si elle est
/// chiffrée de bout en bout** (#24493, suite de #24409).
///
/// `conversation:deleted`, `conversation:obsoleted` et les identifiants retirés
/// d'une synchronisation viennent de la passerelle : aucun membre ne les signe.
/// La ligne quitte la liste ; le fil en cache, l'index des médias et les lignes
/// de la base restent, que la passerelle ne saurait pas resservir. Le retrait
/// que CET appareil vient de demander efface comme avant.
///
/// Modèle de menace : serveur compromis, qui annonce un retrait pour faire
/// détruire la seule copie lisible d'une conversation. Hors du modèle : un
/// appareil qui n'a jamais appris la conversation chiffrée (ni mémoire du
/// compte, ni ligne de liste `e2ee`, ni ligne scellée) croit la passerelle.
public struct AnnouncedConversationRemoval: Sendable {
    /// Ce que la base fait de la copie locale ; `nil` quand elle ne répond pas.
    public typealias Relinquisher = @Sendable @concurrent (String) async -> RevokedAccessLocalCopy?

    /// Le temps laissé à la passerelle pour confirmer un retrait demandé ici.
    public static let localGestureWindow: TimeInterval = 600

    var remembered: ServedSignalAdmission.ConversationSeals?
    var relinquish: Relinquisher?
    var localGestures: [String: Date] = [:]

    public init(remembered: ServedSignalAdmission.ConversationSeals? = nil, relinquish: Relinquisher? = nil) {
        self.remembered = remembered
        self.relinquish = relinquish
    }

    mutating func noteLocalGesture(on conversationId: String, at date: Date) {
        localGestures[conversationId] = date
    }

    mutating func withdrawLocalGesture(on conversationId: String) {
        localGestures.removeValue(forKey: conversationId)
    }

    /// Le retrait annoncé répond-il à un geste récent de cet appareil ? La
    /// réponse consomme le geste : il ne couvre qu'une annonce.
    mutating func answersLocalGesture(on conversationId: String, at date: Date) -> Bool {
        guard let requestedAt = localGestures.removeValue(forKey: conversationId) else { return false }
        let elapsed = date.timeIntervalSince(requestedAt)
        return elapsed >= 0 && elapsed <= Self.localGestureWindow
    }

    /// La conversation est-elle apprise chiffrée de bout en bout sans lire la
    /// base : la mémoire du compte, ou la ligne de liste en cache.
    func knowsSealed(_ conversationId: String, listed: [MeeshyConversation]) -> Bool {
        remembered?(conversationId) == true || !ServedSignalConversationGate.admits(conversationId, listed: listed)
    }
}

extension CacheCoordinator {
    /// Installé par l'app, qui possède la mémoire du compte et la base des messages.
    public func guardAnnouncedRemovals(
        remembered: ServedSignalAdmission.ConversationSeals?, relinquish: AnnouncedConversationRemoval.Relinquisher?
    ) {
        announcedRemoval.remembered = remembered
        announcedRemoval.relinquish = relinquish
    }

    /// Cet appareil vient de demander le retrait de cette conversation.
    public func noteLocalRemoval(of conversationId: String, at date: Date = Date()) {
        announcedRemoval.noteLocalGesture(on: conversationId, at: date)
    }

    /// La passerelle a refusé le retrait demandé ici.
    public func withdrawLocalRemoval(of conversationId: String) {
        announcedRemoval.withdrawLocalGesture(on: conversationId)
    }

    /// La copie locale d'une conversation annoncée retirée s'oublie-t-elle ?
    /// `listed` : la liste d'AVANT le retrait de sa ligne. Une base qui ne
    /// répond pas ne fait rien oublier.
    func forgetsAnnouncedRemoval(of conversationId: String, listed: [MeeshyConversation], at date: Date = Date()) async -> Bool {
        if announcedRemoval.answersLocalGesture(on: conversationId, at: date) { return true }
        if announcedRemoval.knowsSealed(conversationId, listed: listed) { return false }
        guard let relinquish = announcedRemoval.relinquish else { return true }
        return await relinquish(conversationId) == .forgotten
    }

    /// Le fil en cache et l'index des médias d'une conversation annoncée
    /// retirée partent, sauf ceux d'une conversation chiffrée de bout en bout.
    /// Rend `true` quand ils sont partis.
    @discardableResult
    func forgetAnnouncedRemoval(of conversationId: String, listed: [MeeshyConversation], at date: Date = Date()) async -> Bool {
        guard await forgetsAnnouncedRemoval(of: conversationId, listed: listed, at: date) else { return false }
        await messages.invalidate(for: conversationId)
        await invalidateConversationMedia(conversationId: conversationId)
        return true
    }
}
