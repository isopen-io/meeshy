import Foundation

/// **Un rattrapage de fond ne rejoue pas un 429 ni un 503 (#26657).**
///
/// Une relecture que personne n'attend a déjà son déclencheur (reconnexion du socket, retour dans l'app, passe
/// suivante) : la rejouer en silence pendant que la passerelle redémarre ajoute sa rafale à celle des écrans. Miroir de
/// `withoutReplay` (Android).
public enum BackgroundCatchUp {
    @TaskLocal static var isRunning = false

    /// Exécute `operation` en n'envoyant chacune de ses requêtes qu'une fois. L'appelant garde ce qu'il avait en cas
    /// d'échec, et compte sur son déclencheur pour relire.
    public static func withoutReplay<T>(
        isolation: isolated (any Actor)? = #isolation,
        _ operation: () async throws -> T
    ) async rethrows -> T {
        try await $isRunning.withValue(true) { try await operation() }
    }
}
