import Foundation

extension NotificationToastManager {

    /// L'app passe en arrière-plan, ou en revient (#26647). Son socket vit encore quelques secondes : une conversation
    /// restée ouverte n'est plus sous les yeux de personne, et ce qui y arrive ne naît donc plus lu — ni bannière ni
    /// vibration non plus, le système s'en charge. Au retour, la conversation toujours à l'écran consomme ce qu'elle a
    /// reçu entre-temps.
    public func setAway(_ away: Bool) {
        guard isAway != away else { return }
        isAway = away
        guard !away else { return }
        let arrived = arrivedWhileAway
        arrivedWhileAway = []
        arrived
            .filter { isConversationOpen($0) && !peekingConversationIds.contains($0) }
            .forEach(onConversationMarkedRead)
    }
}
