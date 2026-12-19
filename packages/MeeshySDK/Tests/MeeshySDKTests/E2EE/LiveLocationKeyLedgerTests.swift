import Foundation
import os
import XCTest
@testable import MeeshyE2EE

private enum Fixture {
    static let start: Int64 = 1_790_000_000_000
    static let hour: Int64 = 3_600_000
    static let conversation = "64f0c0ffee00000000000c01"
    static let alice = "64f0c0ffee0000000000aaaa"
    static let mallory = "64f0c0ffee0000000000bbbb"
    static let share = "q1w2e3r4t5y6u7i8o9p0AQ"
    static let otherShare = "a1b2c3d4e5f6g7h8i9j0kQ"
    static let first = "7d1f5a2c-3b4e-4c6d-9e8f-0a1b2c3d4e5f"
    static let second = "11111111-1111-4111-8111-111111111111"
    static let third = "22222222-2222-4222-8222-222222222222"
    static let fourth = "33333333-3333-4333-8333-333333333333"
    static let distribution =
        "MwoQfR9aLDtOTG2ejwobLD1OXxDhs5rdARgAIiD6KUiK1HYEfVW0VM0dUDIGrWGnRs2utVRQe9qBclKmciohBfYDzWTuPGHC7rovO94bveR/Y/F33ZI4vtVGCM7MJ0VR"
    static let window = E2EELiveLocationWindow(startedAt: start, expiresAt: start + hour)
}

/// **Le registre des partages de position en direct reçus (#24660, lot 3b-1).** Tout s'indexe par l'AUTEUR (compte,
/// appareil, conversation) : un membre qui connaît le `shareId` d'un autre et réutilise son `distributionId` ne touche
/// jamais le partage de l'autre. Horloge injectée ; la confrontation à la distribution est simulée, sauf au dernier
/// témoin qui désérialise la vraie distribution du vecteur `key`.
final class LiveLocationKeyLedgerTests: XCTestCase {

    // MARK: - Le banc

    private struct Bench {
        let clock: OSAllocatedUnfairLock<Int64>
        let ledger: LiveLocationKeyLedger

        var now: Int64 { clock.withLock { $0 } }

        func move(to instant: Int64) {
            clock.withLock { $0 = instant }
        }
    }

    private func makeBench(
        limits: LiveLocationKeyLedger.Limits = LiveLocationKeyLedger.Limits(),
        distributionMatches: @escaping @Sendable (E2EELiveLocationKey) -> Bool = { _ in true }
    ) -> Bench {
        let clock = OSAllocatedUnfairLock(initialState: Fixture.start)
        let ledger = LiveLocationKeyLedger(
            limits: limits,
            now: { Date(timeIntervalSince1970: Double(clock.withLock { $0 }) / 1000) },
            distributionMatches: distributionMatches
        )
        return Bench(clock: clock, ledger: ledger)
    }

    private func header(
        _ user: String = Fixture.alice, device: UInt32 = 3, conversation: String = Fixture.conversation, sentAt: Int64 = Fixture.start
    ) -> E2EELiveLocationHeader {
        E2EELiveLocationHeader(conversationId: conversation, sentAt: sentAt, authorUserId: user, authorDeviceId: device)
    }

    private func key(
        _ user: String = Fixture.alice, device: UInt32 = 3, shareId: String = Fixture.share, distributionId: String = Fixture.first,
        epoch: UInt32 = 0, sentAt: Int64 = Fixture.start, window: E2EELiveLocationWindow = Fixture.window
    ) -> E2EELiveLocationKey {
        E2EELiveLocationKey(
            header: header(user, device: device, sentAt: sentAt), shareId: shareId, distributionId: distributionId,
            epoch: epoch, distribution: Fixture.distribution, window: window
        )
    }

    private func point(
        _ user: String = Fixture.alice, device: UInt32 = 3, conversation: String = Fixture.conversation, shareId: String = Fixture.share,
        seq: Int64, sentAt: Int64 = Fixture.start, window: E2EELiveLocationWindow = Fixture.window
    ) -> E2EELiveLocationPoint {
        E2EELiveLocationPoint(
            header: header(user, device: device, conversation: conversation, sentAt: sentAt), shareId: shareId, seq: seq,
            window: window, latitude: 48.8566, longitude: 2.3522, accuracy: nil, altitude: nil, speed: nil, heading: nil,
            device: nil
        )
    }

    private func stop(_ user: String = Fixture.alice, device: UInt32 = 3, shareId: String = Fixture.share, sentAt: Int64 = Fixture.start) -> E2EELiveLocationStop {
        E2EELiveLocationStop(header: header(user, device: device, sentAt: sentAt), shareId: shareId)
    }

    private struct Refused: Error {
        let admission: LiveLocationKeyAdmission
    }

    private func bound(_ admission: LiveLocationKeyAdmission) throws -> LiveLocationKeyBinding {
        guard case .bound(let binding) = admission else { throw Refused(admission: admission) }
        return binding
    }

    private func author(_ user: String = Fixture.alice, device: UInt32 = 3) -> LiveLocationAuthor {
        LiveLocationAuthor(conversationId: Fixture.conversation, userId: user, deviceId: device)
    }

    // MARK: - Les clés

    func test_admitKey_firstKeyOfAShare_bindsItsDistributionToItsAuthorAndShare() throws {
        let bench = makeBench()

        let binding = try bound(bench.ledger.admitKey(key()))

        XCTAssertEqual(binding.author, author())
        XCTAssertEqual(binding.shareId, Fixture.share)
        XCTAssertEqual(binding.epoch, 0)
        XCTAssertEqual(binding.window, Fixture.window)
        XCTAssertEqual(bench.ledger.binding(of: author(), distributionId: Fixture.first), binding)
    }

    func test_admitKey_sameKeyTwice_isIdempotent() throws {
        let bench = makeBench()
        let binding = try bound(bench.ledger.admitKey(key()))

        XCTAssertEqual(bench.ledger.admitKey(key()), .bound(binding))
    }

    func test_admitKey_sameDistributionForAnotherShareOrEpoch_isRefusedAsRebound() throws {
        let bench = makeBench()
        _ = try bound(bench.ledger.admitKey(key()))

        XCTAssertEqual(bench.ledger.admitKey(key(shareId: Fixture.otherShare)), .refused(.distributionRebound))
        XCTAssertEqual(bench.ledger.admitKey(key(epoch: 1)), .refused(.distributionRebound))
    }

    func test_admitKey_epochNotAboveTheLastUnderAnotherDistribution_isRefusedAsStale() throws {
        let bench = makeBench()
        _ = try bound(bench.ledger.admitKey(key(epoch: 1)))

        XCTAssertEqual(bench.ledger.admitKey(key(distributionId: Fixture.second, epoch: 1)), .refused(.staleEpoch))
        XCTAssertEqual(bench.ledger.admitKey(key(distributionId: Fixture.second, epoch: 0)), .refused(.staleEpoch))
        XCTAssertNil(bench.ledger.binding(of: author(), distributionId: Fixture.second))
    }

    func test_admitKey_anotherWindowForTheSameShare_isRefusedAsWindowChanged() throws {
        let bench = makeBench()
        _ = try bound(bench.ledger.admitKey(key()))
        let longer = E2EELiveLocationWindow(startedAt: Fixture.start, expiresAt: Fixture.start + 2 * Fixture.hour)

        XCTAssertEqual(bench.ledger.admitKey(key(distributionId: Fixture.second, epoch: 1, window: longer)), .refused(.windowChanged))
    }

    func test_admitKey_sentBeyondTheClockTolerance_isRefusedFromTheFuture() {
        let bench = makeBench()
        let tolerance = E2EELiveLocationContract.clockToleranceMs

        XCTAssertEqual(bench.ledger.admitKey(key(sentAt: Fixture.start + tolerance + 1)), .refused(.fromTheFuture))
        XCTAssertEqual(bench.ledger.admitKey(key(sentAt: Fixture.start + tolerance)).isBound, true)
    }

    func test_admitKey_afterTheShareEndedPlusTheRetention_isRefusedAsExpired() {
        let bench = makeBench()
        let end = Fixture.start + Fixture.hour
        let retention = E2EELiveLocationContract.keyRetentionMs
        bench.move(to: end + retention + 1)

        XCTAssertEqual(bench.ledger.admitKey(key(sentAt: end)), .refused(.expired))
        bench.move(to: end + retention)
        XCTAssertEqual(bench.ledger.admitKey(key(sentAt: end)).isBound, true)
    }

    func test_admitKey_distributionCarryingAnotherId_isRefusedAsMismatch() {
        let bench = makeBench(distributionMatches: { _ in false })

        XCTAssertEqual(bench.ledger.admitKey(key()), .refused(.distributionMismatch))
        XCTAssertNil(bench.ledger.binding(of: author(), distributionId: Fixture.first))
    }

    func test_admitKey_outsideTheContract_isRefusedBeforeAnyConfrontation() {
        let bench = makeBench(distributionMatches: { _ in
            XCTFail("une clé hors contrat ne se confronte pas")
            return true
        })

        XCTAssertEqual(bench.ledger.admitKey(key(distributionId: Fixture.first.uppercased())), .refused(.outsideContract))
        XCTAssertEqual(bench.ledger.admitKey(key(shareId: "x")), .refused(.outsideContract))
    }

    /// #25000 : une époque déliée par un point admis sous une plus récente ne se rebinde pas en rejouant sa clé.
    func test_admitKey_anEpochSupersededByAnAdmittedPoint_replayed_isRefusedAsStale() throws {
        let bench = makeBench()
        _ = try bound(bench.ledger.admitKey(key(distributionId: Fixture.first, epoch: 0)))
        let one = try bound(bench.ledger.admitKey(key(distributionId: Fixture.second, epoch: 1)))
        _ = bench.ledger.admit(point(seq: 1), decryptedUnder: one)

        XCTAssertNil(bench.ledger.binding(of: author(), distributionId: Fixture.first))
        XCTAssertEqual(bench.ledger.binding(of: author(), distributionId: Fixture.second), one)
        XCTAssertEqual(bench.ledger.admitKey(key(distributionId: Fixture.first, epoch: 0)), .refused(.staleEpoch))
    }

    func test_admitKey_beyondTheSharesOfAnAuthor_isRefused_withoutTouchingAnotherAuthor() throws {
        let bench = makeBench(limits: LiveLocationKeyLedger.Limits(sharesPerAuthor: 2))
        _ = try bound(bench.ledger.admitKey(key(shareId: Fixture.share, distributionId: Fixture.first)))
        _ = try bound(bench.ledger.admitKey(key(shareId: Fixture.otherShare, distributionId: Fixture.second)))

        XCTAssertEqual(
            bench.ledger.admitKey(key(shareId: "zzzzzzzzzzzzzzzzzzzzzA", distributionId: Fixture.third)), .refused(.tooManyShares)
        )
        XCTAssertEqual(bench.ledger.admitKey(key(Fixture.mallory, shareId: "zzzzzzzzzzzzzzzzzzzzzA", distributionId: Fixture.third)).isBound, true)
    }

    // MARK: - Les points

    func test_admitPoint_underItsBinding_isAdmitted_onlyWithAStrictlyIncreasingSeq() throws {
        let bench = makeBench()
        let binding = try bound(bench.ledger.admitKey(key()))

        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 1), decryptedUnder: binding), .admitted(point(seq: 1)))
        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 1), decryptedUnder: binding), .refused(.staleSequence))
        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 0), decryptedUnder: binding), .refused(.staleSequence))
        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 5), decryptedUnder: binding), .admitted(point(seq: 5)))
    }

    func test_admitPoint_whoseClearNamesAnotherConversationAuthorOrShare_isRefusedAsForeign() throws {
        let bench = makeBench()
        let binding = try bound(bench.ledger.admitKey(key()))

        for foreign in [
            point(conversation: "64f0c0ffee00000000000c02", seq: 1),
            point(Fixture.mallory, seq: 1),
            point(device: 4, seq: 1),
            point(shareId: Fixture.otherShare, seq: 1),
        ] {
            XCTAssertEqual(bench.ledger.admitPoint(foreign, decryptedUnder: binding), .refused(.foreignBinding))
        }
        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 1), decryptedUnder: binding), .admitted(point(seq: 1)))
    }

    func test_admitPoint_underABindingTheLedgerNeverGave_isRefusedAsUnbound() throws {
        let bench = makeBench()
        let binding = try bound(bench.ledger.admitKey(key()))
        let forged = LiveLocationKeyBinding(
            author: binding.author, distributionId: Fixture.second, shareId: binding.shareId, epoch: 9, window: binding.window
        )

        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 1), decryptedUnder: forged), .refused(.unboundDistribution))
    }

    func test_admitPoint_offTheLocalClock_isRefusedAsClockSkew() throws {
        let bench = makeBench()
        let binding = try bound(bench.ledger.admitKey(key()))
        let tolerance = E2EELiveLocationContract.clockToleranceMs
        bench.move(to: Fixture.start + 10 * 60_000)

        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 1, sentAt: bench.now - tolerance - 1), decryptedUnder: binding), .refused(.clockSkew))
        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 2, sentAt: bench.now + tolerance + 1), decryptedUnder: binding), .refused(.clockSkew))
        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 3, sentAt: bench.now - tolerance), decryptedUnder: binding).isAdmitted, true)
    }

    func test_admitPoint_withAnotherWindowThanTheFrozenOne_isRefusedAsWindowChanged() throws {
        let bench = makeBench()
        let binding = try bound(bench.ledger.admitKey(key()))
        let shorter = E2EELiveLocationWindow(startedAt: Fixture.start, expiresAt: Fixture.start + Fixture.hour / 2)

        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 1, window: shorter), decryptedUnder: binding), .refused(.windowChanged))
    }

    func test_admitPoint_afterTheShareEndedPlusTheRetention_isRefusedAsUnbound() throws {
        let bench = makeBench()
        let binding = try bound(bench.ledger.admitKey(key()))
        let end = Fixture.start + Fixture.hour
        bench.move(to: end + E2EELiveLocationContract.keyRetentionMs + 1)

        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 1, sentAt: end), decryptedUnder: binding), .refused(.unboundDistribution))
        XCTAssertNil(bench.ledger.binding(of: author(), distributionId: Fixture.first))
    }

    func test_admitPoint_underAnEvictedEpoch_isRefusedAsUnbound() throws {
        let bench = makeBench(limits: LiveLocationKeyLedger.Limits(epochsPerShare: 1))
        let old = try bound(bench.ledger.admitKey(key(distributionId: Fixture.first, epoch: 0)))
        let current = try bound(bench.ledger.admitKey(key(distributionId: Fixture.second, epoch: 1)))

        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 1), decryptedUnder: old), .refused(.unboundDistribution))
        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 1), decryptedUnder: current), .admitted(point(seq: 1)))
    }

    /// #25000 : une clé plus récente ne délie pas les époques plus anciennes ; le premier point admis sous elle les délie,
    /// et le verdict les nomme pour que leurs clés s'effacent du coffre. Mutation qui le fait tomber : l'éviction des
    /// plus anciennes à l'arrivée de la clé (le point sous 0, que l'auteur scelle encore pendant le préavis, serait refusé).
    func test_anOlderEpoch_staysBound_untilAPointIsAdmittedUnderANewerOne() throws {
        let bench = makeBench()
        let zero = try bound(bench.ledger.admitKey(key(distributionId: Fixture.first, epoch: 0)))
        _ = try bound(bench.ledger.admitKey(key(distributionId: Fixture.second, epoch: 1)))
        let two = try bound(bench.ledger.admitKey(key(distributionId: Fixture.third, epoch: 2)))

        let underZero = bench.ledger.admit(point(seq: 1), decryptedUnder: zero)
        XCTAssertEqual(underZero, LiveLocationPointVerdict(admission: .admitted(point(seq: 1)), superseded: []))
        let underTwo = bench.ledger.admit(point(seq: 2), decryptedUnder: two)
        XCTAssertEqual(underTwo, LiveLocationPointVerdict(admission: .admitted(point(seq: 2)), superseded: [Fixture.first, Fixture.second]))

        XCTAssertNil(bench.ledger.binding(of: author(), distributionId: Fixture.first))
        XCTAssertNil(bench.ledger.binding(of: author(), distributionId: Fixture.second))
        XCTAssertEqual(bench.ledger.binding(of: author(), distributionId: Fixture.third), two)
        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 3), decryptedUnder: zero), .refused(.unboundDistribution))
    }

    /// #25000 : un point refusé ne délie rien.
    func test_aRefusedPointUnderANewerEpoch_unbindsNothing() throws {
        let bench = makeBench()
        let zero = try bound(bench.ledger.admitKey(key(distributionId: Fixture.first, epoch: 0)))
        let one = try bound(bench.ledger.admitKey(key(distributionId: Fixture.second, epoch: 1)))
        let tolerance = E2EELiveLocationContract.clockToleranceMs

        let skewed = bench.ledger.admit(point(seq: 1, sentAt: bench.now - tolerance - 1), decryptedUnder: one)

        XCTAssertEqual(skewed, LiveLocationPointVerdict(admission: .refused(.clockSkew), superseded: []))
        XCTAssertEqual(bench.ledger.binding(of: author(), distributionId: Fixture.first), zero)
    }

    /// #25000 : la borne dure est de trois époques par partage. Au-delà, la plus ancienne (celle que l'auteur scelle
    /// encore tant qu'aucun point n'est admis sous une plus récente) et la plus récente restent : celle du milieu part.
    func test_beyondThreeEpochs_theOneBetweenTheOldestAndTheNewestIsForgotten() throws {
        let bench = makeBench()
        let zero = try bound(bench.ledger.admitKey(key(distributionId: Fixture.first, epoch: 0)))
        _ = try bound(bench.ledger.admitKey(key(distributionId: Fixture.second, epoch: 1)))
        let two = try bound(bench.ledger.admitKey(key(distributionId: Fixture.third, epoch: 2)))
        let three = try bound(bench.ledger.admitKey(key(distributionId: Fixture.fourth, epoch: 3)))

        XCTAssertEqual(bench.ledger.binding(of: author(), distributionId: Fixture.first), zero)
        XCTAssertNil(bench.ledger.binding(of: author(), distributionId: Fixture.second))
        XCTAssertEqual(bench.ledger.binding(of: author(), distributionId: Fixture.third), two)
        XCTAssertEqual(bench.ledger.binding(of: author(), distributionId: Fixture.fourth), three)
        XCTAssertEqual(LiveLocationKeyLedger.Limits().epochsPerShare, 3)
    }

    // MARK: - L'arrêt

    func test_admitStop_ofAKnownShare_forgetsItsKeys_andRefusesItsKeysAndPoints() throws {
        let bench = makeBench()
        let binding = try bound(bench.ledger.admitKey(key()))

        XCTAssertEqual(bench.ledger.admitStop(stop()), .stopped)

        XCTAssertNil(bench.ledger.binding(of: author(), distributionId: Fixture.first))
        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 1), decryptedUnder: binding), .refused(.stopped))
        XCTAssertEqual(bench.ledger.admitKey(key(distributionId: Fixture.second, epoch: 1)), .refused(.stopped))
        XCTAssertEqual(bench.ledger.admitKey(key()), .refused(.stopped))
    }

    func test_admitStop_beforeTheKey_isKept_andTheLaterKeyIsRefused() {
        let bench = makeBench()

        XCTAssertEqual(bench.ledger.admitStop(stop()), .stoppedBeforeSeen)
        XCTAssertEqual(bench.ledger.admitKey(key()), .refused(.stopped))
    }

    func test_admitStop_beforeTheKey_stillRefusesAKeyWithheldAnHour() {
        let bench = makeBench()
        XCTAssertEqual(bench.ledger.admitStop(stop()), .stoppedBeforeSeen)
        bench.move(to: Fixture.start + Fixture.hour)
        XCTAssertEqual(bench.ledger.admitKey(key()), .refused(.stopped))
    }

    /// Une clé peut ouvrir sa fenêtre une minute APRÈS son envoi : l'arrêt reçu avant elle doit couvrir cette minute.
    func test_admitStop_beforeTheKey_coversAWindowOpenedWithinTheClockTolerance() {
        let bench = makeBench()
        let tolerance = E2EELiveLocationContract.clockToleranceMs
        let late = E2EELiveLocationWindow(
            startedAt: Fixture.start + tolerance, expiresAt: Fixture.start + tolerance + E2EELiveLocationContract.maxWindowMs
        )
        XCTAssertEqual(bench.ledger.admitStop(stop()), .stoppedBeforeSeen)
        bench.move(to: late.expiresAt + E2EELiveLocationContract.keyRetentionMs)
        XCTAssertEqual(bench.ledger.admitKey(key(window: late)), .refused(.stopped))
    }

    func test_admitStop_beyondTheStopsOfAnAuthor_forgetsOnlyItsOwnOldest() throws {
        let bench = makeBench(limits: LiveLocationKeyLedger.Limits(stopsPerAuthor: 1))
        XCTAssertEqual(bench.ledger.admitStop(stop(shareId: Fixture.share)), .stoppedBeforeSeen)
        XCTAssertEqual(bench.ledger.admitStop(stop(Fixture.mallory, shareId: Fixture.share)), .stoppedBeforeSeen)
        bench.move(to: Fixture.start + 1)
        XCTAssertEqual(bench.ledger.admitStop(stop(Fixture.mallory, shareId: Fixture.otherShare, sentAt: Fixture.start + 1)), .stoppedBeforeSeen)

        XCTAssertEqual(bench.ledger.admitKey(key()), .refused(.stopped))
        XCTAssertEqual(bench.ledger.admitKey(key(Fixture.mallory)).isBound, true)
    }

    func test_admitStop_outsideTheContract_changesNothing() throws {
        let bench = makeBench()
        _ = try bound(bench.ledger.admitKey(key()))

        XCTAssertEqual(bench.ledger.admitStop(stop(shareId: "x")), .outsideContract)
        XCTAssertNotNil(bench.ledger.binding(of: author(), distributionId: Fixture.first))
    }

    // MARK: - Le témoin obligatoire : même shareId, même distributionId, autre auteur

    func test_sameShareIdAndDistributionId_ofAnotherAuthor_neverTouchesTheFirstShare() throws {
        let bench = makeBench()
        let alices = try bound(bench.ledger.admitKey(key()))
        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 1), decryptedUnder: alices), .admitted(point(seq: 1)))

        let longer = E2EELiveLocationWindow(startedAt: Fixture.start, expiresAt: Fixture.start + 2 * Fixture.hour)
        let mallorys = try bound(bench.ledger.admitKey(key(Fixture.mallory, epoch: 7, window: longer)))
        XCTAssertEqual(mallorys.author, author(Fixture.mallory))
        XCTAssertEqual(bench.ledger.binding(of: author(), distributionId: Fixture.first), alices)

        XCTAssertEqual(
            bench.ledger.admitPoint(point(Fixture.mallory, seq: 1_000, window: longer), decryptedUnder: mallorys),
            .admitted(point(Fixture.mallory, seq: 1_000, window: longer))
        )
        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 2), decryptedUnder: alices), .admitted(point(seq: 2)))

        XCTAssertEqual(bench.ledger.admitPoint(point(Fixture.mallory, seq: 1_001), decryptedUnder: alices), .refused(.foreignBinding))
        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 3), decryptedUnder: mallorys), .refused(.foreignBinding))

        XCTAssertEqual(bench.ledger.admitStop(stop(Fixture.mallory)), .stopped)
        XCTAssertEqual(bench.ledger.binding(of: author(), distributionId: Fixture.first), alices)
        XCTAssertEqual(bench.ledger.admitPoint(point(seq: 3), decryptedUnder: alices), .admitted(point(seq: 3)))
        XCTAssertEqual(bench.ledger.admitKey(key(distributionId: Fixture.second, epoch: 1)).isBound, true)
    }

    func test_sameShareIdAndDistributionId_ofAnotherDeviceOfTheSameAccount_isAnotherAuthor() throws {
        let bench = makeBench()
        let phone = try bound(bench.ledger.admitKey(key(device: 3)))
        let tablet = try bound(bench.ledger.admitKey(key(device: 4, epoch: 2)))

        XCTAssertNotEqual(phone.author, tablet.author)
        XCTAssertEqual(bench.ledger.admitStop(stop(device: 4)), .stopped)
        XCTAssertEqual(bench.ledger.admitPoint(point(device: 3, seq: 1), decryptedUnder: phone), .admitted(point(device: 3, seq: 1)))
    }

    // MARK: - La confrontation réelle

    func test_admitKey_withTheDefaultConfrontation_readsTheRealDistributionOfTheVector() {
        let clock = OSAllocatedUnfairLock(initialState: Fixture.start)
        let ledger = LiveLocationKeyLedger(now: { Date(timeIntervalSince1970: Double(clock.withLock { $0 }) / 1000) })

        XCTAssertEqual(ledger.admitKey(key(distributionId: Fixture.second)), .refused(.distributionMismatch))
        XCTAssertEqual(ledger.admitKey(key(distributionId: Fixture.first)).isBound, true)
    }
}

private extension LiveLocationKeyAdmission {
    var isBound: Bool {
        if case .bound = self { return true }
        return false
    }
}

private extension LiveLocationPointAdmission {
    var isAdmitted: Bool {
        if case .admitted = self { return true }
        return false
    }
}
