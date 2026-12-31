import Foundation

/// Miroir Swift de la loi partagée `packages/shared/utils/kernel-attempt-policy.ts`.
///
/// La passerelle APPLIQUE l'échelle (elle seule compte les essais) ; l'app ne
/// fait que l'AFFICHER : « encore 2 essais avant une pause d'1 h », écran du
/// dernier avertissement. Seul le code du Kernel se compte, jamais celui d'un dossier (#26902). Vecteurs communs :
/// `packages/shared/fixtures/kernel-attempt-policy.vectors.json`.
public enum KernelAttemptPolicy {
    /// Le n-ième échec CONSÉCUTIF qui détruit le coffre (lecture L1 : 10).
    public static let destroyAt = 10

    public enum AlertEmail: String, Sendable, Equatable {
        case firstAlert = "first-alert"
        case offerDestroy = "offer-destroy"
        case finalWarning = "final-warning"
        case destroyed
    }

    public struct Outcome: Sendable, Equatable {
        public let lockFor: TimeInterval
        public let email: AlertEmail?
        public let destroy: Bool
    }

    public enum Consequence: String, Sendable, Equatable {
        case pause
        case destroy
    }

    private static let hour: TimeInterval = 3_600
    private static let pauseSteps: [(at: Int, lock: TimeInterval, email: AlertEmail)] = [
        (3, 1 * hour, .firstAlert),
        (5, 12 * hour, .offerDestroy),
        (7, 48 * hour, .offerDestroy),
    ]
    private static let lateLock: TimeInterval = 48 * hour

    public static func outcome(afterFailures failures: Int, destroyAt: Int = destroyAt) -> Outcome {
        guard failures >= 1 else { return Outcome(lockFor: 0, email: nil, destroy: false) }
        if failures >= destroyAt { return Outcome(lockFor: 0, email: .destroyed, destroy: true) }
        let last = pauseSteps[pauseSteps.count - 1]
        if failures > last.at {
            return Outcome(lockFor: lateLock, email: failures == destroyAt - 1 ? .finalWarning : .offerDestroy, destroy: false)
        }
        guard let step = pauseSteps.first(where: { $0.at == failures }) else {
            return Outcome(lockFor: 0, email: nil, destroy: false)
        }
        return Outcome(lockFor: step.lock, email: failures == destroyAt - 1 ? .finalWarning : step.email, destroy: false)
    }

    /// Essais restants avant la prochaine conséquence, et sa nature.
    public static func attemptsBeforeNextConsequence(
        failures: Int,
        destroyAt: Int = destroyAt
    ) -> (attempts: Int, consequence: Consequence, lockFor: TimeInterval) {
        let start = max(0, failures)
        guard start + 1 <= destroyAt else { return (0, .destroy, 0) }
        for next in (start + 1)...destroyAt {
            let o = outcome(afterFailures: next, destroyAt: destroyAt)
            if o.destroy { return (next - start, .destroy, 0) }
            if o.lockFor > 0 { return (next - start, .pause, o.lockFor) }
        }
        return (0, .destroy, 0)
    }

    public static func nextFailureDestroys(failures: Int, destroyAt: Int = destroyAt) -> Bool {
        failures + 1 >= destroyAt
    }

    /// L'effacement se propose-t-il après `failures` échecs (#26091) ? Miroir de `kernelOffersDestroy` : dès le premier échec dont
    /// le courriel le propose, puis sans se retirer. Avant, l'app ne montre rien.
    public static func offersDestroy(failures: Int, destroyAt: Int = destroyAt) -> Bool {
        let reached = min(failures, destroyAt)
        guard reached >= 1 else { return false }
        return (1...reached).contains { [.offerDestroy, .finalWarning].contains(outcome(afterFailures: $0, destroyAt: destroyAt).email) }
    }

    public static func minimumTimeToDestroy(destroyAt: Int = destroyAt) -> TimeInterval {
        (1..<destroyAt).reduce(0) { $0 + outcome(afterFailures: $1, destroyAt: destroyAt).lockFor }
    }
}
