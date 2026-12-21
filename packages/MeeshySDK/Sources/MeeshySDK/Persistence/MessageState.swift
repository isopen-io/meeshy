import Foundation

/// Delivery state of a message — monotone progression for delivery, retry loop for failures
///
/// **Cet enum est PERSISTÉ** : il est la colonne `messages.state`, non
/// optionnelle. Retirer ou renommer un cas ne se fait donc pas au `sed` — les
/// appareils qui l'ont gravé le relisent par le repli de
/// `MessageState+Database.swift`, qui dit ce que ce repli garde et ce qu'un
/// retrait doit reprendre (#25049).
public enum MessageState: String, Codable, Sendable, Comparable, CaseIterable {
    case draft
    case queued
    case sending
    case sent
    case delivered
    case read
    case failed

    private var ordinal: Int {
        switch self {
        case .draft: 0
        case .queued: 1
        case .sending: 2
        case .sent: 3
        case .delivered: 4
        case .read: 5
        case .failed: -1
        }
    }

    public static func < (lhs: Self, rhs: Self) -> Bool {
        lhs.ordinal < rhs.ordinal
    }
}

/// Events that trigger state transitions
public enum MessageEvent: Sendable {
    case enqueue
    case startSending
    case serverAck(serverId: String, at: Date)
    case delivered(count: Int, at: Date)
    case readBy(userId: String, at: Date)
    case sendFailed(any Error & Sendable)
    /// Une reprise par la file durable a échoué : la file tient le budget, la bulle y retourne.
    case replayFailed(any Error & Sendable)
    case retry
    case retryExhausted
}
