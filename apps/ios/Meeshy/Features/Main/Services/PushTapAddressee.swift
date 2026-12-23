import Foundation
import MeeshySDK

/// Le compte qu'un toucher de bannière vise (#18911, ios-systeme-6) : celui que
/// l'appareil désigne au moment du toucher, jamais déduit plus tard.
@MainActor
enum PushTapAddressee {
    /// `currentUser` est vide app tuée, avant la restauration de session : le
    /// compte actif tel que le trousseau le garde fait alors foi (`nil` après
    /// une déconnexion).
    static func currentUserId() -> String? {
        AuthManager.shared.currentUser?.id ?? AuthManager.shared.persistedActiveUserId
    }

    /// Le compte sous lequel la prochaine requête partirait : celui que le JETON désigne, sinon le compte actif.
    static func writingAccountId() -> String? {
        CommentPublisher.currentAccountId() ?? currentUserId()
    }

    /// `nil` sans compte, ou quand la charge nomme un AUTRE destinataire : la même
    /// loi que les actions de bannière, `NotificationReplyFailure.isAddressed`.
    /// Une charge qui ne nomme pas son destinataire (passerelle antérieure à
    /// #21300) : sous une session ouverte, c'est le compte actif qui fait foi.
    static func resolve(userInfo: [AnyHashable: Any], currentUserId: String?) -> String? {
        guard let userId = currentUserId,
              NotificationReplyFailure.isAddressed(to: userId, userInfo: userInfo) else { return nil }
        return userId
    }

    /// Le défaut d'ouverture d'un toucher : la charge publiée porte le compte
    /// désigné AU toucher. Une charge non marquée serait effacée par la porte.
    static func publishTap(
        _ userInfo: [AnyHashable: Any],
        currentUserId: String?,
        publish: (_ userInfo: [AnyHashable: Any], _ addressedTo: String?) -> Void
    ) {
        publish(userInfo, resolve(userInfo: userInfo, currentUserId: currentUserId))
    }

    /// La porte de consommation, montée par la racine : sans session, la charge
    /// attend (le démarrage à froid publie avant la restauration) ; sous une
    /// session, elle navigue si elle vise ce compte, et s'efface dans tous les cas.
    static func consume(
        _ payload: NotificationPayload?,
        isAuthenticated: Bool,
        currentUserId: String?,
        navigate: (NotificationPayload) -> Void,
        clear: () -> Void
    ) {
        guard let payload, isAuthenticated else { return }
        if PushTapConsumption.decide(payload: payload, currentUserId: currentUserId) == .navigate {
            navigate(payload)
        }
        clear()
    }
}

/// Le compte qu'un toucher de bannière OUVRE (#21300). Un iPhone
/// qui tient des comptes sur deux serveurs reçoit les pushs du compte qui n'est
/// pas actif : sa conversation n'existe pas dans la session ouverte.
enum PushTapAccountRoute: Equatable {
    /// Le compte actif, ou une charge qui ne nomme pas son destinataire.
    case activeAccount
    /// Un compte enregistré qui garde sa session : on y passe, sans mot de passe.
    case keptAccount(id: String)
    /// Un compte enregistré sans session : sa connexion, jamais sa conversation ailleurs.
    case signedOutAccount(id: String)
    /// Un compte que l'appareil ne connaît pas : rien d'autre que l'app.
    case unknownAccount

    static func recipient(of userInfo: [AnyHashable: Any]) -> String? {
        NotificationReplyFailure.recipientKeys.lazy
            .compactMap { userInfo[$0] as? String }
            .compactMap(CommentOwnership.identity).first
    }

    static func resolve(
        recipient: String?,
        activeUserId: String?,
        savedAccountIds: [String],
        hasPreservedSession: (String) -> Bool
    ) -> PushTapAccountRoute {
        guard let recipient, recipient != CommentOwnership.identity(activeUserId) else { return .activeAccount }
        guard savedAccountIds.contains(recipient) else { return .unknownAccount }
        return hasPreservedSession(recipient) ? .keptAccount(id: recipient) : .signedOutAccount(id: recipient)
    }
}

/// Le toucher d'une bannière, compte compris : la permutation passe par le MÊME
/// chemin que le sélecteur de comptes (environnement du compte appliqué, aucun
/// mot de passe), et la charge n'est publiée qu'APRÈS, marquée de ce compte.
@MainActor
struct PushTapAccountSwitch {
    let activeUserId: @MainActor () -> String?
    let savedAccountIds: @MainActor () -> [String]
    let hasPreservedSession: @MainActor (String) -> Bool
    let switchAccount: @MainActor (String) async -> Bool
    let presentSignIn: @MainActor (String) async -> Void
    let publish: @MainActor (_ userInfo: [AnyHashable: Any], _ addressedTo: String?) -> Void

    /// La tâche de permutation ou de connexion, `nil` quand tout est déjà fait.
    @discardableResult
    func open(_ userInfo: [AnyHashable: Any]) -> Task<Void, Never>? {
        let active = activeUserId()
        let route = PushTapAccountRoute.resolve(
            recipient: PushTapAccountRoute.recipient(of: userInfo), activeUserId: active,
            savedAccountIds: savedAccountIds(), hasPreservedSession: hasPreservedSession)
        switch route {
        case .activeAccount:
            PushTapAddressee.publishTap(userInfo, currentUserId: active, publish: publish)
            return nil
        case .keptAccount(let id):
            return Task {
                guard await switchAccount(id) else { return }
                publish(userInfo, id)
            }
        case .signedOutAccount(let id):
            return Task { await presentSignIn(id) }
        case .unknownAccount:
            return nil
        }
    }

    static var live: PushTapAccountSwitch {
        PushTapAccountSwitch(
            activeUserId: { PushTapAddressee.currentUserId() },
            savedAccountIds: { AuthManager.shared.savedAccounts.map(\.id) },
            hasPreservedSession: { AuthManager.shared.hasPreservedSession(for: $0) },
            switchAccount: { await AuthManager.shared.switchAccount(to: $0) },
            presentSignIn: { id in
                LoginAccountHandoff.shared.hold(.account(id: id))
                await AuthManager.shared.suspendActiveSession()
            },
            publish: { userInfo, userId in
                PushNotificationManager.shared.handleNotification(userInfo: userInfo, addressedTo: userId)
                // Le Bring d'un compte qu'on vient d'ouvrir y retrouve son écran, d'où il s'arrête et se répond.
                BringCenter.shared.receive(push: BringRing(push: userInfo, to: userId), stopped: nil,
                                           name: userInfo["fromName"] as? String, avatarURL: userInfo["fromAvatar"] as? String)
            }
        )
    }
}
