import Foundation

// MARK: - Ce que la pastille du bouton Amis porte (#21586, #21604)
//
// MIROIR de `friendsAttention` (`packages/shared/utils/friends-attention.ts`) et de `FriendsAttention` Android
// (`apps/android/core/model/.../game/FriendsAttention.kt`), rejoués sur les mêmes cas.
//
// Un chiffre pour ce qui attend dans la vue Amis (demandes, invitation en duo, nouveaux amis suggérés #26118), une flamme sans chiffre pour le jeu entre amis. Le
// client ne recalcule AUCUNE règle : le compte des demandes vient du cache des relations (une montée de cercle
// proposée est une demande, elle y est déjà), le duo vient du bloc `game` servi par la passerelle. « Jeu masqué »
// retire le duo, jamais les demandes. Aucun bloc (cache vide, ancien serveur) : les demandes seules.

public struct FriendsAttention: Equatable, Sendable {
    /// Les demandes reçues qui attendent une réponse.
    public let requests: Int
    /// Une invitation en duo attend MA réponse.
    public let duoInvitation: Bool
    /// Un duo est en cours et ma part reste à faire.
    public let play: Bool
    /// Les personnes proposées depuis la dernière ouverture de la vue Amis (#26118).
    public let newSuggestions: Int

    public static let none = FriendsAttention(requests: 0, duoInvitation: false, play: false)

    public init(requests: Int, duoInvitation: Bool, play: Bool, newSuggestions: Int = 0) {
        self.requests = requests
        self.duoInvitation = duoInvitation
        self.play = play
        self.newSuggestions = max(0, newSuggestions)
    }

    /// La loi, sur la seule part du bloc `duo` qu'elle lit.
    public init(pendingRequests: Int, status: DuoBlockStatus, role: DuoActor?, mineDone: Bool?, newSuggestions: Int = 0) {
        self.requests = max(0, pendingRequests)
        self.duoInvitation = status == .invited && role == .invitee
        self.play = status == .active && mineDone == false
        self.newSuggestions = max(0, newSuggestions)
    }

    public static func of(pendingRequests: Int, duo: GameDuoBlock?, gameHidden: Bool, newSuggestions: Int = 0) -> FriendsAttention {
        guard !gameHidden, let duo else {
            return FriendsAttention(requests: max(0, pendingRequests), duoInvitation: false, play: false, newSuggestions: newSuggestions)
        }
        return FriendsAttention(pendingRequests: pendingRequests, status: duo.status, role: duo.role,
                                mineDone: duo.progress?.mineDone, newSuggestions: newSuggestions)
    }

    /// Le chiffre de la pastille : ce qui attend dans la vue Amis. La flamme ne s'y ajoute jamais.
    public var count: Int { requests + (duoInvitation ? 1 : 0) + newSuggestions }

    /// Le jour (`AAAA-MM-JJ`) de la proposition la plus récente de la file — ce que l'ouverture de la vue Amis retient.
    public static func newestSuggestionDay(_ suggestions: [FriendSuggestion]) -> String? {
        suggestions.compactMap(\.suggestedOn).max()
    }

    /// Combien de personnes ont été proposées depuis `seenDay`. Vue Amis jamais ouverte : seules les plus récentes
    /// comptent, pour qu'une file déjà longue ne s'annonce pas d'un bloc. Une personne sans jour ne s'annonce pas.
    public static func newSuggestionCount(_ suggestions: [FriendSuggestion], seenDay: String?) -> Int {
        let days = suggestions.compactMap(\.suggestedOn)
        guard let seenDay else {
            let newest = days.max()
            return days.filter { $0 == newest }.count
        }
        return days.filter { $0 > seenDay }.count
    }
}
