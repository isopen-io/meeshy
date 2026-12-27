import Foundation
import MeeshySDK

/// **La durée courte de l'en-tête** — « 6 j », « 3 h », « 12 min » : une seule
/// unité, abrégée par le système dans la langue de l'appareil, jamais
/// « 6 days, 21 hrs ». Sous la minute, et pour une horloge en avance, elle dit
/// une minute : « 0 min » ne décrit rien.
nonisolated enum PostDetailHeaderAge {
    static func label(since date: Date, now: Date = Date(), locale: Locale = .current) -> String {
        MediaFormat.duration(max(60, now.timeIntervalSince(date)), style: .elapsedAbbreviated, locale: locale)
    }
}
