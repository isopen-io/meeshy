import Foundation
import MeeshySDK
import MeeshyUI
import UserNotifications

/// Le push « Awa est dispo pour un appel » (#18743). La passerelle le compose ET le traduit, sous la catégorie
/// `MEESHY_CALL_AVAILABILITY` ; la fin à la main (`call_availability_ended`) arrive sous le même `collapseId` et le même
/// fil, et remplace la bannière. Le client ne compose JAMAIS de notification à lui : il route, il ne rédige pas.
nonisolated struct CallAvailabilityPush: Equatable, Sendable {
    enum Kind: Equatable, Sendable {
        case available
        case ended
    }

    let kind: Kind
    let userId: String

    /// La pose (ou sa fin) que porte un push, `nil` pour tout autre push ou sans personne nommée.
    init?(userInfo: [AnyHashable: Any]) {
        guard let userId = userInfo["userId"] as? String, !userId.isEmpty else { return nil }
        switch userInfo["type"] as? String {
        case CallAvailabilityContract.pushType: kind = .available
        case CallAvailabilityContract.endedPushType: kind = .ended
        default: return nil
        }
        self.userId = userId
    }
}

/// La catégorie de la pose : aucune action — on appelle depuis la conversation qu'elle ouvre.
enum CallAvailabilityNotificationCategory {
    static func category(bundle: Bundle) -> UNNotificationCategory {
        UNNotificationCategory(
            identifier: CallAvailabilityContract.category,
            actions: [],
            intentIdentifiers: [],
            hiddenPreviewsBodyPlaceholder: CallAvailabilityWording.hiddenPreviewPlaceholder(bundle: bundle),
            options: []
        )
    }
}

extension CallAvailabilityCenter {

    /// Le push reçu app OUVERTE : la fin retire TOUJOURS le statut de la personne nommée et les bannières déjà délivrées
    /// de son fil ; avec la socket accrochée, ni la pose ni la fin ne font de bannière — `call-availability:updated` et
    /// `call-availability:cleared` ont déjà parlé, par l'en-tête et la SyncPill. Socket absente, la bannière part.
    nonisolated static func routesForegroundPush(_ content: UNNotificationContent) -> Bool {
        guard let push = CallAvailabilityPush(userInfo: content.userInfo) else { return false }
        if push.kind == .ended {
            Task { @MainActor in shared.receivePushedEnd(userId: push.userId) }
            removeDelivered(thread: content.threadIdentifier)
        }
        return MessageSocketManager.shared.isConnected
    }

    /// Les bannières déjà délivrées du même fil : la fin ne laisse pas une pose périmée au centre de notifications.
    private nonisolated static func removeDelivered(thread: String) {
        guard !thread.isEmpty else { return }
        UNUserNotificationCenter.current().getDeliveredNotifications { delivered in
            let stale = delivered.filter { $0.request.content.threadIdentifier == thread }.map(\.request.identifier)
            guard !stale.isEmpty else { return }
            UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: stale)
        }
    }
}

/// Le toucher d'une pose : la conversation DIRECTE avec la personne, sa fiche quand il n'y en a aucune — la décision
/// de `CircleSignalPushTap`, réutilisée telle quelle. La même décision sert l'iPhone et l'iPad.
enum CallAvailabilityPushTap {

    nonisolated static func userId(of payload: NotificationPayload) -> String? {
        guard payload.type == CallAvailabilityContract.pushType || payload.type == CallAvailabilityContract.endedPushType,
              let userId = payload.userId, !userId.isEmpty else { return nil }
        return userId
    }

    /// Le câblage de production, partagé par les deux racines.
    @MainActor
    static func open(_ payload: NotificationPayload, conversations: [MeeshyConversation], router: Router,
                     openConversation: @escaping (MeeshyConversation) -> Void) -> Bool {
        guard let userId = userId(of: payload) else { return false }
        Task { @MainActor in
            await CircleSignalPushTap.open(
                userId: userId,
                loaded: { DirectConversationResolver.loaded(with: $0, in: conversations) },
                existing: { userId in
                    let viewer = AuthManager.shared.currentUser?.id ?? ""
                    return (try? await DirectConversationResolver.existing(with: userId))?.toConversation(currentUserId: viewer)
                },
                openConversation: openConversation,
                openProfile: { router.deepLinkProfileUser = ProfileSheetUser(userId: $0, username: $0) }
            )
        }
        return true
    }
}
