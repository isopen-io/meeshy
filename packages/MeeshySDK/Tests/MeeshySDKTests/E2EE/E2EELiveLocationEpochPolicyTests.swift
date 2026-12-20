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

    /// #25002 : la `seq` d'une époque plus récente dépasse toute `seq` d'une plus ancienne, et reste un entier sûr du
    /// contrat partagé. Mutation qui le fait tomber : un écart d'époque sous `maxIterations` (deux époques se recouvrent).
    @Test func theSequenceOfANewerEpoch_exceedsEverySequenceOfAnOlderOne_andStaysASafeInteger() {
        #expect(Int64(Policy.maxIterations) < Policy.sequenceStride)
        #expect(Policy.sequence(epoch: 0, sealedPoints: 0) == 0)
        #expect(Policy.sequence(epoch: 1, sealedPoints: 0) == Policy.sequenceStride)
        let lastOfSeven = Policy.sequence(epoch: 7, sealedPoints: Policy.maxIterations - 1) ?? .max
        let firstOfEight = Policy.sequence(epoch: 8, sealedPoints: 0) ?? .min
        #expect(lastOfSeven < firstOfEight)
        let highest = Policy.sequence(epoch: .max, sealedPoints: Int(Policy.sequenceStride) - 1) ?? -1
        #expect((0...E2EELiveLocationContract.maxSafeInteger).contains(highest))
        #expect(Policy.sequence(epoch: 0, sealedPoints: Int(Policy.sequenceStride)) == nil)
        #expect(Policy.sequence(epoch: 0, sealedPoints: -1) == nil)
    }

    /// #25003 (constat R5) : le délai entre deux tentatives de distribution part de 2 s, double à chaque échec, plafonne à
    /// 64 s et ne se prolonge pas quand l'horloge recule. Réécrit pour #25097 : aucun succès ne le remet à zéro ; il se
    /// relâche d'un palier par 64 s sans échec, et une horloge qui recule ne relâche rien. Mutations qui le font tomber :
    /// un délai qui ne se relâche jamais, ou qui se relâche en entier d'un coup.
    @Test func theDistributionBackoff_doublesFromTwoSeconds_capsAtSixtyFour_andRelaxesOneStepPerSixtyFourSeconds() {
        var backoff = E2EELiveLocationDistributionBackoff()
        #expect(backoff.allowsAttempt(at: Self.start))
        var delays: [Int64] = []
        for _ in 0..<8 {
            backoff.failed(at: Self.start)
            delays.append(backoff.delayMs)
        }
        #expect(delays == [2_000, 4_000, 8_000, 16_000, 32_000, 64_000, 64_000, 64_000])
        #expect(!backoff.allowsAttempt(at: Self.start + 63_999))
        #expect(backoff.allowsAttempt(at: Self.start + 64_000))
        #expect(backoff.allowsAttempt(at: Self.start - 1), "une horloge qui recule ne prolonge pas l'attente")
        let step = E2EELiveLocationDistributionBackoff.maxDelayMs
        #expect(backoff.relaxed(at: Self.start + step - 1) == 6)
        #expect(backoff.relaxed(at: Self.start + 2 * step - 1) == 5)
        #expect(backoff.relaxed(at: Self.start - step) == 6, "une horloge qui recule ne relâche rien")
        backoff.failed(at: Self.start + 4 * step)
        #expect(backoff.delayMs == 8_000, "quatre paliers relâchés, puis un échec : le troisième palier")
        backoff.failed(at: Self.start + 4 * step + 1_000)
        #expect(backoff.delayMs == 16_000)
        backoff.failed(at: Self.start + 20 * step)
        #expect(backoff.delayMs == 2_000, "après assez de temps sans échec, le délai repart du premier palier")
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

    /// #25041 (constat F4) : une clé qui arrive sous toutes les époques gardées n'a aucune plus ancienne à protéger ; les
    /// plus basses des gardées partent, et la borne est dure. Mutation qui le fait tomber : une clé plus basse que toutes
    /// qui n'évince rien.
    @Test func aKeyArrivingBelowEveryKeptEpoch_evictsTheLowestKept_soTheBoundIsHard() {
        #expect(Policy.evictedOnArrival([10, 11], arrivingFirst: true, room: 2) == [Int]())
        #expect(Policy.evictedOnArrival([10, 11, 12], arrivingFirst: true, room: 2) == [10])
        #expect(Policy.evictedOnArrival([10, 11, 12, 13], arrivingFirst: true, room: 2) == [10, 11])
        #expect(Policy.evictedOnArrival([0, 1, 2], arrivingFirst: false, room: 2) == [1])
        #expect(Policy.evictedOnArrival([0, 1], arrivingFirst: true, room: 0) == [0, 1])
    }
}
