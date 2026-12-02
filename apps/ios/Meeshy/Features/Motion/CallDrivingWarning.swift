import Foundation
import MeeshySDK
import UIKit

/// La réponse à « Awa est peut-être au volant ».
enum CallDrivingAnswer: Sendable, Equatable {
    case callAnyway
    case cancel
    /// L'avertissement n'a pas pu se présenter : l'utilisateur n'a rien refusé, l'appel part.
    case unavailable
}

/// Ce qui pose la question à l'écran. Isolé pour être remplacé en test.
@MainActor
protocol CallDrivingAsking: AnyObject {
    func ask(name: String) async -> CallDrivingAnswer
}

/// « PEUT-ÊTRE AU VOLANT » (#18754, ACT-02) au geste d'appel — audio ou vidéo, depuis toute surface, puisque toutes
/// composent par `CallOutgoingDial.requestPermissionsThenStartCall`. Quand le mode servi (non expiré) de la personne
/// appelée est `automotive`, un avertissement s'interpose AVANT l'appel : un seul geste de plus, aucun blocage. Jamais
/// « conduit » : on ne sait pas si la personne est passagère.
@MainActor
protocol CallDrivingWarningProviding: AnyObject {
    /// `true` : composer. `false` : l'appelant a renoncé.
    func mayCall(userId: String, displayName: String) async -> Bool
}

@MainActor
final class CallDrivingWarning: CallDrivingWarningProviding {

    static let shared = CallDrivingWarning(
        state: { MotionStateStore.shared.state(for: $0) },
        asker: CallDrivingAlert()
    )

    private let state: (String) -> MotionState?
    private let asker: CallDrivingAsking
    private let now: () -> Date

    nonisolated deinit {}

    init(state: @escaping (String) -> MotionState?, asker: CallDrivingAsking, now: @escaping () -> Date = { Date() }) {
        self.state = state
        self.asker = asker
        self.now = now
    }

    func mayCall(userId: String, displayName: String) async -> Bool {
        guard MotionDrivingWarning.shouldWarn(state(userId), now: now()) else { return true }
        return await asker.ask(name: displayName) != .cancel
    }
}

/// Posée par UIKit, depuis le contrôleur le plus haut : l'appel part d'une feuille comme d'un menu, et une alerte
/// SwiftUI accrochée à la racine ne se présenterait pas par-dessus une feuille (même raison que
/// `AccountReplacementAlert`). La question rend UNE réponse, toujours : « Annuler » si elle quitte l'écran sans bouton,
/// `.unavailable` si elle n'a pas pu se présenter.
@MainActor
final class CallDrivingAlert: CallDrivingAsking {

    /// Les gestionnaires d'un `UIAlertAction` s'exécutent APRÈS la sortie de l'alerte : l'annulation d'une sortie sans
    /// bouton les attend.
    private static let unansweredDismissalGrace: Duration = .milliseconds(500)

    nonisolated deinit {}

    func ask(name: String) async -> CallDrivingAnswer {
        guard let top = Self.topMostController() else { return .unavailable }
        let alert = CallDrivingAlertController(title: MotionWording.drivingWarningTitle(name: name),
                                               message: MotionWording.drivingWarningMessage,
                                               preferredStyle: .alert)
        return await withCheckedContinuation { continuation in
            let answer = CallDrivingOneAnswer(continuation)
            let cancel = UIAlertAction(title: MotionWording.drivingWarningCancel, style: .cancel) { _ in
                MainActor.assumeIsolated { answer.give(.cancel) }
            }
            alert.addAction(cancel)
            alert.addAction(UIAlertAction(title: MotionWording.drivingWarningCallAnyway, style: .default) { _ in
                MainActor.assumeIsolated { answer.give(.callAnyway) }
            })
            alert.preferredAction = cancel
            alert.onDisappear = { [weak alert] in
                Task { @MainActor [weak alert] in
                    _ = await cancellableSleep(for: Self.unansweredDismissalGrace)
                    guard alert?.presentingViewController == nil else { return }
                    answer.give(.cancel)
                }
            }
            top.present(alert, animated: true)
            if alert.presentingViewController == nil { answer.give(.unavailable) }
        }
    }

    private static func topMostController() -> UIViewController? {
        var top = DeviceLayout.activeWindow?.rootViewController
        while let presented = top?.presentedViewController, !presented.isBeingDismissed {
            top = presented
        }
        return top
    }
}

/// L'alerte qui dit quand elle a QUITTÉ l'écran — un bouton touché, ou la feuille qui la portait refermée sous elle.
final class CallDrivingAlertController: UIAlertController {
    nonisolated deinit {}
    var onDisappear: (() -> Void)?

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        onDisappear?()
    }
}

/// La réponse UNIQUE : la première donnée l'emporte, les suivantes sont ignorées.
@MainActor
final class CallDrivingOneAnswer {
    private var continuation: CheckedContinuation<CallDrivingAnswer, Never>?

    nonisolated deinit {}

    init(_ continuation: CheckedContinuation<CallDrivingAnswer, Never>) {
        self.continuation = continuation
    }

    func give(_ answer: CallDrivingAnswer) {
        let pending = continuation
        continuation = nil
        pending?.resume(returning: answer)
    }
}
