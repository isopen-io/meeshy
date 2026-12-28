import XCTest
@testable import MeeshySDK

/// Une suite de messages se demande en un envoi (#26658) ; une passerelle antérieure reçoit une demande par message.
final class TranslationRequestsBatchTests: XCTestCase {

    private let mock = MockAPIClient()
    private lazy var service = TranslationRequestsService(api: mock)
    private let root = "/translation-requests"

    private func target(_ id: String) -> TranslationRequest.Target { .init(kind: .message, id: id) }

    func test_askAll_sendsOneRequest_andEachContentHasItsOwnAnswer() async throws {
        mock.stubWire(root, json: #"""
        {"success":true,"data":[
          {"target":{"kind":"message","id":"m2"},"refusal":{"status":404,"code":"TRANSLATION_GONE"}},
          {"target":{"kind":"message","id":"m1"},"request":{"target":{"kind":"message","id":"m1"},"targetLanguage":"fr",
            "contentVersion":"1","engine":"meeshy","stages":[{"kind":"text","state":"pending"}],"state":"pending",
            "requestedAt":"2026-12-28T10:00:00.000Z","updatedAt":"2026-12-28T10:00:00.000Z"}},
          {"target":{"kind":"message","id":"m3"},"refusal":{"status":429,"code":"RATE_LIMITED"}}]}
        """#)

        let answers = try await service.askAll([target("m1"), target("m2"), target("m3"), target("m4")], language: "fr")

        XCTAssertEqual(mock.requestCount, 1)
        XCTAssertEqual((mock.lastRequest?.bodyJSON?["targets"] as? [Any])?.count, 4)
        XCTAssertEqual(mock.lastRequest?.bodyJSON?["targetLanguage"] as? String, "fr")
        XCTAssertEqual(try answers[0].get().target.id, "m1")
        XCTAssertEqual(failure(answers[1]).flatMap(TranslationRequest.Failure.reading), .contentGone)
        XCTAssertEqual(failure(answers[2]).map(TranslationRequest.Failure.isThrottled), true)
        XCTAssertNil(failure(answers[3]).flatMap(TranslationRequest.Failure.reading), "sans réponse, la demande reste à envoyer")
        XCTAssertNotNil(failure(answers[3]))
    }

    func test_askAll_aGatewayThatRefusesBatches_getsOneRequestPerContent_andIsNotAskedAgain() async throws {
        servingSingles(refusing: [])

        let first = try await service.askAll([target("m1"), target("m2")], language: "fr")
        XCTAssertEqual(mock.requestCount, 3, "un envoi groupé, puis une demande par message")
        XCTAssertEqual(try first.map { try $0.get().state }, [.pending, .pending])

        _ = try await service.askAll([target("m1"), target("m2")], language: "fr")
        XCTAssertEqual(mock.requestCount, 5, "le refus est retenu")
    }

    /// Un 400 qui vise un contenu, ou la langue, revient pareil quand le contenu part seul : il ne dit rien de `targets`,
    /// et la suite de messages d'après part encore en un envoi (ios-conv-14).
    func test_askAll_aContentTheGatewayCannotRead_doesNotStopBatching() async throws {
        servingSingles(refusing: ["m2"])

        let first = try await service.askAll([target("m1"), target("m2")], language: "fr")
        XCTAssertNoThrow(try first[0].get(), "le contenu lisible est demandé quand même")
        XCTAssertNotNil(failure(first[1]))
        _ = try await service.askAll([target("m1"), target("m3")], language: "fr")

        XCTAssertEqual(mock.requests.filter { $0.bodyJSON?["targets"] != nil }.count, 2)
    }

    /// Un frein ou une panne sur les demandes seules n'apprend rien : la question du groupage reste ouverte.
    func test_askAll_whenTheSinglesCannotAnswer_batchingStaysOpen() async throws {
        mock.errorForRequest = { request in
            MeeshyError.server(statusCode: request.bodyJSON?["targets"] == nil ? 429 : 400, message: "")
        }

        for _ in 0..<2 { _ = try await service.askAll([target("m1"), target("m2")], language: "fr") }

        XCTAssertEqual(mock.requests.filter { $0.bodyJSON?["targets"] != nil }.count, 2)
    }

    /// Une passerelle qui refuse tout envoi groupé en 400, et lit les demandes seules sauf celles de `refused`.
    private func servingSingles(refusing refused: Set<String>) {
        mock.stubWire(root, json: #"""
        {"success":true,"data":{"target":{"kind":"message","id":"m1"},"targetLanguage":"fr","contentVersion":"1",
          "engine":"meeshy","stages":[{"kind":"text","state":"pending"}],"state":"pending",
          "requestedAt":"2026-12-28T10:00:00.000Z","updatedAt":"2026-12-28T10:00:00.000Z"}}
        """#)
        mock.errorForRequest = { request in
            let id = (request.bodyJSON?["target"] as? [String: Any])?["id"] as? String
            return id.map(refused.contains) ?? true ? MeeshyError.server(statusCode: 400, message: "") : nil
        }
    }

    /// Une panne ne dit rien de la passerelle : l'envoi groupé repart au prochain essai.
    func test_askAll_anOutage_isNotARefusal() async {
        mock.stubError(root, error: MeeshyError.server(statusCode: 503, message: ""))

        for _ in 0..<2 { _ = try? await service.askAll([target("m1"), target("m2")], language: "fr") }

        XCTAssertEqual(mock.requestCount, 2)
    }

    private func failure(_ answer: Result<TranslationRequest, any Error>) -> (any Error)? {
        guard case .failure(let error) = answer else { return nil }
        return error
    }
}
