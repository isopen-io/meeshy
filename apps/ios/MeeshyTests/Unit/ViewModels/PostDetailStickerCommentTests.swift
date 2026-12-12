import XCTest
@testable import Meeshy
import MeeshySDK

/// **Le sticker d'un commentaire part PAR SA RÉFÉRENCE** (#23147, forme G4b) : un commentaire à lui seul — ni
/// texte, ni pièce, ni lieu, ni citation —, dessiné aussitôt par la référence, porté et rejoué par la file
/// durable sous le même cmid, retiré si la file ne peut pas le prendre.
@MainActor
final class PostDetailStickerCommentTests: PostDetailViewModelTestCase {

    private static let author = MeeshyUser(id: "00000000000000000000ad01", username: "awa", displayName: "Awa")

    private static func packRef() throws -> StickerReference {
        .pack(try XCTUnwrap(PackStickerRef(pack: "mee", rev: 1, key: "salut", alt: "👋")))
    }

    func test_sendStickerComment_drawsTheReferenceAtOnce_andQueuesItAlone() async throws {
        let queue = MockOfflineQueue()
        let (sut, mock) = makeSUT(offlineQueue: queue)
        mock.getPostResult = .success(Self.makeAPIPost(id: "p1"))
        await sut.loadPost("p1")

        let ref = try Self.packRef()
        let sent = await sut.sendStickerComment(ref, originalLanguage: "fr", author: Self.author)

        XCTAssertTrue(sent)
        let row = try XCTUnwrap(sut.comments.first)
        XCTAssertEqual(row.stickerRef, try Self.packRef(), "la ligne optimiste se dessine par la référence")
        XCTAssertEqual(row.content, "")
        let payload = try XCTUnwrap(queue.enqueueCalls.first?.payload as? CreateCommentPayload)
        XCTAssertEqual(payload.sticker?.ref, try Self.packRef())
        XCTAssertEqual(payload.clientMutationId, row.id, "le rejeu garde le cmid de la ligne")
        XCTAssertNil(payload.localMediaPaths, "zéro pièce, zéro téléversement")
        XCTAssertNil(payload.location)
        XCTAssertNil(payload.quotedPostMediaId)
        XCTAssertEqual(payload.authorId, Self.author.id, "la ligne porte son auteur, que le rejeu confronte au compte")

        let body = try XCTUnwrap(try JSONSerialization.jsonObject(with: CreateCommentBody.encoded(for: payload)) as? [String: Any])
        XCTAssertEqual(((body["sticker"] as? [String: Any])?["ref"] as? [String: Any])?["kind"] as? String, "pack")
        XCTAssertNil(body["attachmentIds"])
        XCTAssertNil(body["quotedPostMedia"])
    }

    func test_sendStickerComment_outboxRefuses_rollsBackTheRow() async throws {
        let queue = MockOfflineQueue()
        queue.enqueueResult = .failure(NSError(domain: "test", code: 500))
        let (sut, mock) = makeSUT(offlineQueue: queue)
        mock.getPostResult = .success(Self.makeAPIPost(id: "p1"))
        await sut.loadPost("p1")

        let ref = try Self.packRef()
        let sent = await sut.sendStickerComment(ref, originalLanguage: "fr", author: Self.author)

        XCTAssertFalse(sent)
        XCTAssertTrue(sut.comments.isEmpty)
    }

    func test_commentBody_withoutSticker_sendsNoStickerKey() throws {
        let payload = CreateCommentPayload(clientMutationId: "cmid_x", postId: "p1", parentCommentId: nil,
                                           content: "salut", originalLanguage: "fr", authorId: "u1")
        let body = try XCTUnwrap(try JSONSerialization.jsonObject(with: CreateCommentBody.encoded(for: payload)) as? [String: Any])
        XCTAssertFalse(body.keys.contains("sticker"))
    }
}
