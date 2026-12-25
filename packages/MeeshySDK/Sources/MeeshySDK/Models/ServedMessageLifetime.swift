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
    /// L'échéance commune ; `nil` : en privé, une réception est attendue, ou
    /// l'autre n'a pas laissé voir la sienne à l'auteur.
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

    /// Tant que l'échéance commune n'est pas servie, l'appareil qui REÇOIT la
    /// compte depuis sa réception. Un auteur attend la date du serveur.
    public func counted(from reception: Date) -> ServedMessageLifetime {
        guard endsAt == nil else { return self }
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

    /// Une ligne SYSTÈME réécrite repart pour une durée : ce que le serveur en
    /// dit fait foi, son silence compris. La même version servie deux fois garde
    /// son décompte ; la base arrondit à la milliseconde.
    static func rewrites(isSystemLine: Bool, served: Date?, held: Date) -> Bool {
        guard isSystemLine, let served else { return false }
        return abs(served.timeIntervalSince(held)) > 0.000_5
    }
}
