import Combine
import Foundation
import MeeshySDK
import UIKit

/// QUAND rapporter le sommeil (#18740) — une décision de l'app, pas du SDK. Le reporter tient le JOURNAL de l'appareil
/// (`SleepSignalJournal`, sur le téléphone seulement), y range les faits observés et envoie, un par un et dans l'ordre,
/// les passages que la déduction pure en tire (`SleepInference`). Chaque envoi réussi avance le repère : un passage déjà
/// rapporté ne repart jamais, un passage échoué repart à l'observation suivante. Un refus d'accord arrête tout.
@MainActor
final class SleepReporter {

    private let service: SleepServiceProviding
    private let storage: SleepJournalStoring
    private let calendar: () -> Calendar
    private(set) var journal: SleepSignalJournal

    nonisolated deinit {}

    init(service: SleepServiceProviding, storage: SleepJournalStoring, calendar: @escaping () -> Calendar) {
        self.service = service
        self.storage = storage
        self.calendar = calendar
        self.journal = storage.load()
    }

    /// Un fait observé : actif, inactif. La charge passe par `observeCharging`.
    func record(_ kind: SleepSignalKind, at instant: Date) {
        commit(journal.recording(kind, at: instant))
    }

    /// L'état de la charge lu maintenant ; `nil` (surveillance coupée, simulateur) n'apprend rien.
    func observeCharging(_ isCharging: Bool?, at instant: Date) {
        guard let isCharging else { return }
        commit(journal.observingBattery(isCharging: isCharging, at: instant))
    }

    /// Envoie les passages déduits qui ne sont pas encore partis. Rend `.consentRequired` ou `.failed` quand l'envoi
    /// s'arrête, `nil` quand tout est parti.
    func flush(now: Date) async -> SleepReportOutcome? {
        while let next = journal.pending(now: now, calendar: calendar()).first {
            let outcome = await service.report(SleepReport(state: next.state, since: next.since, source: .inferred))
            switch outcome {
            case .recorded, .ignored, .rejected:
                commit(journal.reported(next))
            case .consentRequired, .failed:
                return outcome
            }
        }
        return nil
    }

    /// « Je dors » / « Je suis réveillé·e » : la correction part tout de suite, `source: manual`, depuis maintenant. Les
    /// passages déduits plus anciens ne repartiront pas.
    func reportManual(_ state: SleepStateValue, at instant: Date) async -> SleepReportOutcome {
        let outcome = await service.report(SleepReport(state: state, since: instant, source: .manual))
        if outcome == .recorded || outcome == .ignored {
            commit(journal.reported(SleepTransition(state: state, since: instant)))
        }
        return outcome
    }

    /// Le compte change ou l'accord est retiré : le journal s'efface, au repos aussi.
    func reset() {
        commit(.empty)
    }

    private func commit(_ next: SleepSignalJournal) {
        guard next != journal else { return }
        journal = next
        storage.save(next)
    }
}

/// Où le journal de l'appareil survit à un redémarrage de l'app — l'app est souvent tuée la nuit, et c'est au matin
/// qu'elle lit la nuit. Isolé pour être remplacé en test.
protocol SleepJournalStoring: AnyObject {
    func load() -> SleepSignalJournal
    func save(_ journal: SleepSignalJournal)
}

/// La persistance par défaut : un JSON dans `UserDefaults`, sur l'appareil seulement. Il ne porte que des instants et
/// quatre sortes de faits — ni niveau de batterie, ni app, ni lieu.
final class UserDefaultsSleepJournal: SleepJournalStoring {
    private let key = "me.meeshy.sleep.journal"

    nonisolated deinit {}

    func load() -> SleepSignalJournal {
        guard let data = UserDefaults.standard.data(forKey: key) else { return .empty }
        return (try? JSONDecoder().decode(SleepSignalJournal.self, from: data)) ?? .empty
    }

    func save(_ journal: SleepSignalJournal) {
        guard journal != .empty else { return UserDefaults.standard.removeObject(forKey: key) }
        guard let data = try? JSONEncoder().encode(journal) else { return }
        UserDefaults.standard.set(data, forKey: key)
    }
}

/// Le seul endroit qui lit l'appareil pour le sommeil : l'état de charge (`UIDevice.batteryState`) et les passages au
/// premier plan et en arrière-plan.
///
/// **La limite d'iOS, assumée** : une app suspendue ne reçoit ni `batteryStateDidChange` ni rien d'autre. Sans accès
/// fiable en arrière-plan, la nuit se lit au RETOUR au premier plan — la dernière inactivité connue (l'entrée en
/// arrière-plan, gardée au journal), la charge observée alors et la charge lue maintenant. L'endormissement n'est donc
/// pas annoncé en direct : il part au réveil, daté du soir, juste avant « réveillé·e ». Une mise en charge découverte
/// au retour est datée du début de l'inactivité (on ignore quand elle a eu lieu).
@MainActor
enum DeviceSleepSignals {

    /// La charge maintenant, `nil` quand l'appareil ne la dit pas. La surveillance est rallumée à chaque lecture : la
    /// batterie partagée peut l'avoir coupée en s'arrêtant.
    static func isCharging() -> Bool? {
        let device = UIDevice.current
        device.isBatteryMonitoringEnabled = true
        switch device.batteryState {
        case .charging, .full: return true
        case .unplugged: return false
        case .unknown: return nil
        @unknown default: return nil
        }
    }

    static var chargeChanges: AnyPublisher<Void, Never> {
        NotificationCenter.default.publisher(for: UIDevice.batteryStateDidChangeNotification)
            .map { _ in () }
            .eraseToAnyPublisher()
    }

    static var becameActive: AnyPublisher<Void, Never> {
        NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)
            .map { _ in () }
            .eraseToAnyPublisher()
    }

    static var wentInactive: AnyPublisher<Void, Never> {
        NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)
            .map { _ in () }
            .eraseToAnyPublisher()
    }
}
