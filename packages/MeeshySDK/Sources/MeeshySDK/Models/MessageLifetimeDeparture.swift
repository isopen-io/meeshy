import Foundation

/// **Quand un message au bout de sa durée de vie s'en va, et comment**
/// (#26334). Il part à son échéance sans laisser de trace : ni « expiré », ni
/// « supprimé ». Une flamme a sa propre fin, qui se voit et emporte ses
/// réponses ; supprimé par son auteur avant l'heure, il dit « supprimé »
/// jusqu'à elle.
public enum MessageLifetimeDeparture {

    /// Une durée va jusqu'à cinq ans et l'heure de l'appareil peut changer :
    /// aucun réveil ne s'arme plus loin.
    public static let longestWait: TimeInterval = 3_600

    /// `message:expired` ne dit pas de quoi. Une flamme, et ce que la flamme
    /// citée emporte, ont leur propre fin. Tout le reste est au bout de sa
    /// durée de vie, même quand rien ici ne la dit : une ligne système la tait,
    /// une bulle pré-enregistrée par l'extension l'ignore. Une vue unique ne la
    /// tient que de sa durée connue.
    public static func endsSilentlyWhenAnnounced(
        _ lifetime: ServedMessageLifetime?, isFlame: Bool, holdsViewOnce: Bool, at now: Date,
        diesWithItsQuote: @autoclosure () throws -> Bool
    ) rethrows -> Bool {
        if lifetime?.hasEnded(at: now) == true { return true }
        guard !isFlame, lifetime != nil || !holdsViewOnce else { return false }
        return try !diesWithItsQuote()
    }

    /// Combien attendre avant de regarder de nouveau ; `nil` : rien n'approche.
    public static func wait(until deadline: Date?, from now: Date) -> TimeInterval? {
        deadline.map { min(max($0.timeIntervalSince(now), 0), longestWait) }
    }
}
