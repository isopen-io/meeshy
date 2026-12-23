import MeeshySDK
import UserNotifications

/// Le geste porté par un bouton de « Tu vas bien ? » ou « Dispo pour un appel ? ».
enum RelationCheckNotificationGesture: Equatable {
    /// Répondre sans ouvrir l'app.
    case answer(RelationCheckAnswer)
    /// Appeler le demandeur : l'app s'ouvre, l'appel part, et « Oui, dispo » lui est répondu.
    case callBack
}

/// **« Tu vas bien ? » et « Dispo pour un appel ? » se répondent depuis la bannière** (#25269). La passerelle et la
/// NSE posent ces catégories sur `wellbeing_ask` et `call_ask`. Balayer n'envoie rien (pas de `customDismissAction`).
enum RelationCheckNotificationCategory {
    static func categories(bundle: Bundle) -> [UNNotificationCategory] {
        [wellbeing(bundle: bundle), call(bundle: bundle)]
    }

    private static func wellbeing(bundle: Bundle) -> UNNotificationCategory {
        let fine = UNNotificationAction(
            identifier: MeeshyNotificationAction.wellbeingFine.rawValue,
            title: RelationCheckWording.answerLabel(.fine, bundle: bundle),
            options: []
        )
        return UNNotificationCategory(
            identifier: MeeshyNotificationCategory.wellbeingAsk.rawValue,
            actions: [fine], intentIdentifiers: [], options: []
        )
    }

    private static func call(bundle: Bundle) -> UNNotificationCategory {
        let available = UNNotificationAction(
            identifier: MeeshyNotificationAction.callAskAvailable.rawValue,
            title: RelationCheckWording.answerLabel(.available, bundle: bundle),
            options: []
        )
        let callBack = UNNotificationAction(
            identifier: MeeshyNotificationAction.callAskCallBack.rawValue,
            title: RelationCheckWording.callBackLabel(bundle: bundle),
            options: [.foreground]
        )
        let notNow = UNNotificationAction(
            identifier: MeeshyNotificationAction.callAskNotNow.rawValue,
            title: RelationCheckWording.answerLabel(.notNow, bundle: bundle),
            options: []
        )
        return UNNotificationCategory(
            identifier: MeeshyNotificationCategory.callAsk.rawValue,
            actions: [available, callBack, notNow], intentIdentifiers: [], options: []
        )
    }

    /// Le geste que porte une action de notification ; `nil` pour toute autre action.
    static func gesture(forAction identifier: String) -> RelationCheckNotificationGesture? {
        switch identifier {
        case MeeshyNotificationAction.wellbeingFine.rawValue: return .answer(.fine)
        case MeeshyNotificationAction.callAskAvailable.rawValue: return .answer(.available)
        case MeeshyNotificationAction.callAskNotNow.rawValue: return .answer(.notNow)
        case MeeshyNotificationAction.callAskCallBack.rawValue: return .callBack
        default: return nil
        }
    }

    /// L'appel à passer vers le demandeur d'un « Dispo pour un appel ? » : `nil` sans demandeur lisible.
    static func callBackRequest(userInfo: [AnyHashable: Any], payload: NotificationPayload) -> CallBackRequest? {
        let asker = (userInfo["userId"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let asker, !asker.isEmpty else { return nil }
        let name = [payload.senderDisplayName, payload.senderUsername]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first { !$0.isEmpty } ?? ""
        return CallBackRequest(userId: asker, displayName: name, isVideo: false, conversationId: nil)
    }
}
