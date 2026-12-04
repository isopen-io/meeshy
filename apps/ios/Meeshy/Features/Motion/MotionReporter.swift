import CoreMotion
import Foundation
import MeeshySDK

/// QUAND rapporter le mode de déplacement (#18742) — une décision de l'app, pas du SDK. Le reporter tient le dernier mode
/// CONFIRMÉ de l'appareil et le dernier rapport parti, et confie le choix à la règle pure `MotionReportPolicy` : un mode
/// neuf part tout de suite, un même mode se rappelle avant son expiration, jamais plus souvent. Un envoi échoué (hors
/// ligne, `MOTION_BUSY`) repart au prochain relevé ou au prochain rappel ; un refus définitif ne repart pas.
@MainActor
final class MotionReporter {

    private let service: MotionServiceProviding
    private(set) var latest: MotionObservation?
    private(set) var ledger: MotionReportLedger?

    nonisolated deinit {}

    init(service: MotionServiceProviding) {
        self.service = service
    }

    /// Un relevé de l'appareil ; une confiance basse (`nil`) n'efface pas le dernier mode confirmé.
    func observe(_ observation: MotionObservation?, now: Date) async {
        if let observation { latest = observation }
        await flush(now: now)
    }

    /// Envoie ce que la règle demande maintenant, s'il y a lieu.
    @discardableResult
    func flush(now: Date) async -> MotionReportOutcome? {
        guard let report = MotionReportPolicy.next(observed: latest, lastSent: ledger, now: now) else { return nil }
        let outcome = await service.report(report)
        switch outcome {
        case .recorded, .ignored, .rejected:
            ledger = MotionReportPolicy.sent(report, at: now)
        case .failed:
            break
        }
        return outcome
    }

    /// Le partage s'arrête ou le compte change : rien de ce qui a été lu ne reste.
    func reset() {
        latest = nil
        ledger = nil
    }
}

/// La source de l'activité de l'appareil. L'app la tient de CoreMotion (`CoreMotionActivitySource`) ; un témoin la
/// simule.
@MainActor
protocol DeviceMotionSourcing: AnyObject {
    /// Commence à lire l'activité (demande l'autorisation « Mouvements et forme » la première fois). Idempotent.
    func begin(_ onReading: @escaping @MainActor (MotionReading) -> Void)
    /// Cesse de lire.
    func end()
}

/// Le seul endroit qui lit l'activité pour le mode de déplacement : `CMMotionActivityManager`. Refusée, restreinte ou
/// sans coprocesseur : aucune lecture, rien ne part, et rien d'autre ne change.
///
/// **Les limites d'iOS, assumées** : une app suspendue ne reçoit plus les mises à jour, donc le mode se lit au premier
/// plan (et au retour au premier plan, quand CoreMotion livre l'activité en cours) ; l'état servi expire alors de
/// lui-même côté passerelle (30 min en mouvement, 6 h immobile). `CMMotionActivity` ne distingue ni le conducteur du
/// passager, ni un train d'une voiture : iOS ne rapporte jamais `transit`.
@MainActor
final class CoreMotionActivitySource: DeviceMotionSourcing {
    private let manager = CMMotionActivityManager()
    private var listening = false
    private var onReading: (@MainActor (MotionReading) -> Void)?

    nonisolated deinit {}

    func begin(_ onReading: @escaping @MainActor (MotionReading) -> Void) {
        guard !listening, CMMotionActivityManager.isActivityAvailable() else { return }
        switch CMMotionActivityManager.authorizationStatus() {
        case .denied, .restricted: return
        default: break
        }
        listening = true
        self.onReading = onReading
        manager.startActivityUpdates(to: .main) { [weak self] activity in
            guard let activity else { return }
            let reading = Self.reading(of: activity)
            MainActor.assumeIsolated { self?.onReading?(reading) }
        }
    }

    func end() {
        guard listening else { return }
        listening = false
        onReading = nil
        manager.stopActivityUpdates()
    }

    private nonisolated static func reading(of activity: CMMotionActivity) -> MotionReading {
        let confidence: MotionReading.Confidence
        switch activity.confidence {
        case .high: confidence = .high
        case .medium: confidence = .medium
        default: confidence = .low
        }
        return MotionReading(stationary: activity.stationary, walking: activity.walking, running: activity.running,
                             cycling: activity.cycling, automotive: activity.automotive,
                             confidence: confidence, startDate: activity.startDate)
    }
}
