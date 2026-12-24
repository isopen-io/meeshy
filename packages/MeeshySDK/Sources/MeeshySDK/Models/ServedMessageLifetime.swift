import Foundation

/// **Ce qu'un message porte de la durée de vie de sa conversation** (#26334) —
/// miroir de `ServedMessageLifetime` (`packages/shared/utils/message-lifetime.ts`).
///
/// UNE valeur, parce qu'une échéance n'existe pas sans durée. Distincte de la
/// flamme (`expiresAt`, `ephemeralDuration`), qui appartient au message, se
/// compte par lecteur et se voit.
public struct ServedMessageLifetime: Codable, Sendable, Equatable {
    /// La durée gravée à l'envoi, en secondes.
    public let seconds: Int
    /// L'échéance commune ; `nil` : en privé, une réception est attendue.
    public let endsAt: Date?

    public init?(seconds: Int?, endsAt: Date?) {
        guard let seconds, seconds > 0 else { return nil }
        self.init(span: seconds, endsAt: endsAt)
    }

    private init(span: Int, endsAt: Date?) {
        seconds = span
        self.endsAt = endsAt
    }

    public func hasEnded(at now: Date) -> Bool {
        endsAt.map { $0 <= now } ?? false
    }

    /// Tant que l'échéance commune n'est pas servie, l'appareil la compte depuis
    /// la réception : la mienne pour un message reçu, celle de l'autre pour le mien.
    public func counted(from reception: Date?) -> ServedMessageLifetime {
        guard endsAt == nil, let reception else { return self }
        return ServedMessageLifetime(span: seconds, endsAt: reception.addingTimeInterval(TimeInterval(seconds)))
    }

    /// Ce que la ligne garde quand une charge arrive. Une charge qui TAIT la
    /// durée n'y touche pas ; une échéance encore attendue n'efface pas celle de
    /// la même durée ; une ligne que le serveur RÉÉCRIT fait foi.
    static func adopted(
        _ served: ServedMessageLifetime?, over held: ServedMessageLifetime?, rewritten: Bool
    ) -> ServedMessageLifetime? {
        if rewritten { return served }
        guard let served else { return held }
        guard served.endsAt == nil, let held, held.seconds == served.seconds else { return served }
        return held
    }
}
