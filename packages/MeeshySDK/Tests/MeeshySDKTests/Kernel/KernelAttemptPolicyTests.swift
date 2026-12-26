import Foundation
import Testing
@testable import MeeshySDK

/// Rejoue `packages/shared/fixtures/kernel-attempt-policy.vectors.json`, la
/// table commune à la passerelle, au web, à iOS et à Android.
struct KernelAttemptPolicyTests {

    private struct Outcome: Decodable { let lockForMs: Double; let email: String?; let destroy: Bool }
    private struct PolicyVector: Decodable { let _label: String; let failures: Int; let destroyAt: Int; let expected: Outcome }
    private struct Before: Decodable { let attempts: Int; let consequence: String; let lockForMs: Double }
    private struct BeforeVector: Decodable { let _label: String; let failures: Int; let destroyAt: Int; let expected: Before }
    private struct MinVector: Decodable { let destroyAt: Int; let expected: Double }
    private struct OfferVector: Decodable { let _label: String; let failures: Int; let destroyAt: Int; let expected: Bool }
    private struct Vectors: Decodable { let policy: [PolicyVector]; let before: [BeforeVector]; let offersDestroy: [OfferVector]; let minimumTimeToDestroyMs: [MinVector] }

    /// `packages/MeeshySDK/Tests/MeeshySDKTests/Kernel/…` : **5** composants à retirer pour atteindre `packages/`.
    private static func load() throws -> Vectors {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { url.deleteLastPathComponent() }
        let file = url.appendingPathComponent("shared/fixtures/kernel-attempt-policy.vectors.json")
        return try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: file))
    }

    @Test func policyVectors_matchTheGateway() throws {
        let vectors = try Self.load().policy
        #expect(vectors.count > 10)
        let failures = vectors.filter { v in
            let o = KernelAttemptPolicy.outcome(afterFailures: v.failures, destroyAt: v.destroyAt)
            return o.lockFor * 1000 != v.expected.lockForMs || o.email?.rawValue != v.expected.email || o.destroy != v.expected.destroy
        }.map(\._label)
        #expect(failures.isEmpty, "divergences : \(failures)")
    }

    @Test func attemptsBeforeNextConsequence_matchTheGateway() throws {
        let failures = try Self.load().before.filter { v in
            let r = KernelAttemptPolicy.attemptsBeforeNextConsequence(failures: v.failures, destroyAt: v.destroyAt)
            return r.attempts != v.expected.attempts || r.consequence.rawValue != v.expected.consequence || r.lockFor * 1000 != v.expected.lockForMs
        }.map(\._label)
        #expect(failures.isEmpty, "divergences : \(failures)")
    }

    @Test func offersDestroy_matchesTheGateway_andNeverWithdraws() throws {
        let vectors = try Self.load().offersDestroy
        #expect(vectors.count >= 12)
        for v in vectors { #expect(KernelAttemptPolicy.offersDestroy(failures: v.failures, destroyAt: v.destroyAt) == v.expected, "\(v._label)") }
        #expect(!KernelAttemptPolicy.offersDestroy(failures: -1))
        #expect(KernelAttemptPolicy.offersDestroy(failures: .max))
    }

    @Test func minimumTimeToDestroy_is157hAtTen_and109hAtNine() throws {
        for v in try Self.load().minimumTimeToDestroyMs {
            #expect(KernelAttemptPolicy.minimumTimeToDestroy(destroyAt: v.destroyAt) * 1000 == v.expected)
        }
    }

    /// Un code juste accepté remet l'état tenu ici à ce que la passerelle servirait, sans le relire (#26547).
    @Test func aRightCode_bringsTheHeldStatusBackToZero_andKeepsTheRest() throws {
        let nine = Data("""
        {"state":"ACTIVE","ready":true,"consecutiveFailures":9,"lockedUntil":"2099-01-01T00:00:00Z","unlockRetryAt":"2099-01-01T00:00:00Z",
         "attemptsBeforeNextConsequence":1,"nextConsequence":"destroy","nextPauseMs":0,"nextFailureDestroys":true,"destroyAt":10,
         "categories":[{"category":"IMAGE","mode":"INHERITED","itemCount":2}]}
        """.utf8)
        let opened = try MeeshyCoders.decoder(.api).decode(KernelStatus.self, from: nine).afterRightCode()

        #expect(opened.consecutiveFailures == 0)
        #expect(opened.nextFailureDestroys == false)
        #expect(opened.lockedUntil == nil)
        #expect(opened.unlockRetryAt == nil)
        #expect(opened.attemptsBeforeNextConsequence == 3)
        #expect(opened.nextConsequence == "pause")
        #expect(opened.nextPauseMs == 3_600_000)
        #expect(opened.categories?.first?.itemCount == 2)
    }
}
