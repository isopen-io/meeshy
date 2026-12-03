import UIKit
@preconcurrency import UserNotifications
import FirebaseCore
import FirebaseCrashlytics
import MeeshySDK
import MeeshyUI
import os

private let logger = MeeshyLog.logger(.push)

// MARK: - UNUserNotificationCenterDelegate

extension AppDelegate: @preconcurrency UNUserNotificationCenterDelegate {

    /// Called when a notification arrives while the app is in the foreground.
    ///
    /// Policy (simplified): the Socket.IO connection is the
    /// authoritative signal.
    /// - **Socket connected** → the in-app toast (driven by Socket.IO
    ///   `notification:new`) will fire. Suppress the iOS banner, list entry
    ///   and sound to avoid double-display. We keep `.badge` so the unread
    ///   counter on the app icon stays correct.
    /// - **Socket disconnected** → no in-app toast will fire. Show the full
    ///   system banner so the user is notified by *something*. This covers
    ///   both the foreground-but-offline case and the background case (iOS
    ///   tears the socket down ~30s after the app leaves the foreground, so
    ///   "socket connected" is effectively a proxy for "app is reading").
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        let userInfo = notification.request.content.userInfo
        if BatteryCenter.routesForegroundPush(notification.request.content) || PhoneReachabilityCenter.routesForegroundPush(notification.request.content) || FallDetectionCenter.routesForegroundPush(userInfo) || routeBringPush(userInfo) { return completionHandler([]) }
        if routeTalkieWake(userInfo) { return completionHandler([]) }
        let convId = userInfo["conversationId"] as? String
        let messageId = userInfo["messageId"] as? String

        Task { @MainActor in
            PushNotificationManager.shared.noteMessageActivity(userInfo: userInfo)
            // #10507 — « affichée » au premier plan.
            if let displayed = SocialNotificationEvents.event(.displayed, userInfo: userInfo) {
                SocialEventsV2Reporter.shared.emit(displayed)
            }

            // Trigger real-time sync for foreground notifications so the DB
            // and cache stay fresh even when the socket is lagging or the
            // push arrived via a different path.
            if let convId {
                await withTaskGroup(of: Void.self) { group in
                    group.addTask {
                        // Foreground banner = a message just landed; force the
                        // fetch past the cache TTL so the open (or about-to-
                        // open) conversation reflects it even if the socket
                        // lagged or the push arrived via a different path.
                        await ConversationSyncEngine.shared.ensureMessages(for: convId, force: true)
                    }
                    group.addTask {
                        await PushDeliveryReceiptService.shared.ack(
                            conversationId: convId,
                            messageId: messageId
                        )
                    }
                }
                // #8358 — au premier plan, la photo synchronisée rejoint l'album tout de suite.
                PushedMediaAutoSaveQueue.shared.notePush(conversationId: convId, messageId: messageId)
                await PushedMediaAutoSaveQueue.shared.drain()
            }
        }
        let type = userInfo["type"] as? String ?? "unknown"
        let conversationId = userInfo["conversationId"] as? String
        let postId = userInfo["postId"] as? String

        let socketConnected = MessageSocketManager.shared.isConnected
        logger.info("Foreground notification: type=\(type) conversation=\(conversationId ?? "-") postId=\(postId ?? "-") socketConnected=\(socketConnected)")

        // Socket vivant → le toast in-app (gaté par les préférences) prend le
        // relais, pas de bannière native. Socket down → bannière système
        // UNIQUEMENT si les préférences l'autorisent (master push, DND, toggle
        // par catégorie), son/badge gatés par « Sons »/« Badges ».
        let options = NotificationPresentationResolver.options(
            socketConnected: socketConnected,
            prefs: UserPreferencesManager.shared.notification,
            rawType: userInfo["type"] as? String,
            conversationType: userInfo["conversationType"] as? String,
            conversationId: conversationId,
            // iPad multi-fenêtre : une conversation affichée dans N'IMPORTE
            // QUELLE fenêtre tait sa bannière, pas seulement la plus récente.
            activeConversationId: conversationId.flatMap {
                NotificationToastManager.shared.isConversationOpen($0) ? $0 : nil
            } ?? MessageSocketManager.shared.activeConversationId
        )

        // Un push de REMPLACEMENT (édition, réaction changée) annule la bannière d'avant AVANT
        // que la version d'après soit présentée — même règle que la NSE, pour
        // le cas où elle n'a pas tourné (expirée, push non mutable).
        guard let replacement = NotificationReplacement(userInfo: userInfo) else {
            completionHandler(options)
            return
        }
        Task { @MainActor in
            await NotificationActionHandler.removeDeliveredNotificationsAwaiting(
                matching: { replacement.covers($0) }
            )
            completionHandler(options)
        }
    }

    /// Called when the user interacts with a notification (tap, action button, etc.).
    ///
    /// R1 — the actual work lives in `NotificationActionHandler` (injectable,
    /// unit-tested). The handler wraps itself in a `beginBackgroundTask` and
    /// `completionHandler()` fires AFTER the awaited work — previously it was
    /// called synchronously while the work ran in a detached Task, letting
    /// iOS suspend the process mid-send on background cold-launch.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let userInfo = response.notification.request.content.userInfo
        let actionIdentifier = response.actionIdentifier
        let replyText = (response as? UNTextInputNotificationResponse)?.userText
        logger.info("Notification response: action=\(actionIdentifier)")
        // « Arrêter » ne refait pas sonner le Bring qu'il arrête : le routage de la sonnerie est sauté.
        if actionIdentifier != UNNotificationDismissActionIdentifier,
           actionIdentifier != MeeshyNotificationAction.stopBring.rawValue {
            _ = routeBringPush(userInfo)
            _ = routeTalkieWake(userInfo)
        }

        Task { @MainActor in
            // #10507 — « ouverte », ou « écartée » sur une catégorie qui le déclare.
            let action: SocialNotificationEvent.Action = actionIdentifier == UNNotificationDismissActionIdentifier ? .dismissed : .opened
            if let event = SocialNotificationEvents.event(action, userInfo: userInfo) {
                SocialEventsV2Reporter.shared.emit(event)
            }
            await NotificationActionHandler.shared.handle(
                actionIdentifier: actionIdentifier,
                userInfo: userInfo,
                replyText: replyText
            )
            completionHandler()
        }
    }
}



extension AppDelegate {
    /// #13936 — le push `bring` / `bring_stopped` va au centre du Bring, jamais en bannière : au premier plan il ne
    /// fait pas DEUX sonneries (dédoublonné avec `bring:ring`), et toucher sa bannière ouvre l'écran d'où UN geste
    /// l'arrête partout. Rend `false` pour tout autre push. Les valeurs sont ramenées `Sendable` avant le saut.
    fileprivate func routeBringPush(_ userInfo: [AnyHashable: Any]) -> Bool {
        guard BringCenter.handlesPush(userInfo) else { return false }
        let ring = BringRing(push: userInfo)
        let stopped = BringStopped(push: userInfo)
        let name = userInfo["fromName"] as? String
        let avatarURL = userInfo["fromAvatar"] as? String
        Task { @MainActor in
            BringCenter.shared.receive(push: ring, stopped: stopped, name: name, avatarURL: avatarURL)
        }
        return true
    }
}

extension AppDelegate {
    /// #17143 — le réveil d'un talkie (`talkie_incoming`) : au premier plan comme au toucher de la notification, l'app
    /// rejoint la prise de parole (`talkie:join`) et la passerelle rejoue la voix, que `TalkieCenter` lit. Au premier
    /// plan, aucune bannière : la voix sort déjà. Rend `false` pour tout autre push.
    fileprivate func routeTalkieWake(_ userInfo: [AnyHashable: Any]) -> Bool {
        guard let push = TalkieWakePush(userInfo: userInfo) else { return false }
        Task { @MainActor in TalkieWakeJoiner.shared.wake(push) }
        return true
    }
}
