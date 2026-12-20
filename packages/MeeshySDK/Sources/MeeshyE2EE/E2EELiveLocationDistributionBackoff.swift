import Foundation

/// LE DÉLAI entre deux tentatives de distribution d'une clé d'époque (#25003, constat R5 de l'audit de #24992). Sans lui,
/// pendant un préavis ou une rotation, CHAQUE point créait, scellait et postait une clé neuve, et une passerelle qui
/// accepte puis lève remplissait la boîte du destinataire, chaque clé y laissant une marque de signal gardée 37 jours.
///
/// Après le n-ième échec consécutif, aucune tentative ne part avant `firstDelayMs × 2^(n−1)`, plafonné à `maxDelayMs`.
/// Un succès remet le compte à zéro. Une horloge qui recule sous l'instant de l'échec ne prolonge jamais l'attente.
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
        failures = min(failures + 1, Self.maxDoublings + 1)
        failedAt = now
    }

    mutating func succeeded() {
        failures = 0
        failedAt = nil
    }
}
