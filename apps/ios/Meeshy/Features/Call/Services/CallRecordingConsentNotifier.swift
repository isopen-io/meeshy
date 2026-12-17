import Combine
import MeeshySDK
import UIKit
import UserNotifications

/// #24226 (partie 2) — ce qui poste et retire la notification locale de la demande d'enregistrement.
protocol CallRecordingConsentNotificationPosting: AnyObject {
    func post(id: String, title: String, body: String, recordingId: String)
    func remove(id: String)
}

/// La demande d'enregistrement en notification : Refuser et Accepter répondent sans ouvrir l'app (l'appel la garde
/// vivante). Fail-closed : une action ne répond qu'à la demande EN COURS, encore sans réponse.
enum CallRecordingConsentNotification {
    static let type = "call_recording_consent"

    static func requestId(recordingId: String) -> String { "call.recording.consent.\(recordingId)" }

    static func category(bundle: Bundle) -> UNNotificationCategory {
        let refuse = UNNotificationAction(identifier: MeeshyNotificationAction.callRecordingRefuse.rawValue, title: CallRecordingCopy.refuse, options: [])
        let accept = UNNotificationAction(identifier: MeeshyNotificationAction.callRecordingAccept.rawValue, title: CallRecordingCopy.accept, options: [.authenticationRequired])
        return UNNotificationCategory(identifier: MeeshyNotificationCategory.callRecordingConsent.rawValue, actions: [refuse, accept], intentIdentifiers: [], options: [])
    }

    /// `true` accepte, `false` refuse, `nil` ne répond rien (autre action, autre demande, déjà répondu).
    static func answer(action: String, userInfo: [AnyHashable: Any], phase: CallRecordingPhase) -> Bool? {
        guard let recordingId = userInfo["recordingId"] as? String, !recordingId.isEmpty,
              case .pending(_, recordingId, _, _, true) = phase else { return nil }
        switch action {
        case MeeshyNotificationAction.callRecordingAccept.rawValue: return true
        case MeeshyNotificationAction.callRecordingRefuse.rawValue: return false
        default: return nil
        }
    }
}

/// Suit la demande d'accord : app en arrière-plan, elle part UNE fois en notification ; la question close, elle se retire.
final class CallRecordingConsentNotifier {
    static let live = CallRecordingConsentNotifier(poster: UserNotificationCenterConsentPoster(), isAppActive: {
        UIApplication.shared.applicationState == .active
    })

    private let poster: any CallRecordingConsentNotificationPosting
    private let isAppActive: @MainActor () -> Bool
    private var postedRecordingId: String?

    nonisolated deinit {}
    private var subscription: AnyCancellable?

    init(poster: any CallRecordingConsentNotificationPosting, isAppActive: @escaping @MainActor () -> Bool) {
        self.poster = poster
        self.isAppActive = isAppActive
    }

    nonisolated deinit {}

    func attach(to controller: CallRecordingController, participantName: @escaping (String) -> String) {
        subscription = controller.$phase
            .combineLatest(controller.$kind)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] phase, kind in
                MainActor.assumeIsolated {
                    self?.update(phase: phase, kind: kind, requesterName: phase.requesterName(resolvedBy: participantName))
                }
            }
    }

    @MainActor
    func update(phase: CallRecordingPhase, kind: CallRecordingKind, requesterName: String) {
        guard let plaque = CallRecordingPlaques.consent(phase: phase, kind: kind, requesterName: requesterName),
              let recordingId = phase.recordingId else { return withdraw() }
        guard postedRecordingId != recordingId, !isAppActive() else { return }
        withdraw()
        postedRecordingId = recordingId
        poster.post(id: CallRecordingConsentNotification.requestId(recordingId: recordingId), title: CallRecordingCopy.label(isActive: false), body: plaque.text, recordingId: recordingId)
    }

    @MainActor
    private func withdraw() {
        guard let recordingId = postedRecordingId else { return }
        postedRecordingId = nil
        poster.remove(id: CallRecordingConsentNotification.requestId(recordingId: recordingId))
    }
}

private final class UserNotificationCenterConsentPoster: CallRecordingConsentNotificationPosting {
    nonisolated deinit {}

    func post(id: String, title: String, body: String, recordingId: String) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        content.categoryIdentifier = MeeshyNotificationCategory.callRecordingConsent.rawValue
        content.userInfo = ["type": CallRecordingConsentNotification.type, "recordingId": recordingId]
        content.interruptionLevel = .timeSensitive
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
    }

    func remove(id: String) {
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [id])
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [id])
    }
}
