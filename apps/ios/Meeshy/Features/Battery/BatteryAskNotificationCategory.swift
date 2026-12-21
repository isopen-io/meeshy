import MeeshySDK
import UserNotifications

/// **« Tu as la charge ? » se répond depuis l'écran verrouillé** (spec « Tu as la charge ? » § 2). La passerelle et la
/// NSE posent cette catégorie sur le type `device_battery_ask` ; Oui et Non envoient mon niveau UNE fois par
/// `POST /relations/battery/asks/:askId/answer` sans ouvrir l'app (`NotificationActionHandler`). Balayer la
/// notification n'envoie rien : la catégorie ne demande pas `customDismissAction`.
enum BatteryAskNotificationCategory {
    static func category(bundle: Bundle) -> UNNotificationCategory {
        let yes = UNNotificationAction(
            identifier: MeeshyNotificationAction.batteryAskYes.rawValue,
            title: BatteryAskWording.answerLabel(.yes, bundle: bundle),
            options: []
        )
        let no = UNNotificationAction(
            identifier: MeeshyNotificationAction.batteryAskNo.rawValue,
            title: BatteryAskWording.answerLabel(.no, bundle: bundle),
            options: []
        )
        return UNNotificationCategory(
            identifier: MeeshyNotificationCategory.batteryAsk.rawValue,
            actions: [yes, no],
            intentIdentifiers: [],
            options: []
        )
    }

    /// La réponse que porte une action de notification ; `nil` pour toute autre action.
    static func answer(forAction identifier: String) -> BatteryAskAnswer? {
        switch identifier {
        case MeeshyNotificationAction.batteryAskYes.rawValue: return .yes
        case MeeshyNotificationAction.batteryAskNo.rawValue: return .no
        default: return nil
        }
    }
}
