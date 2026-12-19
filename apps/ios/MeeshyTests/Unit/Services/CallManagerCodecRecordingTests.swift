import XCTest
@testable import Meeshy

/// #20882 — le codec du bilan d'appel iOS vient du relevé de statistiques que
/// `WebRTCService` remet à `CallManager`. Ce témoin passe par le délégué réel
/// (`webRTCService(_:didCollectStats:level:packetLossPercent:)`) et lit le
/// bilan que la passerelle reçoit : retirer `analytics.recordCodec(stats.codec)`
/// du délégué le fait tomber, ce qu'aucune lecture du texte source ne garantit.
@MainActor
final class CallManagerCodecRecordingTests: XCTestCase {

    private static let context = CallAnalyticsContext(
        callDuration: 42,
        filtersEnabledNow: false,
        transcriptionUsed: false,
        deviceModel: "iPhone",
        isVideo: false,
        endReason: "local"
    )

    private func drainMainQueue() async {
        await withCheckedContinuation { continuation in
            DispatchQueue.main.async { continuation.resume() }
        }
    }

    /// Le délégué est `nonisolated` et rejoue le relevé dans une tâche du fil
    /// principal : on attend que cette tâche ait tourné, ce que marque
    /// `lastKnownStats`, posé par elle avant toute garde d'état.
    private func collect(_ stats: CallStats, on manager: CallManager) async {
        let service = manager.webRTCService
        manager.lastKnownStats = nil
        manager.webRTCService(service, didCollectStats: stats, level: .excellent, packetLossPercent: 0)
        for _ in 0..<20 where manager.lastKnownStats != stats {
            await drainMainQueue()
        }
        XCTAssertEqual(manager.lastKnownStats, stats, "la tâche du délégué doit avoir traité le relevé")
    }

    private func reportedCodec(of manager: CallManager) -> String? {
        manager.analytics.payload(uptime: manager.liveClock.monotonicNow, context: Self.context)["codec"] as? String
    }

    private func withCall(
        in state: CallState,
        _ body: (CallManager) async -> Void
    ) async {
        let manager = CallManager.shared
        let saved = (
            callState: manager.callState,
            callId: manager.currentCallId,
            analytics: manager.analytics,
            lastKnownStats: manager.lastKnownStats,
            liveLevel: manager.liveVideoQualityLevel,
            degraded: manager.isLinkQualityDegraded,
            tracker: manager.degradedLinkTracker
        )
        manager.currentCallId = "codec-recording-call"
        manager.analytics = CallAnalyticsRecorder()
        manager.callState = state
        await body(manager)
        manager.callState = saved.callState
        manager.currentCallId = saved.callId
        manager.analytics = saved.analytics
        manager.lastKnownStats = saved.lastKnownStats
        manager.liveVideoQualityLevel = saved.liveLevel
        manager.isLinkQualityDegraded = saved.degraded
        manager.degradedLinkTracker = saved.tracker
        // Le retour à `.idle` met en file la reprise des vocaux
        // (`resumeAfterSystemCall`) : elle doit tourner avant le test suivant.
        await drainMainQueue()
        await drainMainQueue()
    }

    func test_didCollectStats_whenConnected_reportsTheLastNonNilCodecInTheCallSummary() async {
        await withCall(in: .connected) { manager in
            await collect(CallStats(codec: "opus"), on: manager)
            await collect(CallStats(codec: nil), on: manager)

            XCTAssertEqual(
                reportedCodec(of: manager), "opus",
                "le relevé du délégué doit nourrir le codec du bilan, et un relevé sans codec ne l'efface pas"
            )
        }
    }

    func test_didCollectStats_whileReconnecting_leavesTheCodecUnreported() async {
        await withCall(in: .reconnecting(attempt: 1)) { manager in
            await collect(CallStats(codec: "opus"), on: manager)

            XCTAssertEqual(
                reportedCodec(of: manager), "unknown",
                "hors `.connected`, le relevé ne nourrit pas le bilan"
            )
        }
    }
}
