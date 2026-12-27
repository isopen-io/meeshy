import Foundation

/// Le compteur de la cloche se prend de la liste et du socket ; sa requête à part n'est qu'un repli (#26645).
extension NotificationToastManager {

    /// Après une écriture, ou en quittant la cloche : la passerelle pousse le compteur dès qu'une ligne a changé. La
    /// requête ne part que si le socket ne tient pas le compteur (`NotificationCounterFreshness`).
    public func ensureUnreadCount() async {
        guard !NotificationCoordinator.shared.holdsLiveCount else { return }
        await refreshUnreadCount()
    }

    /// Au lancement et à l'ouverture d'une session, le compteur arrive par le socket ou par la liste du rattrapage. La
    /// requête ne part que si aucun des deux ne l'a dit dans ce délai (passerelle plus ancienne, socket lent).
    public func awaitUnreadCount(patience: Duration = .seconds(2)) async {
        guard !NotificationCoordinator.shared.holdsLiveCount else { return }
        let start = Date()
        guard await cancellableSleep(for: patience),
              !NotificationCoordinator.shared.wasCountServed(since: start) else { return }
        await refreshUnreadCount()
    }

    /// Le compteur porté par une liste de notifications. `reading` se prend AVANT la requête.
    public func adoptUnreadCount(_ served: Int, read reading: NotificationCounterReading) {
        lastUnreadRefreshAt = Date()
        NotificationCoordinator.shared.applyServedUnreadCount(served, read: reading)
    }
}
