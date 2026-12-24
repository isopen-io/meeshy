import Foundation

/// **Quand un message au bout de sa durée de vie s'en va, et comment**
/// (#26334). Il part sans laisser de trace : ni « expiré », ni « supprimé ».
/// Une flamme ou une vue unique a sa propre fin, qui se voit : la durée de vie
/// ne la lui prend qu'une fois passée.
public enum MessageLifetimeDeparture {

    /// Une durée va jusqu'à cinq ans et l'heure de l'appareil peut changer :
    /// aucun réveil ne s'arme plus loin.
    public static let longestWait: TimeInterval = 3_600

    /// Ce message est-il parti : à son échéance, ou dès qu'il est annoncé
    /// expiré ou supprimé (`deletedAt`) ?
    public static func hasLeft(
        lifetime: ServedMessageLifetime?, leavesAt: Date?, deletedAt: Date?,
        hasItsOwnEnd: @autoclosure () -> Bool, at now: Date
    ) -> Bool {
        guard lifetime != nil else { return false }
        if let leavesAt, leavesAt <= now { return true }
        return deletedAt != nil && !hasItsOwnEnd()
    }

    /// L'annonce de sa fin (« expiré », « supprimé pour tous ») le fait-elle
    /// partir sans trace ?
    public static func leavesInSilence(_ lifetime: ServedMessageLifetime?, hasItsOwnEnd: @autoclosure () -> Bool) -> Bool {
        lifetime != nil && !hasItsOwnEnd()
    }

    /// Combien attendre avant de regarder de nouveau ; `nil` : rien n'approche.
    public static func wait(until deadline: Date?, from now: Date) -> TimeInterval? {
        deadline.map { min(max($0.timeIntervalSince(now), 0), longestWait) }
    }

    /// La citation d'un message échu est servie SCELLÉE, de la forme exacte
    /// d'une flamme morte (`deletedAt` et `expiresAt`) : seule la marque de
    /// flamme les distingue. Gardée, elle dirait « expiré » et emporterait la
    /// réponse avec elle (`QuoteCascade`).
    public static func sealsQuote(deletedAt: Date?, expiresAt: Date?, isFlame: @autoclosure () -> Bool) -> Bool {
        deletedAt != nil && expiresAt != nil && !isFlame()
    }
}
