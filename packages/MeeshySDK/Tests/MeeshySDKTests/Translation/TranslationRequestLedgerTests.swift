import Foundation
import Testing
@testable import MeeshySDK

/// Les demandes gardées par l'appareil (#26314) : les mêmes réponses que `requests.test.ts` du web.
@Suite("TranslationRequestLedger")
struct TranslationRequestLedgerTests {

    private static let start = Date(timeIntervalSince1970: 1_800_000_000)
    private static let target = TranslationRequest.Target(kind: .message, id: "m1")
    private static let place = TranslationRequestLedger.Place.message(conversationId: "c1", messageId: "m1")
    private static var key: String { TranslationRequestLedger.key(target, language: "fr") }

    private static func asked(engine: TranslationEngine = .meeshy) -> TranslationRequestLedger {
        var ledger = TranslationRequestLedger()
        ledger.begin(target, language: "fr", place: place, engine: engine, mayReachServer: true, now: start)
        return ledger
    }

    private static func served(_ state: TranslationRequest.State, target: TranslationRequest.Target = target, language: String = "fr",
                               failure: TranslationRequest.Failure? = nil, after seconds: TimeInterval = 5) -> TranslationRequest {
        TranslationRequest(target: target, sourceLanguage: "es", targetLanguage: language, contentVersion: "v1", engine: .meeshy,
                           stages: [.init(kind: .text, state: state == .ready ? .ready : .running)], state: state, failure: failure,
                           requestedAt: start, updatedAt: start.addingTimeInterval(seconds))
    }

    @Test("une demande se voit tout de suite, et repart tant que le serveur ne l'a pas")
    func begin_isVisibleAndUnsent() {
        var ledger = Self.asked()
        #expect(ledger.requests(forContent: "m1").map(\.state) == [.pending])
        #expect(ledger.unsent.count == 1)
        ledger.receive(Self.served(.running))
        #expect(ledger.unsent.isEmpty)
        #expect(ledger.entries[Self.key]?.place == Self.place)
    }

    @Test("la fin s'annonce une fois ; un vocal répond de son message")
    func settled_isAnnouncedOnce() {
        var ledger = Self.asked()
        let voice = TranslationRequest.Target(kind: .attachment, id: "a1")
        ledger.begin(voice, language: "fr", place: Self.place, engine: .meeshy, mayReachServer: true, now: Self.start)
        #expect(ledger.requests(forContent: "m1").count == 2)
        #expect(ledger.toAnnounce.isEmpty)
        ledger.receive(Self.served(.ready))
        #expect(ledger.toAnnounce.map(\.key) == [Self.key])
        ledger.markAnnounced(Self.key)
        #expect(ledger.toAnnounce.isEmpty)
    }

    @Test("une demande conclue sur un autre appareil entre muette ; une demande en cours s'annoncera")
    func receive_fromAnotherDevice() {
        var ledger = TranslationRequestLedger()
        ledger.receive(Self.served(.ready))
        #expect(ledger.toAnnounce.isEmpty)
        ledger.receive(Self.served(.running, language: "de"))
        ledger.receive(Self.served(.ready, language: "de", after: 9))
        #expect(ledger.toAnnounce.map(\.request.targetLanguage) == ["de"])
    }

    @Test("un état conclu ne redevient pas « en cours »")
    func receive_lateEvent() {
        var ledger = Self.asked()
        ledger.receive(Self.served(.ready, after: 9))
        ledger.receive(Self.served(.running, after: 20))
        #expect(ledger.entries[Self.key]?.request.state == .ready)
    }

    @Test("sans nouvelle au-delà du plafond, la demande échoue et ne repart plus seule")
    func expire_silentRequest() {
        var ledger = Self.asked()
        ledger.expire(now: Self.start.addingTimeInterval(60))
        #expect(ledger.toAnnounce.isEmpty)
        ledger.expire(now: Self.start.addingTimeInterval(TranslationRequest.maximumSilence + 1))
        #expect(ledger.toAnnounce.map(\.request.failure) == [.timeout])
        #expect(ledger.unsent.isEmpty)
    }

    @Test("l'appareil conclut lui-même, une seule fois")
    func settle_byTheDevice() {
        var ledger = Self.asked(engine: .device)
        #expect(ledger.unsent.isEmpty)
        ledger.settle(Self.key, failure: nil, now: Self.start)
        ledger.settle(Self.key, failure: .unavailable, now: Self.start)
        #expect(ledger.entries[Self.key]?.request.state == .ready)
    }

    @Test("rangée puis relue à l'identique, bornée aux plus récentes")
    func ledger_roundTripsAndStaysBounded() throws {
        var ledger = Self.asked()
        #expect(try JSONDecoder().decode(TranslationRequestLedger.self, from: JSONEncoder().encode(ledger)) == ledger)
        for index in 0...TranslationRequestLedger.maximumEntries {
            ledger.begin(.init(kind: .post, id: "p\(index)"), language: "fr", place: .post(postId: "p\(index)", commentId: nil),
                         engine: .meeshy, mayReachServer: true, now: Self.start.addingTimeInterval(Double(index + 1)))
        }
        #expect(ledger.entries.count == TranslationRequestLedger.maximumEntries)
        #expect(ledger.entries[Self.key] == nil)
    }

    @Test("un refus du serveur se lit par son code")
    func failure_fromTheServerCode() {
        #expect(TranslationRequest.Failure(serverCode: "TRANSLATION_GONE") == .contentGone)
        #expect(TranslationRequest.Failure(serverCode: "TRANSLATION_ENCRYPTED") == .notAllowed)
        #expect(TranslationRequest.Failure(serverCode: nil) == .unavailable)
    }

    @Test("les entrées d'une conversation, par message : son texte et ses vocaux, et ce qu'un autre appareil a demandé (#26426)")
    func entries_byContentOfAConversation() {
        var ledger = Self.asked()
        ledger.begin(.init(kind: .attachment, id: "a1"), language: "fr", place: Self.place, engine: .meeshy, mayReachServer: true,
                     now: Self.start.addingTimeInterval(1))
        ledger.begin(.init(kind: .message, id: "m9"), language: "fr", place: .message(conversationId: "c9", messageId: "m9"),
                     engine: .meeshy, mayReachServer: true, now: Self.start)
        ledger.begin(.init(kind: .post, id: "p1"), language: "fr", place: .post(postId: "p1", commentId: nil),
                     engine: .meeshy, mayReachServer: true, now: Self.start)
        ledger.receive(Self.served(.running, target: .init(kind: .message, id: "m2")))

        let byContent = ledger.entriesByMessage(inConversation: "c1")
        #expect(Set(byContent.keys) == ["m1", "m2"])
        #expect(byContent["m1"]?.map(\.request.target.id) == ["m1", "a1"])
        #expect(byContent["m1"]?.allSatisfy(\.isUnsent) == true, "la marque a besoin de savoir ce qui n'est pas parti")
        #expect(ledger.entries(for: Self.target).map(\.request) == ledger.requests(for: Self.target))
    }
}
