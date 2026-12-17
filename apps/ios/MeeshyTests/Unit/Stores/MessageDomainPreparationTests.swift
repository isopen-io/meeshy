import XCTest
import GRDB
@testable import Meeshy
@testable import MeeshySDK

/// #24171 — à l'ouverture d'une conversation, chaque `MessageRecord` devenait un `MeeshyMessage` SUR LE FIL
/// PRINCIPAL (décodage JSON des pièces jointes et des réactions compris), entre la pose du premier instantané et
/// la première bulle. La conversion se prépare hors du fil principal ; le magasin la sert telle quelle tant
/// qu'elle correspond à la version de la ligne.
@MainActor
final class MessageDomainPreparationTests: XCTestCase {

    private let conversationId = "conv-domain"
    private let viewerId = "viewer"

    private func makeStore() throws -> MessageStore {
        MessageStore(conversationId: conversationId, persistence: MessagePersistenceActor(dbWriter: try DatabaseQueue()))
    }

    private func makeRecord(_ id: String, content: String) -> MessageRecord {
        MessageStoreObservationHelper.makeRecord(localId: id, conversationId: conversationId, content: content)
    }

    func test_aPreparedConversion_isServedAsIs() throws {
        let store = try makeStore()
        let record = makeRecord("m1", content: "Bonjour")
        let prepared = MessageDomainPreparation.Prepared(
            localId: record.localId, version: record.changeVersion,
            message: makeRecord("m1", content: "préparé").toMessage(currentUserId: viewerId)
        )

        store.prime([prepared])
        store.apply(records: [record])

        XCTAssertEqual(store.domainMessages(currentUserId: viewerId).map(\.content), ["préparé"])
    }

    func test_aPreparationOfAnotherVersion_isNotServed() throws {
        let store = try makeStore()
        let record = makeRecord("m1", content: "Bonjour")
        let prepared = MessageDomainPreparation.Prepared(
            localId: record.localId, version: record.changeVersion + 1,
            message: makeRecord("m1", content: "périmé").toMessage(currentUserId: viewerId)
        )

        store.prime([prepared])
        store.apply(records: [record])

        XCTAssertEqual(store.domainMessages(currentUserId: viewerId).map(\.content), ["Bonjour"])
    }

    func test_preparation_rendersWhatTheMainThreadConversionRenders() async {
        let records = [makeRecord("m1", content: "Bonjour"), makeRecord("m2", content: "Salut")]

        let prepared = await MessageDomainPreparation.prepare(records, currentUserId: viewerId)

        XCTAssertEqual(prepared.map(\.localId), ["m1", "m2"])
        XCTAssertEqual(prepared.map(\.message.content), records.map { $0.toMessage(currentUserId: viewerId).content })
        XCTAssertEqual(prepared.map(\.version), records.map(\.changeVersion))
    }
}
