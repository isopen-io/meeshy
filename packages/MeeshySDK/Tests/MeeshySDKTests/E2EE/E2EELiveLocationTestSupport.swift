import Foundation
@testable import MeeshyE2EE
import MeeshySDK

/// Les briques des témoins de la position en direct chiffrée (#24660, lot 3b-2) : un partage dont la fenêtre entoure
/// l'horloge RÉELLE (le registre juge l'heure locale), et ses signaux bien formés.
enum LiveLocationTestShare {
    static let conversation = "conv1"
    static let shareId = "q1w2e3r4t5y6u7i8o9p0AQ"
    static let otherShareId = "a1b2c3d4e5f6g7h8i9j0kQ"

    static var nowMs: Int64 { Int64((Date().timeIntervalSince1970 * 1000).rounded()) }

    static func window(around now: Int64 = nowMs) -> E2EELiveLocationWindow {
        E2EELiveLocationWindow(startedAt: now - 60_000, expiresAt: now + 3_600_000)
    }

    static func distributionId() -> String { UUID().uuidString.lowercased() }

    static func header(_ userId: String, _ deviceId: UInt32, in conversationId: String = conversation, at sentAt: Int64 = nowMs) -> E2EELiveLocationHeader {
        E2EELiveLocationHeader(conversationId: conversationId, sentAt: sentAt, authorUserId: userId, authorDeviceId: deviceId)
    }

    static func epochKey(
        distributionId: String, epoch: UInt32 = 0, shareId: String = shareId, window: E2EELiveLocationWindow, in conversationId: String = conversation
    ) -> E2EELiveLocationEpochKey {
        E2EELiveLocationEpochKey(conversationId: conversationId, shareId: shareId, distributionId: distributionId, epoch: epoch, window: window)
    }

    static func key(
        _ userId: String, _ deviceId: UInt32, distribution: Data, epochKey: E2EELiveLocationEpochKey
    ) -> E2EELiveLocationKey {
        E2EELiveLocationKey(
            header: header(userId, deviceId, in: epochKey.conversationId), shareId: epochKey.shareId,
            distributionId: epochKey.distributionId, epoch: epochKey.epoch,
            distribution: distribution.base64EncodedString(), window: epochKey.window
        )
    }

    static func point(
        _ userId: String, _ deviceId: UInt32, seq: Int64, shareId: String = shareId, window: E2EELiveLocationWindow,
        in conversationId: String = conversation, latitude: Double = 48.8566, longitude: Double = 2.3522
    ) -> E2EELiveLocationPoint {
        E2EELiveLocationPoint(
            header: header(userId, deviceId, in: conversationId), shareId: shareId, seq: seq, window: window,
            latitude: latitude, longitude: longitude, accuracy: 12
        )
    }

    static func author(_ userId: String, _ deviceId: UInt32, in conversationId: String = conversation) -> LiveLocationAuthor {
        LiveLocationAuthor(conversationId: conversationId, userId: userId, deviceId: deviceId)
    }

    static func served(_ sealed: Data, from userId: String, _ deviceId: UInt32, in conversationId: String = conversation) -> E2EELiveLocationPointServed {
        E2EELiveLocationPointServed(
            conversationId: conversationId, senderUserId: userId, senderDeviceId: deviceId,
            body: sealed.base64EncodedString(), relayedAt: "2026-12-19T12:00:00.000Z"
        )
    }
}
