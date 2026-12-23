import UIKit
import UserNotifications
import MeeshySDK
import MeeshyUI

extension AppDelegate {
    // MARK: - Notification Categories

    /// Register interactive actions so notifications on the banner / lock screen /
    /// notification center expose quick replies and mark-as-read buttons.
    ///
    /// Les titres se résolvent dans la langue que l'app publie à ses
    /// extensions (#8951) : sous une notification déployée, un bouton de
    /// l'extension et une action de l'app parlent la même langue.
    /// La langue publiée se lit dans le groupe d'app sur SA file (#11558) —
    /// derrière la publication de `MeeshyApp.init`, donc après elle — et les
    /// catégories s'enregistrent ensuite sur le main actor.
    static func scheduleNotificationCategoriesRegistration(
        io: AppGroupIO = .shared,
        store: any InterfaceLanguageProviding & Sendable = AppGroupInterfaceLanguageStore(),
        register: @escaping @MainActor @Sendable (Bundle) -> Void = { registerNotificationCategories(bundle: $0) }
    ) {
        io.enqueue {
            let bundle = InterfaceLanguageResolver.bundle(store: store)
            Task { @MainActor in register(bundle) }
        }
    }

    /// `register` reçoit le jeu COMPLET des catégories : c'est lui que le
    /// système connaît, et lui qu'un témoin éprouve (#12655).
    static func registerNotificationCategories(
        bundle: Bundle = InterfaceLanguageResolver.bundle(),
        register: (Set<UNNotificationCategory>) -> Void = { UNUserNotificationCenter.current().setNotificationCategories($0) }
    ) {
        let replyAction = UNTextInputNotificationAction(
            identifier: MeeshyNotificationAction.reply.rawValue,
            title: String(localized: "notifications.action.reply", defaultValue: "Répondre", bundle: bundle),
            options: [],
            textInputButtonTitle: String(localized: "notifications.action.send", defaultValue: "Envoyer", bundle: bundle),
            textInputPlaceholder: String(localized: "notifications.action.message", defaultValue: "Message…", bundle: bundle)
        )

        let markReadAction = UNNotificationAction(
            identifier: MeeshyNotificationAction.markRead.rawValue,
            title: String(localized: "notifications.action.markRead", defaultValue: "Marquer comme lu", bundle: bundle),
            options: []
        )

        let commentAction = UNTextInputNotificationAction(
            identifier: MeeshyNotificationAction.comment.rawValue,
            title: String(localized: "notifications.action.comment", defaultValue: "Commenter", bundle: bundle),
            options: [],
            textInputButtonTitle: String(localized: "notifications.action.send", defaultValue: "Envoyer", bundle: bundle),
            textInputPlaceholder: String(localized: "notifications.action.commentPlaceholder", defaultValue: "Commenter…", bundle: bundle)
        )

        let viewAction = UNNotificationAction(
            identifier: MeeshyNotificationAction.view.rawValue,
            title: String(localized: "notifications.action.view", defaultValue: "Voir", bundle: bundle),
            options: [.foreground]
        )

        let acceptAction = UNNotificationAction(
            identifier: MeeshyNotificationAction.accept.rawValue,
            title: String(localized: "notifications.action.accept", defaultValue: "Accepter", bundle: bundle),
            options: []
        )

        let declineAction = UNNotificationAction(
            identifier: MeeshyNotificationAction.decline.rawValue,
            title: String(localized: "notifications.action.decline", defaultValue: "Refuser", bundle: bundle),
            options: [.destructive]
        )

        let callbackAction = UNNotificationAction(
            identifier: MeeshyNotificationAction.callback.rawValue,
            title: String(localized: "notifications.action.callback", defaultValue: "Rappeler", bundle: bundle),
            options: [.foreground]
        )

        let answerCallAction = UNNotificationAction(
            identifier: MeeshyNotificationAction.answerCall.rawValue,
            title: String(localized: "notifications.action.answer", defaultValue: "Répondre", bundle: bundle),
            options: [.foreground]
        )

        let declineCallAction = UNNotificationAction(
            identifier: MeeshyNotificationAction.declineCall.rawValue,
            title: String(localized: "notifications.action.declineCall", defaultValue: "Refuser", bundle: bundle),
            options: [.destructive]
        )

        let messageCategory = UNNotificationCategory(
            identifier: MeeshyNotificationCategory.message.rawValue,
            actions: [replyAction, markReadAction],
            intentIdentifiers: [],
            options: [.customDismissAction]
        )

        let mentionCategory = UNNotificationCategory(
            identifier: MeeshyNotificationCategory.mention.rawValue,
            actions: [replyAction, viewAction, markReadAction],
            intentIdentifiers: [],
            options: [.customDismissAction]
        )

        let friendRequestCategory = UNNotificationCategory(
            identifier: MeeshyNotificationCategory.friendRequest.rawValue,
            actions: [acceptAction, declineAction, viewAction],
            intentIdentifiers: [],
            options: []
        )

        let socialCategory = UNNotificationCategory(
            identifier: MeeshyNotificationCategory.social.rawValue,
            actions: [viewAction, markReadAction],
            intentIdentifiers: [],
            options: []
        )

        // R3 — social pushes whose type is commentable AND that carry a postId
        // (category set by the NSE, `NotificationPayloadHelpers.socialCategoryIdentifier`,
        // or pushed directly by the gateway). Adds the inline text action.
        let socialCommentableCategory = UNNotificationCategory(
            identifier: MeeshyNotificationCategory.socialCommentable.rawValue,
            actions: [commentAction, viewAction, markReadAction],
            intentIdentifiers: [],
            options: []
        )

        // G4d — call categories split by state so a terminated call never
        // shows an « Answer » button. Ringing normally goes through
        // CallKit/PushKit VoIP; MEESHY_CALL_INCOMING covers the regular-APNs
        // ringing path (China devices, no-voip-token fallback).
        let callIncomingCategory = UNNotificationCategory(
            identifier: MeeshyNotificationCategory.callIncoming.rawValue,
            actions: [answerCallAction, declineCallAction],
            intentIdentifiers: [],
            options: [.customDismissAction]
        )

        let callMissedCategory = UNNotificationCategory(
            identifier: MeeshyNotificationCategory.callMissed.rawValue,
            actions: [callbackAction, viewAction],
            intentIdentifiers: [],
            options: [.customDismissAction]
        )

        // Legacy MEESHY_CALL — kept registered for pushes categorized by a
        // stale NSE / gateway during the rollout window. Terminal-state action
        // set (no Answer): the historical bug was « Répondre » on missed calls.
        let legacyCallCategory = UNNotificationCategory(
            identifier: MeeshyNotificationCategory.call.rawValue,
            actions: [callbackAction, viewAction],
            intentIdentifiers: [],
            options: [.customDismissAction]
        )

        register(Set([
            messageCategory, mentionCategory, friendRequestCategory, socialCategory, socialCommentableCategory,
            callIncomingCategory, callMissedCategory, legacyCallCategory, LockedConversationNotificationCategory.category,
        ] + NotificationDetailCategories.categories(reply: replyAction, markRead: markReadAction, bundle: bundle) + [bringNotificationCategory(bundle: bundle), WellnessCheckNotificationCategory.category(bundle: bundle), BatteryAskNotificationCategory.category(bundle: bundle), LocationAskNotificationCategory.category(bundle: bundle), CallRecordingConsentNotification.category(bundle: bundle), SafetyAlertNotificationCategory.category(bundle: bundle), CircleSignalNotificationCategory.category(bundle: bundle), CallAvailabilityNotificationCategory.category(bundle: bundle)] + RelationCheckNotificationCategory.categories(bundle: bundle)))
    }

    /// #17442 — la bannière d'un Bring (catégorie posée par la passerelle, `BRING_PUSH_CATEGORY`) : « Arrêter »
    /// l'éteint chez tous les appareils sans rien répondre ; chaque réponse prête l'éteint et part, « Je vais bien »
    /// d'abord (#26042). Le système en montre ce qu'il a la place de montrer. L'app ne s'ouvre pas.
    private static func bringNotificationCategory(bundle: Bundle) -> UNNotificationCategory {
        let stop = UNNotificationAction(
            identifier: MeeshyNotificationAction.stopBring.rawValue,
            title: BringRingWording.stop(bundle: bundle),
            options: []
        )
        let replies = BringPhrases.quickReplies.map {
            UNNotificationAction(identifier: BringNotificationReply.identifier($0), title: BringPhrases.text($0, bundle: bundle), options: [])
        }
        return UNNotificationCategory(
            identifier: MeeshyNotificationCategory.bring.rawValue,
            actions: [stop] + replies,
            intentIdentifiers: [],
            options: []
        )
    }
}
