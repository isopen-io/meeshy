import Foundation

/// **Une relecture récente ne repart pas** (#23181) : l'onglet Meeshy du panneau sert ce qu'il a déjà lu, et ne
/// relit la passerelle (ou la base locale) que si la dernière lecture réussie a plus de quelques minutes. Sans
/// lecture, ou sur une horloge qui recule, la liste n'est jamais tenue pour fraîche. « Réessayer » relit toujours.
nonisolated enum SourcesFreshness {
    static let window: TimeInterval = 180

    static func isFresh(refreshedAt: Date?, now: Date, window: TimeInterval = window) -> Bool {
        guard let refreshedAt else { return false }
        let age = now.timeIntervalSince(refreshedAt)
        return age >= 0 && age < window
    }
}
