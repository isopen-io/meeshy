import Foundation
import MeeshySDK

nonisolated struct CallAnalyticsContext: Sendable {
    let callDuration: TimeInterval
    let filtersEnabledNow: Bool
    let transcriptionUsed: Bool
    let deviceModel: String
    let isVideo: Bool
    let endReason: String
}

nonisolated struct CallAnalyticsRecorder: Equatable, Sendable {
    /// Instants MONOTONES (`CallLiveClock.monotonicNow`, #20010) : les délais
    /// de mise en place ne bougent pas quand l'horloge murale est réglée.
    var callInitiatedUptime: TimeInterval?
    var negotiationStartUptime: TimeInterval?
    var connectedUptime: TimeInterval?
    var networkTransitions = 0
    var qualitySeconds: [VideoQualityLevel: Double] = [:]
    /// Instant MONOTONE du dernier relevé de qualité (#20069) : un réglage de
    /// l'horloge murale entre deux relevés n'ajoute aucune seconde à un niveau.
    var lastQualityUptime: TimeInterval?
    var currentLevel: VideoQualityLevel?
    var rttSum: Double = 0
    var sampleCount = 0
    var maxPacketLoss: Double = 0
    var packetLossSum: Double = 0
    var effectsUsed: Set<String> = []
    var videoFiltersUsed = false
    var totalReconnects = 0
    var mediaQuality: CallMediaQuality?
    var mediaJitterSum: Double = 0
    var mediaSampleCount = 0
    var limitationSamples: [String: Int] = [:]
    /// #20862 — le dernier codec NON NUL relevé pendant l'appel, comme le web
    /// (`withCodec`) et Android (`CallAnalytics.plusSample`) : un relevé sans
    /// codec n'efface pas celui d'avant.
    var codec: String?

    /// #20257 — les quatre causes du W3C, comme Android (`CallMediaTally.LIMITATION_REASONS`) :
    /// une cause inconnue ne se compte pas et ne peut donc pas devenir la cause dominante.
    static let limitationReasons: Set<String> = ["bandwidth", "cpu", "none", "other"]

    mutating func recordSample(
        level: VideoQualityLevel,
        roundTripTimeMs: Double,
        packetLossPercent: Double,
        at uptime: TimeInterval
    ) {
        if let previousUptime = lastQualityUptime, let previousLevel = currentLevel {
            qualitySeconds[previousLevel, default: 0] += CallStatValue.measured(uptime - previousUptime)
        }
        lastQualityUptime = uptime
        currentLevel = level
        let rtt = CallStatValue.measured(roundTripTimeMs)
        let loss = CallStatValue.measured(packetLossPercent)
        rttSum += rtt
        sampleCount += 1
        packetLossSum += loss
        maxPacketLoss = max(maxPacketLoss, loss)
    }

    /// #11294 — le dernier relevé des compteurs cumulés, et la gigue de
    /// chaque relevé pour le MOS de l'appel.
    mutating func recordMedia(_ quality: CallMediaQuality, jitterMs: Double) {
        mediaQuality = quality
        mediaJitterSum += CallStatValue.measured(jitterMs)
        mediaSampleCount += 1
        if let reason = quality.qualityLimitationReason, Self.limitationReasons.contains(reason) {
            limitationSamples[reason, default: 0] += 1
        }
    }

    mutating func recordCodec(_ codec: String?) {
        guard let codec else { return }
        self.codec = codec
    }

    mutating func recordFilterUsage(
        faceEffectName: String?,
        colorFilter: Bool,
        backgroundBlur: Bool,
        skinSmoothing: Bool
    ) {
        if let faceEffectName { effectsUsed.insert(faceEffectName) }
        if colorFilter {
            videoFiltersUsed = true
            effectsUsed.insert("colorFilter")
        }
        if backgroundBlur { effectsUsed.insert("backgroundBlur") }
        if skinSmoothing { effectsUsed.insert("skinSmoothing") }
    }

    /// L'ancrage de la PREMIÈRE connexion (#20069) : le chrono et le délai de
    /// mise en place partagent le même instant monotone, lu une seule fois.
    @MainActor
    mutating func anchorConnection(on clock: CallLiveClockProviding) {
        connectedUptime = clock.anchorDuration()
    }

    mutating func resetAccumulators() {
        let reconnects = totalReconnects
        self = CallAnalyticsRecorder()
        totalReconnects = reconnects
    }

    mutating func reset() {
        self = CallAnalyticsRecorder()
    }

    /// `uptime` est l'instant MONOTONE du rapport (#20069) : la fenêtre de
    /// niveau ouverte s'y replie sur la même horloge que les relevés.
    func payload(uptime: TimeInterval, context: CallAnalyticsContext) -> [String: Any] {
        let setupMetrics = CallReliabilityPolicy.callSetupMetrics(
            initiatedAt: callInitiatedUptime,
            negotiationStartAt: negotiationStartUptime,
            connectedAt: connectedUptime
        )
        let qualityDistribution = CallReliabilityPolicy.qualityDistribution(
            accumulatedSeconds: qualitySeconds,
            openWindowLevel: currentLevel,
            openWindowSince: lastQualityUptime,
            now: uptime
        )
        let averageRtt = sampleCount > 0 ? CallStatValue.measured(rttSum / Double(sampleCount)) : 0
        let averagePacketLoss = sampleCount > 0 ? CallStatValue.measured(packetLossSum / Double(sampleCount)) : 0
        let base: [String: Any] = [
            "setupTimeMs":         setupMetrics.setupTimeMs,
            "negotiationTimeMs":   setupMetrics.negotiationTimeMs,
            "durationSeconds":     CallStatValue.measured(context.callDuration),
            "reconnectionCount":   totalReconnects,
            "networkTransitions":  networkTransitions,
            "averageRtt":          averageRtt,
            "averagePacketLoss":   averagePacketLoss,
            "maxPacketLoss":       maxPacketLoss,
            "codec":               Self.clipped(codec ?? "unknown", utf16Limit: 50),
            "effectsUsed":         Array(effectsUsed),
            "filtersUsed":         videoFiltersUsed || context.filtersEnabledNow,
            "transcriptionUsed":   context.transcriptionUsed,
            "qualityDistribution": qualityDistribution,
            "platform":            "ios",
            "deviceModel":         context.deviceModel,
            "isVideo":             context.isVideo,
            "endReason":           context.endReason
        ]
        return base.merging(mediaFields(averageRtt: averageRtt, averagePacketLoss: averagePacketLoss)) { current, _ in current }
    }

    /// La passerelle compte la longueur en unités UTF-16 (`z.string().max`) :
    /// on coupe sur une frontière de caractère sans dépasser la limite.
    private static func clipped(_ text: String, utf16Limit: Int) -> String {
        var units = 0
        return String(text.prefix { character in
            units += character.utf16.count
            return units <= utf16Limit
        })
    }

    /// Les champs de qualité (#11277), optionnels : absents tant que rien n'a
    /// été mesuré — un client n'invente aucune valeur.
    private func mediaFields(averageRtt: Double, averagePacketLoss: Double) -> [String: Any] {
        guard let quality = mediaQuality, mediaSampleCount > 0 else { return [:] }
        let mos = CallMOS.estimate(roundTripTimeMs: averageRtt, jitterMs: mediaJitterSum / Double(mediaSampleCount),
                                   packetLossPercent: averagePacketLoss)
        let mesures: [String: Any] = [
            "freezeCount": quality.freezeCount,
            "totalFreezesDuration": quality.totalFreezesDuration,
            "concealedSamples": quality.concealedSamples,
            "nackCount": quality.nackCount,
            "pliCount": quality.pliCount,
            "mos": (mos * 100).rounded() / 100,
        ]
        let dominante = limitationSamples.max { ($0.value, $1.key) < ($1.value, $0.key) }?.key
        let facultatives: [String: Any?] = ["jitterBufferDelay": quality.jitterBufferDelayMs,
                                            "qualityLimitationReason": dominante]
        return mesures.merging(facultatives.compactMapValues { $0 }) { current, _ in current }
    }
}
