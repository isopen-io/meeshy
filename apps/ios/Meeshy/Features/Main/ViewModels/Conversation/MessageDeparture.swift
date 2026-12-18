import Foundation
import MeeshySDK

/// **Ce qu'un message qui PART marque** — et seulement lui, donc après le
/// scellement (#11379) : le geste du jour (#5902), la flamme de l'en-tête, et
/// ce qu'il emporte dans les récents (#23181). Les trois chemins d'envoi —
/// en ligne, hors ligne, chiffré — passent par ici, et nulle part ailleurs.
struct MessageDeparture {
    var recentUsage: any RecentUsageLedgerProviding = RecentUsageLedger.shared
    var marksActivity: (_ conversationId: String) -> Void = { conversationId in
        StreakActivityMark.marquer()
        HeaderFlameReplay.messageSent(in: conversationId)
    }

    func mark(_ outgoing: OutgoingMessage, in conversationId: String) {
        marksActivity(conversationId)
        recentUsage.record(RecentUsageOutgoing.entries(for: outgoing))
    }
}
