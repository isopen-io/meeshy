import Foundation

/// LE DÉLAI entre deux tentatives de distribution d'une clé d'époque (#25003, constat R5 de l'audit de #24992). Sans lui,
/// pendant un préavis ou une rotation, CHAQUE point créait, scellait et postait une clé neuve, et une passerelle qui
/// accepte puis lève remplissait la boîte du destinataire, chaque clé y laissant une marque de signal gardée 37 jours.
///
/// Après le n-ième échec, aucune tentative ne part avant `firstDelayMs × 2^(n−1)`, plafonné à `maxDelayMs`. Un échec est
/// une remise ratée, ou le remplacement d'une clé distribuée il y a moins de `maxDelayMs` (#25097).
///
/// Le délai ne se relâche qu'avec le TEMPS, jamais sur une issue que la passerelle affirme (#25097) : un palier par
/// `maxDelayMs` écoulé sans échec. Une remise ou un relais réussis ne le remettent donc pas à zéro, et une passerelle
/// hostile ne fait jamais tirer plus de deux numéros par `maxDelayMs` en régime établi. Une horloge qui recule sous
/// l'instant de l'échec ne prolonge jamais l'attente et ne relâche rien.
struct E2EELiveLocationDistributionBackoff: Equatable, Sendable {
    static let firstDelayMs: Int64 = 2_000
    static let maxDelayMs: Int64 = 64_000
    private static let maxDoublings = 5

    private(set) var failures = 0
    private(set) var failedAt: Int64?

    /// L'attente qui suit le dernier échec, `0` sans échec.
    var delayMs: Int64 {
        guard failures > 0 else { return 0 }
        return min(Self.firstDelayMs << Int64(min(failures - 1, Self.maxDoublings)), Self.maxDelayMs)
    }

    func allowsAttempt(at now: Int64) -> Bool {
        guard let failedAt, now >= failedAt else { return true }
        return now - failedAt >= delayMs
    }

    mutating func failed(at now: Int64) {
        failures = min(relaxed(at: now) + 1, Self.maxDoublings + 1)
        failedAt = now
    }

    /// Les échecs qui comptent encore à `now` : un de moins par `maxDelayMs` écoulé depuis le dernier.
    func relaxed(at now: Int64) -> Int {
        guard let failedAt, now > failedAt else { return failures }
        return max(failures - Int(min((now - failedAt) / Self.maxDelayMs, Int64(Self.maxDoublings + 1))), 0)
    }
}
