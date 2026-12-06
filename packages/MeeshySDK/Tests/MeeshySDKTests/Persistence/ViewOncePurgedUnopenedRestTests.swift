import XCTest
import GRDB
@testable import MeeshySDK

/// Une vue unique JAMAIS ouverte par ce lecteur, purgée par la passerelle (plafond de rétention #7450), dont
/// l'appareil n'apprend la purge QUE par le REST : l'annonce `message:view-once-purged` est restée dans une file de
/// remise échue (48 h) ou rognée (500 entrées). La passerelle sert `purged: true` (#11269) avec un texte vide, des
/// traductions et pièces vides. La ligne se scelle alors, et tout ce qui doublait son contenu part avec lui : sa
/// traduction (base canonique), sa pièce, et ses copies du cache de 24 h.
///
/// `isFullyConsumed` ne dit PAS la purge : il est vrai chez l'auteur pendant la grâce, sans purge — la ligne n'y
/// est jamais scellée sur ce seul signal.
final class ViewOncePurgedUnopenedRestTests: XCTestCase {

    private static let conversationId = "6ab16c0b67c87be0efa9a50e"
    private static let messageId = "6ab3e5ac5654dc8abab48f36"
    private static let senderId = "6a9e11d7c2b84f0193ac55e1"
    private static let reader = "6a9e11d7c2b84f0193ac55e2"

    private static let unopened = """
    {"id":"\(messageId)","conversationId":"\(conversationId)","senderId":"\(senderId)",
     "content":"meet me at 10pm, 12 X street","messageType":"text","messageSource":"user",
     "isViewOnce":true,"isBlurred":false,"effectFlags":4,"isEncrypted":false,"consumedByMe":false,
     "attachments":[{"id":"att-1","fileName":"a.jpg","originalName":"a.jpg","mimeType":"image/jpeg","fileSize":10,"fileUrl":"https://x/a.jpg"}],
     "createdAt":"2026-09-23T14:43:24.000Z","updatedAt":"2026-09-23T14:43:24.000Z"}
    """

    private static func servedAfterDeath(purged: Bool) -> String {
        let flag = purged ? ",\"purged\":true" : ""
        return """
        {"id":"\(messageId)","conversationId":"\(conversationId)","senderId":"\(senderId)",
         "content":"","translations":[],"attachments":[],"messageType":"text","messageSource":"user",
         "isViewOnce":true,"isBlurred":false,"effectFlags":4,"isEncrypted":false,
         "consumedByMe":false,"isFullyConsumed":true\(flag),
         "createdAt":"2026-09-23T14:43:24.000Z","updatedAt":"2026-09-30T14:43:24.000Z"}
        """
    }

    private func decode(_ json: String) throws -> APIMessage {
        try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data(json.utf8))
    }

    private func seededActor() async throws -> (DatabaseQueue, MessagePersistenceActor) {
        let db = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: db)
        let actor = MessagePersistenceActor(dbWriter: db)
        try await actor.upsertFromAPIMessages([try decode(Self.unopened)])
        try await MessageEnrichmentWriter.save([
            TranslationData(id: "t-fr", messageId: Self.messageId, sourceLanguage: "en", targetLanguage: "fr",
                            translatedContent: "rendez-vous a 22 h, 12 rue X", translationModel: "nllb")
        ], into: actor)
        let before = try await db.read { try TranslationRecord.fetchCount($0) }
        XCTAssertEqual(before, 1, "précondition : une vue unique pas encore ouverte garde sa traduction")
        return (db, actor)
    }

    func test_aViewOncePurgedBeforeItWasOpened_leavesNoTranslationOnceTheRestSaysSo() async throws {
        let (db, actor) = try await seededActor()

        try await actor.upsertFromAPIMessages([try decode(Self.servedAfterDeath(purged: true))])

        let row = try XCTUnwrap(try actor.messages(for: Self.conversationId, limit: 10).first)
        XCTAssertEqual(row.toMessage(currentUserId: Self.reader).content, "")
        let survivors = try await db.read { try TranslationRecord.fetchAll($0).map(\.translatedContent) }
        XCTAssertEqual(survivors, [], "la traduction d'une vue unique purgée ne survit pas au texte qu'elle double")
        XCTAssertNil(row.attachmentsJson, "la pièce d'une vue unique purgée ne survit pas")
        XCTAssertNotNil(row.viewOnceOpenedAt, "la ligne est scellée : la bulle ne se rouvre plus « à ouvrir »")
    }

    func test_aPurgedViewOnce_dropsItsCopyInThe24hTranslationCache() async throws {
        let (_, actor) = try await seededActor()
        await CacheCoordinator.shared.cacheTranslation(TranslationEvent(messageId: Self.messageId, translations: [
            TranslationData(id: "t-fr", messageId: Self.messageId, sourceLanguage: "en", targetLanguage: "fr",
                            translatedContent: "rendez-vous a 22 h, 12 rue X", translationModel: "nllb")
        ]))

        try await actor.upsertFromAPIMessages([try decode(Self.servedAfterDeath(purged: true))])

        let cached = await CacheCoordinator.shared.cachedTranslations(for: Self.messageId)
        XCTAssertNil(cached, "le cache de 24 h n'est pas une seconde copie du clair d'une vue unique purgée")
    }

    func test_isFullyConsumedAlone_doesNotSealARow() async throws {
        let (db, actor) = try await seededActor()

        try await actor.upsertFromAPIMessages([try decode(Self.servedAfterDeath(purged: false))])

        let row = try XCTUnwrap(try actor.messages(for: Self.conversationId, limit: 10).first)
        XCTAssertNil(row.viewOnceOpenedAt, "isFullyConsumed est vrai chez l'auteur pendant la grâce, sans purge")
        let translations = try await db.read { try TranslationRecord.fetchCount($0) }
        XCTAssertEqual(translations, 1)
    }

    func test_aViewOnceServedWithoutAttachments_dropsTheStoredOnes() async throws {
        let (_, actor) = try await seededActor()
        let before = try XCTUnwrap(try actor.messages(for: Self.conversationId, limit: 10).first)
        XCTAssertNotNil(before.attachmentsJson, "précondition")

        try await actor.upsertFromAPIMessages([try decode(Self.servedAfterDeath(purged: false))])

        let row = try XCTUnwrap(try actor.messages(for: Self.conversationId, limit: 10).first)
        XCTAssertNil(row.attachmentsJson, "attachments: [] servi sur une vue unique n'est pas « rien à dire »")
    }
}
