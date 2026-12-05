import Foundation

// MARK: - Ce que la pastille du bouton Amis porte (#21586, #21604)
//
// MIROIR de `friendsAttention` (`packages/shared/utils/friends-attention.ts`) et de `FriendsAttention` Android
// (`apps/android/core/model/.../game/FriendsAttention.kt`), rejoués sur les mêmes cas.
//
// Un chiffre pour ce qui attend une réponse dans la vue Amis, une flamme sans chiffre pour le jeu entre amis. Le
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

    public static let none = FriendsAttention(requests: 0, duoInvitation: false, play: false)

    public init(requests: Int, duoInvitation: Bool, play: Bool) {
        self.requests = requests
        self.duoInvitation = duoInvitation
        self.play = play
    }

    /// La loi, sur la seule part du bloc `duo` qu'elle lit.
    public init(pendingRequests: Int, status: DuoBlockStatus, role: DuoActor?, mineDone: Bool?) {
        self.requests = max(0, pendingRequests)
        self.duoInvitation = status == .invited && role == .invitee
        self.play = status == .active && mineDone == false
    }

    public static func of(pendingRequests: Int, duo: GameDuoBlock?, gameHidden: Bool) -> FriendsAttention {
        guard !gameHidden, let duo else {
            return FriendsAttention(requests: max(0, pendingRequests), duoInvitation: false, play: false)
        }
        return FriendsAttention(pendingRequests: pendingRequests, status: duo.status, role: duo.role,
                                mineDone: duo.progress?.mineDone)
    }

    /// Le chiffre de la pastille : ce qui attend une réponse. La flamme ne s'y ajoute jamais.
    public var count: Int { requests + (duoInvitation ? 1 : 0) }
}
