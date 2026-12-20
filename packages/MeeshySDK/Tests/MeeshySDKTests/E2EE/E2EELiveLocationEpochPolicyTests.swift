import Foundation
import Testing
@testable import MeeshyE2EE

/// **La politique d'époques de la position en direct chiffrée (#24660, lot 3b-2)** : sous quelle Sender Key sceller le
/// point suivant. Une époque vit 60 min ou 3 600 points ; la suivante part 2 min (ou 240 points) avant la bascule ; un
/// changement de membres fait tourner tout de suite.
@Suite("Politique d'époques de la position en direct chiffrée")
struct E2EELiveLocationEpochPolicyTests {
    private typealias Policy = E2EELiveLocationEpochPolicy

    private static let start: Int64 = 1_790_000_000_000

    private func usage(epoch: UInt32 = 0, at distributedAt: Int64 = start, points: Int = 0) -> E2EELiveLocationEpochUsage {
        E2EELiveLocationEpochUsage(epoch: epoch, distributedAt: distributedAt, sealedPoints: points)
    }

    @Test func theFirstPoint_distributesAKey() {
        #expect(Policy.decide(current: nil, next: nil, membersChanged: false, now: Self.start) == .rotate(.firstPoint))
    }

    @Test func aFreshEpoch_seals() {
        let now = Self.start + 10 * 60_000
        #expect(Policy.decide(current: usage(points: 50), next: nil, membersChanged: false, now: now) == .seal)
    }

    @Test func aMembershipChange_rotatesAtOnce_evenWithANextEpochAlreadyDistributed() {
        let decision = Policy.decide(
            current: usage(points: 3), next: usage(epoch: 1, at: Self.start + 1_000), membersChanged: true, now: Self.start + 2_000
        )
        #expect(decision == .rotate(.membersChanged))
    }

    @Test func twoMinutesBeforeTheHour_theNextKeyLeaves_andTheCurrentOneStillSeals() {
        let justBefore = Self.start + Policy.maxAgeMs - Policy.leadMs - 1
        let lead = Self.start + Policy.maxAgeMs - Policy.leadMs
        #expect(Policy.decide(current: usage(), next: nil, membersChanged: false, now: justBefore) == .seal)
        #expect(Policy.decide(current: usage(), next: nil, membersChanged: false, now: lead) == .distributeNext)
    }

    @Test func nearTheIterationCeiling_theNextKeyLeaves() {
        let points = Policy.maxIterations - Policy.leadIterations
        #expect(Policy.decide(current: usage(points: points - 1), next: nil, membersChanged: false, now: Self.start) == .seal)
        #expect(Policy.decide(current: usage(points: points), next: nil, membersChanged: false, now: Self.start) == .distributeNext)
    }

    @Test func aNextKeyAlreadyDistributed_isNotDistributedTwice() {
        let lead = Self.start + Policy.maxAgeMs - Policy.leadMs
        let next = usage(epoch: 1, at: lead)
        #expect(Policy.decide(current: usage(), next: next, membersChanged: false, now: lead + 1_000) == .seal)
    }

    @Test func anHourOld_promotesTheNextKey_orRotatesWithoutOne() {
        let hour = Self.start + Policy.maxAgeMs
        let next = usage(epoch: 1, at: hour - Policy.leadMs)
        #expect(Policy.decide(current: usage(), next: next, membersChanged: false, now: hour) == .promoteNext)
        #expect(Policy.decide(current: usage(), next: nil, membersChanged: false, now: hour) == .rotate(.aged))
    }

    @Test func theIterationCeiling_promotesTheNextKey_orRotatesWithoutOne() {
        let spent = usage(points: Policy.maxIterations)
        #expect(Policy.decide(current: spent, next: usage(epoch: 1), membersChanged: false, now: Self.start) == .promoteNext)
        #expect(Policy.decide(current: spent, next: nil, membersChanged: false, now: Self.start) == .rotate(.exhausted))
    }

    @Test func aClockThatWentBack_neverExtendsAnEpoch() {
        #expect(Policy.decide(current: usage(), next: nil, membersChanged: false, now: Self.start - 1) == .rotate(.aged))
    }

    @Test func anEpochStaysFarBelowTheForwardJumpCeilingOfLibsignal() {
        #expect(Policy.maxIterations * 2 < 25_000)
        #expect(Policy.leadMs < Policy.maxAgeMs)
        #expect(Policy.leadIterations < Policy.maxIterations)
    }

    /// #25000 : au-delà de la borne, la plus ancienne (celle que l'auteur scelle encore) et la plus récente restent ;
    /// celles du milieu partent d'abord. Mutation qui le fait tomber : l'éviction des plus anciennes.
    @Test func onOverflow_theOldestStays_andTheOnesInTheMiddleLeaveFirst() {
        #expect(Policy.evictedOnOverflow([0, 1], room: 2) == [Int]())
        #expect(Policy.evictedOnOverflow([0, 1, 2], room: 2) == [1])
        #expect(Policy.evictedOnOverflow([0, 1, 2, 3], room: 2) == [1, 2])
        #expect(Policy.evictedOnOverflow([0, 1, 2], room: 1) == [1, 2])
        #expect(Policy.evictedOnOverflow([0, 1], room: 0) == [0, 1])
        #expect(Policy.receiverEpochsKept == 3)
    }
}
