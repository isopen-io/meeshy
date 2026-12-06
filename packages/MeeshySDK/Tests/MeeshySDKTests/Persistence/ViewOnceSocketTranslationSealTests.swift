import XCTest
import GRDB
@testable import MeeshySDK

/// Attaque (audit #19352, reprise-ios 1488b48e67) : la traduction d'une vue unique arrivée par le SOCKET
/// survit, seule copie en clair, au scellement appris par le REST (`consumedByMe`).
/// Attendu : VERT sur origin/dev (protects() retenait la traduction), ROUGE sur la branche du lot.
/// A poser dans packages/MeeshySDK/Tests/MeeshySDKTests/Persistence/ (non execute : pas de chaine Swift ici).
final class ViewOnceSocketTranslationSealTests: XCTestCase {

    private static let conversationId = "6ab16c0b67c87be0efa9a50e"
    private static let messageId = "6ab3e5ac5654dc8abab48f35"
    private static let senderId = "6a9e11d7c2b84f0193ac55e1"
    private static let reader = "6a9e11d7c2b84f0193ac55e2"

    private static func payload(consumedByMe: Bool?) -> String {
        let consumed = consumedByMe.map { ",\"consumedByMe\":\($0)" } ?? ""
        return """
        {"id":"\(messageId)","conversationId":"\(conversationId)","senderId":"\(senderId)",
         "content":"meet me at 10pm, 12 X street","messageType":"text","messageSource":"user",
         "isViewOnce":true,"isBlurred":false,"effectFlags":4,"isEncrypted":false\(consumed),
         "createdAt":"2026-09-23T14:43:24.000Z","updatedAt":"2026-09-23T14:43:24.000Z"}
        """
    }

    private func decode(_ json: String) throws -> APIMessage {
        try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data(json.utf8))
    }

    func test_socketTranslationOfAViewOnce_doesNotOutliveARestSeal() async throws {
        let db = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: db)
        let actor = MessagePersistenceActor(dbWriter: db)

        try await actor.upsertFromAPIMessages([try decode(Self.payload(consumedByMe: nil))])
        try await MessageEnrichmentWriter.save([
            TranslationData(id: "t-fr", messageId: Self.messageId, sourceLanguage: "en", targetLanguage: "fr",
                            translatedContent: "rendez-vous a 22 h, 12 rue X", translationModel: "nllb")
        ], into: actor)

        try await actor.upsertFromAPIMessages([try decode(Self.payload(consumedByMe: true))])

        let row = try XCTUnwrap(try actor.messages(for: Self.conversationId, limit: 10).first)
        XCTAssertEqual(row.toMessage(currentUserId: Self.reader).content, "", "le texte est scelle")
        let translations: Int = try await db.read { try TranslationRecord.fetchCount($0) }
        XCTAssertEqual(translations, 0,
                       "la traduction d'une vue unique ouverte ne survit pas au texte qu'elle double")
    }
}
