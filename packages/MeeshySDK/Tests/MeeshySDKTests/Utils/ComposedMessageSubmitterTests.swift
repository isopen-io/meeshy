import XCTest
@testable import MeeshySDK

/// **Un texte composé part sous UNE clé, quel que soit le nombre d'appuis** (#6915).
///
/// Le fil de réponses et le salut de l'onboarding rendaient leur texte au
/// composeur après un échec ; le réappui fabriquait une clé neuve, et la copie
/// que le serveur avait peut-être déjà reçue devenait un doublon. Un second
/// appui pendant l'envoi composait un second message.
@MainActor
final class ComposedMessageSubmitterTests: XCTestCase {

    private struct Offline: Error {}

    func test_submit_failureThenRetryOfTheSameText_carriesTheSameKey() async throws {
        let submitter = ComposedMessageSubmitter()
        var carried: [String] = []

        do {
            _ = try await submitter.submit("bonjour") { cid in carried.append(cid); throw Offline() }
            XCTFail("l'échec remonte à l'appelant")
        } catch is Offline {}
        _ = try await submitter.submit("bonjour") { cid in carried.append(cid) }

        XCTAssertEqual(carried.count, 2)
        XCTAssertEqual(carried[0], carried[1], "le réappui renvoie le message composé, sous sa clé")
        XCTAssertTrue(ClientMessageId.isValid(carried[0]), carried[0])
    }

    func test_submit_editedTextAfterFailure_isANewComposition() async throws {
        let submitter = ComposedMessageSubmitter()
        var carried: [String] = []

        _ = try? await submitter.submit("bonjour") { cid in carried.append(cid); throw Offline() }
        _ = try await submitter.submit("bonjour à tous") { cid in carried.append(cid) }

        XCTAssertNotEqual(carried[0], carried[1])
    }

    func test_submit_sameTextAfterSuccess_isANewMessage() async throws {
        let submitter = ComposedMessageSubmitter()
        var carried: [String] = []

        _ = try await submitter.submit("oui") { cid in carried.append(cid) }
        _ = try await submitter.submit("oui") { cid in carried.append(cid) }

        XCTAssertNotEqual(carried[0], carried[1], "un message ENVOYÉ puis retapé est un second message")
    }

    func test_submit_whileInFlight_composesNothing() async throws {
        let submitter = ComposedMessageSubmitter()
        var reentrantDeliveries = 0
        var reentrantResultWasNil = false

        let delivered = try await submitter.submit("bonjour") { _ -> Int in
            XCTAssertTrue(submitter.isInFlight)
            let reentrant = try await submitter.submit("bonjour") { (cid: String) -> String in
                reentrantDeliveries += 1
                return cid
            }
            reentrantResultWasNil = reentrant == nil
            return 1
        }

        XCTAssertEqual(delivered, 1)
        XCTAssertEqual(reentrantDeliveries, 0, "un appui pendant l'envoi ne compose pas un second message")
        XCTAssertTrue(reentrantResultWasNil)
        XCTAssertFalse(submitter.isInFlight)
    }
}
