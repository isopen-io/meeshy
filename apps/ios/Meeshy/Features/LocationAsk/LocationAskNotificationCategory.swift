import MeeshySDK
import UserNotifications

/// **« Tu es où ? » se répond depuis la bannière** (#23175). La passerelle et la NSE posent cette catégorie sur le type
/// `location_ask`. « Non » répond par REST sans ouvrir l'app ; « Oui » OUVRE l'app (`.foreground`) : la position se lit
/// au premier plan, une fois, et jamais depuis l'arrière-plan. Balayer n'envoie rien (pas de `customDismissAction`).
enum LocationAskNotificationCategory {
    static func category(bundle: Bundle) -> UNNotificationCategory {
        let yes = UNNotificationAction(
            identifier: MeeshyNotificationAction.locationAskYes.rawValue,
            title: LocationAskWording.answerLabel(.yes, bundle: bundle),
            options: [.foreground]
        )
        let no = UNNotificationAction(
            identifier: MeeshyNotificationAction.locationAskNo.rawValue,
            title: LocationAskWording.answerLabel(.no, bundle: bundle),
            options: []
        )
        return UNNotificationCategory(
            identifier: MeeshyNotificationCategory.locationAsk.rawValue,
            actions: [yes, no],
            intentIdentifiers: [],
            options: []
        )
    }

    /// Le geste que porte une action de notification ; `nil` pour toute autre action.
    static func gesture(forAction identifier: String) -> LocationAskNotificationGesture? {
        switch identifier {
        case MeeshyNotificationAction.locationAskYes.rawValue: return .yes
        case MeeshyNotificationAction.locationAskNo.rawValue: return .no
        default: return nil
        }
    }
}
