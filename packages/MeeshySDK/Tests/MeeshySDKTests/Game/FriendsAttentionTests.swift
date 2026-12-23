import Foundation
import Testing
@testable import MeeshySDK

/// Miroir des cas de `packages/shared/__tests__/friends/attention.test.ts` (#21586, #21604).
@Suite("Jeu Meeshy — ce que la pastille du bouton Amis porte")
struct FriendsAttentionTests {

    private func duo(_ status: DuoBlockStatus = .none, role: DuoActor? = nil, mineDone: Bool? = nil) -> GameDuoBlock {
        let progress = mineDone.map {
            GameDuoBlock.Progress(mine: 0, partner: 0, common: 0, mineDone: $0, partnerDone: false, bothDone: false)
        }
        return GameDuoBlock(unlocked: true, status: status, duoId: nil, weekKey: "2026-12-01", role: role,
                            partner: nil, mission: nil, progress: progress, reward: nil)
    }

    private func law(_ pending: Int, _ duo: GameDuoBlock?, hidden: Bool = false) -> FriendsAttention {
        FriendsAttention.of(pendingRequests: pending, duo: duo, gameHidden: hidden)
    }

    @Test("sans demande ni duo, rien à porter")
    func nothingToCarry() {
        #expect(law(0, duo()) == FriendsAttention.none)
        #expect(FriendsAttention.none.count == 0)
    }

    @Test("les demandes reçues se comptent telles quelles")
    func requestsCountAsServed() {
        let attention = law(3, duo())
        #expect(attention == FriendsAttention(requests: 3, duoInvitation: false, play: false))
        #expect(attention.count == 3)
    }

    @Test("une invitation en duo que JE dois accepter compte pour un, en plus des demandes")
    func duoInvitationAddsOne() {
        let attention = law(2, duo(.invited, role: .invitee))
        #expect(attention == FriendsAttention(requests: 2, duoInvitation: true, play: false))
        #expect(attention.count == 3)
    }

    @Test("l'invitation que j'ai envoyée n'attend pas ma réponse : elle ne compte pas")
    func sentInvitationStaysQuiet() {
        #expect(law(0, duo(.invited, role: .inviter)) == FriendsAttention.none)
    }

    @Test("un duo en cours dont ma part reste à faire se signale d'une flamme, sans chiffre")
    func activeDuoRaisesPlayWithoutCount() {
        let attention = law(0, duo(.active, role: .inviter, mineDone: false))
        #expect(attention == FriendsAttention(requests: 0, duoInvitation: false, play: true))
        #expect(attention.count == 0)
    }

    @Test("ma part faite ne se signale plus")
    func donePartStaysQuiet() {
        #expect(!law(0, duo(.active, role: .invitee, mineDone: true)).play)
    }

    @Test("un duo clos ne se signale plus", arguments: [DuoBlockStatus.completed, .abandoned, .expired])
    func closedDuoStaysQuiet(status: DuoBlockStatus) {
        #expect(law(0, duo(status, role: .invitee, mineDone: false)) == FriendsAttention.none)
    }

    @Test("« Jeu masqué » retire le duo, jamais les demandes")
    func hiddenGameKeepsRequestsOnly() {
        #expect(law(4, duo(.invited, role: .invitee), hidden: true) == FriendsAttention(requests: 4, duoInvitation: false, play: false))
        #expect(law(0, duo(.active, role: .invitee, mineDone: false), hidden: true) == FriendsAttention.none)
    }

    @Test("aucun bloc de duo (cache vide, ancien serveur) : les demandes seules")
    func missingDuoKeepsRequestsOnly() {
        #expect(law(1, nil) == FriendsAttention(requests: 1, duoInvitation: false, play: false))
    }

    @Test("un compte de demandes négatif ne produit jamais un chiffre faux")
    func negativeCountClampsToZero() {
        #expect(law(-2, duo()).requests == 0)
        #expect(law(-2, nil).requests == 0)
    }

    // MARK: - Les nouveaux amis suggérés (#26118)

    private func proposed(_ days: [String?]) -> [FriendSuggestion] {
        days.enumerated().map { FriendSuggestion(id: "u\($0.offset)", username: "u\($0.offset)", displayName: "", suggestedOn: $0.element) }
    }

    private static let queue: [String?] = ["2026-12-23", "2026-12-23", "2026-12-22", "2026-12-20", nil]

    @Test("ce qui a été proposé après le jour vu est nouveau", arguments: [("2026-12-20", 3), ("2026-12-22", 2), ("2026-12-23", 0)])
    func suggestionsAfterTheSeenDayAreNew(seenDay: String, expected: Int) {
        #expect(FriendsAttention.newSuggestionCount(proposed(Self.queue), seenDay: seenDay) == expected)
    }

    @Test("vue jamais ouverte : seules les plus récentes s'annoncent")
    func neverOpenedCountsTheNewestOnly() {
        #expect(FriendsAttention.newSuggestionCount(proposed(Self.queue), seenDay: nil) == 2)
        #expect(FriendsAttention.newestSuggestionDay(proposed(Self.queue)) == "2026-12-23")
    }

    @Test("un ancien serveur ne sert aucun jour : rien ne s'annonce")
    func undatedSuggestionsAreNeverNew() {
        #expect(FriendsAttention.newSuggestionCount(proposed([nil, nil]), seenDay: nil) == 0)
        #expect(FriendsAttention.newestSuggestionDay(proposed([nil])) == nil)
    }

    @Test("les nouveaux amis suggérés entrent dans le chiffre, jeu masqué ou non")
    func newSuggestionsCount() {
        let shown = FriendsAttention.of(pendingRequests: 1, duo: duo(.invited, role: .invitee), gameHidden: false, newSuggestions: 4)
        #expect(shown.count == 6)
        #expect(FriendsAttention.of(pendingRequests: 0, duo: nil, gameHidden: true, newSuggestions: 4).count == 4)
    }
}
