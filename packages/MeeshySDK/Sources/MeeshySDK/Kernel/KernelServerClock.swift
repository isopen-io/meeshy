import Foundation

/// **L'heure du Kernel est celle du SERVEUR** (#24587). Une échéance servie se traduit en heure de l'APPAREIL à l'arrivée,
/// d'après l'en-tête `Date` de la même réponse : le compte à rebours et les comparaisons restent justes sur un appareil mal réglé.
enum KernelServerClock {
    /// En deçà, l'écart n'est que le trajet et l'arrondi à la seconde.
    static let tolerance: TimeInterval = 5

    /// L'avance de l'appareil sur le serveur, en secondes ; nulle sans en-tête lisible.
    static func lead(over header: String?, now: Date = Date()) -> TimeInterval {
        guard let header, let served = date(header) else { return 0 }
        let lead = now.timeIntervalSince(served)
        return abs(lead) > tolerance ? lead : 0
    }

    private static func date(_ header: String) -> Date? {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = TimeZone(identifier: "GMT")
        format.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        return format.date(from: header)
    }
}
