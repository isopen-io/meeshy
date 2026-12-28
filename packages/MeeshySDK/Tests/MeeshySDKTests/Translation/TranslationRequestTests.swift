import Foundation
import Testing
@testable import MeeshySDK

struct TranslationRequestTests {
    private static let start = Date(timeIntervalSince1970: 1_798_000_000)

    private static func request(
        targetLanguage: String = "fr", contentVersion: String = "original", part: String? = nil,
        stages: [TranslationRequest.Stage] = [.init(kind: .text, state: .running)], requestedAt: Date = start, updatedAt: Date = start
    ) -> TranslationRequest {
        TranslationRequest(
            target: .init(kind: .message, id: "m1", part: part), sourceLanguage: "es", targetLanguage: targetLanguage,
            contentVersion: contentVersion, engine: .meeshy, stages: stages, state: .init(stages: stages), failure: nil,
            requestedAt: requestedAt, updatedAt: updatedAt
        )
    }

    @Test("une clé par contenu, version et langue, quelle que soit la région")
    func key() {
        #expect(Self.request(targetLanguage: "fr-CA").key == "message|m1||original|fr")
        #expect(Self.request(contentVersion: "v2").key != Self.request().key)
        #expect(Self.request(part: "p").key != Self.request().key)
    }

    @Test("jamais « en cours » sans nouvelle")
    func silence() {
        let limit = Self.start.addingTimeInterval(TranslationRequest.maximumSilence)
        #expect(Self.request().expiredIfSilent(now: limit) == Self.request())
        let expired = Self.request().expiredIfSilent(now: limit.addingTimeInterval(1))
        #expect(expired.state == .failed)
        #expect(expired.stages == [.init(kind: .text, state: .failed, failure: .timeout)])
    }

    @Test("le texte arrivé reste quand seule la voix se tait")
    func partial() {
        let silent = Self.request(stages: [.init(kind: .text, state: .ready), .init(kind: .voice, state: .running)])
        #expect(silent.expiredIfSilent(now: Self.start.addingTimeInterval(7200)).state == .partial)
    }

    @Test("un état conclu ne redevient en cours que par une demande plus récente")
    func reconcile() {
        let done = Self.request(stages: [.init(kind: .text, state: .ready)], updatedAt: Self.start.addingTimeInterval(60))
        #expect(done.reconciled(with: Self.request(updatedAt: Self.start.addingTimeInterval(120))) == done)
        let retry = Self.request(requestedAt: Self.start.addingTimeInterval(180), updatedAt: Self.start.addingTimeInterval(180))
        #expect(done.reconciled(with: retry) == retry)
        let edited = Self.request(contentVersion: "v2")
        #expect(done.reconciled(with: edited) == edited)
        #expect(done.reconciled(with: nil) == done)
    }

    @Test("un code d'échec inconnu se lit comme une panne, jamais comme une charge illisible")
    func unknownFailure() throws {
        let stage = try JSONDecoder().decode(TranslationRequest.Stage.self, from: Data(#"{"kind":"text","state":"failed","failure":"nouveau"}"#.utf8))
        #expect(stage.failure == .unavailable)
    }
}
