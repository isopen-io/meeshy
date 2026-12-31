import MeeshySDK

/// Le journal d'appels se lit sans le code du Kernel (#26800).
nonisolated extension APICallRecord {
    /// L'appel d'un chat rangé dans le Kernel : quand, dans quel sens, combien de temps. Ni avec qui, ni dans quel chat.
    /// Sans pair, la rangée perd aussi « Rappeler » : le bouton composerait la personne que son nom tait.
    func unnamed(as neutralName: String) -> APICallRecord {
        APICallRecord(
            callId: callId,
            conversationId: conversationId,
            conversationType: conversationType,
            conversationTitle: neutralName,
            mode: mode,
            status: status,
            endReason: endReason,
            direction: direction,
            isVideo: isVideo,
            startedAt: startedAt,
            answeredAt: answeredAt,
            endedAt: endedAt,
            durationSec: durationSec,
            bytesSent: bytesSent,
            bytesReceived: bytesReceived
        )
    }
}
