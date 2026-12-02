import Foundation

/// **Le compte qu'un push vise, vu de l'extension de notification** (#21308).
///
/// Un iPhone qui tient des comptes sur deux serveurs reçoit les pushs du compte
/// qui n'est pas actif (#21300) : la charge le nomme (`recipientUserId`). Ce que
/// l'extension fait AU NOM d'un compte — l'accusé de réception, la bulle
/// pré-enregistrée — part donc au nom du compte visé :
///
/// - le compte actif, ou une charge qui ne nomme personne (passerelle antérieure
///   à #21300) : le jeton actif, l'origine de confiance, la base active ;
/// - un autre compte enregistré qui GARDE sa session : SON jeton, vers SON
///   serveur (`SavedAccount.serverOrigin`, qui a émis ce jeton), dans SA base ;
/// - tout autre cas : personne. Un jeton ne part jamais vers un serveur qui ne
///   l'a pas émis, et le message d'un compte ne s'écrit jamais chez un autre.
///
/// Pur : les lectures du trousseau et de l'App Group sont passées en fermetures,
/// appelées seulement quand le push vise un autre compte que l'actif.
nonisolated enum NSEPushAddressee: Equatable {
    case activeAccount
    case keptAccount(userId: String, serverOrigin: String)
    case unreachable

    /// Le compte au nom duquel l'extension écrit : son jeton, son serveur, sa base.
    struct Owner: Equatable {
        let userId: String
        let serverOrigin: String
    }

    /// Les clés sous lesquelles une charge nomme son destinataire — les mêmes
    /// que l'app lit au toucher (`NotificationReplyFailure.recipientKeys`).
    static let recipientKeys = ["recipientId", "recipientUserId"]

    static func recipient(of userInfo: [AnyHashable: Any]) -> String? {
        recipientKeys.lazy
            .compactMap { userInfo[$0] as? String }
            .compactMap(identity).first
    }

    static func resolve(
        userInfo: [AnyHashable: Any],
        activeUserId: String?,
        savedAccountOrigin: (String) -> String?,
        hasKeptSession: (String) -> Bool,
        isTrustedOrigin: (String) -> Bool
    ) -> NSEPushAddressee {
        guard let recipient = recipient(of: userInfo), recipient != identity(activeUserId) else {
            return .activeAccount
        }
        guard let origin = savedAccountOrigin(recipient),
              isTrustedOrigin(origin),
              hasKeptSession(recipient) else { return .unreachable }
        return .keptAccount(userId: recipient, serverOrigin: origin)
    }

    func owner(activeUserId: String?, activeOrigin: String) -> Owner? {
        switch self {
        case .activeAccount:
            return Self.identity(activeUserId).map { Owner(userId: $0, serverOrigin: activeOrigin) }
        case .keptAccount(let userId, let serverOrigin):
            return Owner(userId: userId, serverOrigin: serverOrigin)
        case .unreachable:
            return nil
        }
    }

    /// La liste des comptes telle que l'app la garde dans le trousseau partagé
    /// (`meeshy_saved_accounts`) : identifiant → serveur émetteur. Une entrée
    /// sans origine (écrite avant #21244, que l'app réécrit à sa lecture) n'en
    /// reçoit aucune ici : l'extension ne devine pas un serveur.
    static func savedAccountOrigins(fromKeychainJSON json: String?) -> [String: String] {
        guard let data = json?.data(using: .utf8),
              let entries = try? JSONDecoder().decode([SavedAccountEntry].self, from: data) else { return [:] }
        return entries.reduce(into: [:]) { origins, entry in
            guard let id = identity(entry.id), let origin = entry.serverOrigin else { return }
            origins[id] = origin
        }
    }

    private struct SavedAccountEntry: Decodable {
        let id: String
        let serverOrigin: String?
    }

    private static func identity(_ raw: String?) -> String? {
        guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
        return trimmed
    }
}
