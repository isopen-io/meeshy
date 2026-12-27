import Foundation

/// **Un appui long n'est jamais AUSSI un toucher** (J1, #24546). Posé en geste simultané sur un bouton, l'appui long
/// laisse le bouton recevoir son relâcher : le loquet le mange, quelle que soit la durée du doigt posé. Seul un
/// NOUVEL appui le réarme — jamais le signal de début qui accompagne la fin de l'appui long — et il le réarme même
/// quand le relâcher n'est jamais arrivé, parce que l'appui long a ouvert une feuille.
public nonisolated struct MeeshyHoldLatch: Equatable, Sendable {
    /// Un début d'appui plus proche que cela de l'appui long en est l'écho, pas un nouvel appui.
    public static let echoInterval: TimeInterval = 0.25

    private var firedAt: Date?

    public init() {}

    public mutating func pressBegan(now: Date = Date()) {
        guard let firedAt, now.timeIntervalSince(firedAt) > Self.echoInterval else { return }
        self.firedAt = nil
    }

    public mutating func fire(now: Date = Date()) { firedAt = now }

    /// Le toucher qui arrive : mangé une fois après un appui long.
    public mutating func consumesTap() -> Bool {
        defer { firedAt = nil }
        return firedAt != nil
    }
}
