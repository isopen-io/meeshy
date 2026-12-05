import Foundation
import MeeshySDK
import MeeshyUI
import UserNotifications

/// Le push « a besoin de toi » d'un Sang (#18749). La passerelle le compose ET le traduit — « {nom} a besoin de toi » /
/// « Ouvre Meeshy » — sous la catégorie `MEESHY_CIRCLE_SIGNAL`, sans aucun mot de santé ; la levée
/// (`circle_signal_cleared`) arrive sous le même `collapseId` et le même fil, et remplace la bannière. Le client ne
/// compose JAMAIS de notification à lui : il route, il ne rédige pas.
nonisolated struct CircleSignalPush: Equatable, Sendable {
    enum Kind: Equatable, Sendable {
        case declared
        case cleared
    }

    let kind: Kind
    let userId: String

    /// Le signal (ou sa levée) que porte un push, `nil` pour tout autre push ou sans personne nommée.
    init?(userInfo: [AnyHashable: Any]) {
        guard let userId = userInfo["userId"] as? String, !userId.isEmpty else { return nil }
        switch userInfo["type"] as? String {
        case UnwellContract.circleSignalPushType: kind = .declared
        case UnwellContract.circleSignalClearedPushType: kind = .cleared
        default: return nil
        }
        self.userId = userId
    }
}

/// La catégorie du signal : aucune action — on répond en ouvrant la conversation —, et l'aperçu masqué ne dit rien de
/// plus qu'« un proche a besoin de toi ».
enum CircleSignalNotificationCategory {
    static func category(bundle: Bundle) -> UNNotificationCategory {
        UNNotificationCategory(
            identifier: UnwellContract.circleSignalCategory,
            actions: [],
            intentIdentifiers: [],
            hiddenPreviewsBodyPlaceholder: UnwellWording.hiddenPreviewPlaceholder(bundle: bundle),
            options: []
        )
    }
}

extension UnwellCenter {

    /// Le signal reçu app OUVERTE : la levée retire TOUJOURS l'état de la personne nommée et les bannières déjà
    /// délivrées de son fil ; avec la socket accrochée, ni le signal ni la levée ne font de bannière — `unwell:declared`
    /// et `unwell:cleared` ont déjà parlé, par l'en-tête et la SyncPill. Socket absente, la bannière part.
    nonisolated static func routesForegroundPush(_ content: UNNotificationContent) -> Bool {
        guard let push = CircleSignalPush(userInfo: content.userInfo) else { return false }
        if push.kind == .cleared {
            Task { @MainActor in shared.receivePushedClearing(userId: push.userId) }
            removeDelivered(thread: content.threadIdentifier)
        }
        return MessageSocketManager.shared.isConnected
    }

    /// Les bannières déjà délivrées du même fil (opaque, `cs-…`) : la levée ne laisse pas un signal périmé au centre de
    /// notifications.
    private nonisolated static func removeDelivered(thread: String) {
        guard !thread.isEmpty else { return }
        UNUserNotificationCenter.current().getDeliveredNotifications { delivered in
            let stale = delivered.filter { $0.request.content.threadIdentifier == thread }.map(\.request.identifier)
            guard !stale.isEmpty else { return }
            UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: stale)
        }
    }
}

/// Le toucher d'un signal : la conversation DIRECTE avec la personne — celle déjà chargée, sinon celle que la
/// passerelle connaît —, et sa fiche quand il n'y en a aucune. Jamais une conversation créée d'office, jamais un tap
/// muet. La même décision sert l'iPhone et l'iPad.
enum CircleSignalPushTap {

    nonisolated static func userId(of payload: NotificationPayload) -> String? {
        guard payload.type == UnwellContract.circleSignalPushType || payload.type == UnwellContract.circleSignalClearedPushType,
              let userId = payload.userId, !userId.isEmpty else { return nil }
        return userId
    }

    @MainActor
    static func open(
        userId: String,
        loaded: (String) -> MeeshyConversation?,
        existing: (String) async -> MeeshyConversation?,
        openConversation: (MeeshyConversation) -> Void,
        openProfile: (String) -> Void
    ) async {
        if let conversation = loaded(userId) { return openConversation(conversation) }
        if let conversation = await existing(userId) { return openConversation(conversation) }
        openProfile(userId)
    }

    /// Le câblage de production, partagé par les deux racines.
    @MainActor
    static func open(_ payload: NotificationPayload, conversations: [MeeshyConversation], router: Router,
                     openConversation: @escaping (MeeshyConversation) -> Void) -> Bool {
        guard let userId = userId(of: payload) else { return false }
        Task { @MainActor in
            await open(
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
