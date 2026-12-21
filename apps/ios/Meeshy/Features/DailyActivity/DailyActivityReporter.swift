import CoreMotion
import Foundation
import MeeshySDK

/// QUAND rapporter mes pas du jour (#18750) — une décision de l'app, pas du SDK. Le reporter tient le dernier rapport
/// parti et confie le choix à la règle pure `DailyActivityReportPolicy` : rien n'est renvoyé tant que la valeur arrondie
/// ne change pas, et jamais plus d'une fois toutes les 15 minutes. Un envoi échoué (hors ligne, `ACTIVITY_BUSY`) repart
/// au prochain relevé ; un refus définitif (jour refusé, accord manquant) ne repart pas pour la même valeur.
@MainActor
final class DailyActivityReporter {

    private let service: DailyActivityServiceProviding
    private(set) var ledger: DailyActivityReportLedger?

    nonisolated deinit {}

    init(service: DailyActivityServiceProviding) {
        self.service = service
    }

    /// Envoie ce rapport si la règle le demande maintenant ; `nil` quand rien n'est parti.
    @discardableResult
    func submit(_ report: DailyActivityReport, now: Date) async -> DailyActivityReportOutcome? {
        guard let next = DailyActivityReportPolicy.next(report, lastSent: ledger, now: now) else { return nil }
        let outcome = await service.report(next)
        switch outcome {
        case .accepted, .rejected, .consentRequired:
            ledger = DailyActivityReportPolicy.sent(next, at: now)
        case .failed:
            break
        }
        return outcome
    }

    /// L'accord s'arrête ou le compte change : rien de ce qui est parti ne reste.
    func reset() {
        ledger = nil
    }
}

/// Le podomètre de l'appareil. L'app le tient de CoreMotion (`CoreMotionPedometerSource`) ; un témoin le simule.
@MainActor
protocol DailyActivityPedometerSourcing: AnyObject {
    /// L'autorisation « Mouvements et forme » est-elle accordée ? Tant qu'elle ne l'est pas, rien ne se lit : la
    /// demande ne part qu'à l'activation de l'accord, jamais au démarrage.
    var isAuthorized: Bool { get }
    /// Demande l'autorisation (la première lecture la déclenche) — seulement quand la personne vient d'accepter.
    func requestAuthorization() async
    /// Les pas et la distance comptés entre `start` et `end`, `nil` quand l'appareil ne sait pas les lire.
    func reading(from start: Date, to end: Date) async -> DailyActivityReading?
}

/// Le seul endroit qui lit le podomètre : `CMPedometer.queryPedometerData`. Sans coprocesseur, refusé ou restreint :
/// aucune lecture, rien ne part. La distance n'est rapportée que si l'iPhone la fournit.
///
/// **Les limites d'iOS, assumées** : une app suspendue ne lit rien, donc les pas se relisent au premier plan (au retour,
/// puis toutes les cinq minutes) ; l'état servi s'efface de lui-même côté passerelle à minuit local + 2 h. Les pas de
/// l'iPhone ne comptent pas ceux d'une montre portée sans lui.
@MainActor
final class CoreMotionPedometerSource: DailyActivityPedometerSourcing {
    private let pedometer = CMPedometer()

    nonisolated deinit {}

    var isAuthorized: Bool {
        CMPedometer.isStepCountingAvailable() && CMPedometer.authorizationStatus() == .authorized
    }

    func requestAuthorization() async {
        guard CMPedometer.isStepCountingAvailable(), CMPedometer.authorizationStatus() == .notDetermined else { return }
        let now = Date()
        _ = await query(from: now.addingTimeInterval(-60), to: now)
    }

    func reading(from start: Date, to end: Date) async -> DailyActivityReading? {
        guard isAuthorized else { return nil }
        return await query(from: start, to: end)
    }

    private func query(from start: Date, to end: Date) async -> DailyActivityReading? {
        let pedometer = self.pedometer
        return await withCheckedContinuation { continuation in
            // `@Sendable` : CoreMotion rappelle sur sa propre file ; une fermeture héritée de l'acteur principal y piège.
            pedometer.queryPedometerData(from: start, to: end) { @Sendable data, _ in
                let reading = data.map { data in
                    DailyActivityReading(
                        steps: data.numberOfSteps.intValue,
                        distanceMeters: CMPedometer.isDistanceAvailable() ? data.distance?.doubleValue : nil
                    )
                }
                continuation.resume(returning: reading)
            }
        }
    }
}
