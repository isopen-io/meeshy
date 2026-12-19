import Testing
import Foundation
@testable import MeeshySDK

/// #10325 — une publication mise hors ligne par la modération ne se rouvre ni
/// ne se republie : la passerelle le dit par un code, l'appareil le relit, et
/// la file durable ne rejoue jamais ces refus.
@Suite("PostAvailabilityRefusal — les refus de modération se lisent et ne se rejouent pas (#10325)")
struct PostAvailabilityRefusalTests {

    private static func forbidden(code: String) -> MeeshyError {
        let body = Data(#"{"success":false,"error":"refusé","code":"\#(code)"}"#.utf8)
        return MeeshyError.forbidden(reason: "refusé", body: body)
    }

    @Test("403 POST_MODERATION_HELD : la publication est retenue hors ligne")
    func moderationHeld() {
        #expect(PostAvailabilityRefusal.from(Self.forbidden(code: "POST_MODERATION_HELD")) == .moderationHeld)
    }

    @Test("403 REPOST_AUDIENCE_BROADER et son ancien nom REPOST_AUDIENCE_WIDENING : même refus")
    func repostAudienceBroader() {
        #expect(PostAvailabilityRefusal.from(Self.forbidden(code: "REPOST_AUDIENCE_BROADER")) == .repostAudienceBroader)
        #expect(PostAvailabilityRefusal.from(Self.forbidden(code: "REPOST_AUDIENCE_WIDENING")) == .repostAudienceBroader)
    }

    @Test("404 POST_NOT_FOUND, opaque ou structuré : la source n'est plus disponible")
    func sourceUnavailable() {
        #expect(PostAvailabilityRefusal.from(MeeshyError.server(statusCode: 404, message: "Post not found")) == .sourceUnavailable)
        let structured = MeeshyError.rejected(APIRejection(statusCode: 404, code: "POST_NOT_FOUND", message: "Post not found"))
        #expect(PostAvailabilityRefusal.from(structured) == .sourceUnavailable)
    }

    @Test("un autre refus n'est pas un refus de disponibilité")
    func otherErrorsAreNotAvailabilityRefusals() {
        #expect(PostAvailabilityRefusal.from(Self.forbidden(code: "SOMETHING_ELSE")) == nil)
        #expect(PostAvailabilityRefusal.from(MeeshyError.forbidden(reason: nil, body: nil)) == nil)
        #expect(PostAvailabilityRefusal.from(MeeshyError.server(statusCode: 500, message: "boom")) == nil)
        #expect(PostAvailabilityRefusal.from(URLError(.notConnectedToInternet)) == nil)
    }

    @Test("la file durable tient ces refus pour définitifs : aucun rejeu")
    func outboxNeverReplaysThem() {
        #expect(OutboxFlusher.isPermanentServerRejection(Self.forbidden(code: "POST_MODERATION_HELD")))
        #expect(OutboxFlusher.isPermanentServerRejection(Self.forbidden(code: "REPOST_AUDIENCE_BROADER")))
        #expect(OutboxFlusher.isPermanentServerRejection(MeeshyError.server(statusCode: 404, message: "Post not found")))
        let structured = MeeshyError.rejected(APIRejection(statusCode: 404, code: "POST_NOT_FOUND", message: "Post not found"))
        #expect(OutboxFlusher.isPermanentServerRejection(structured))
    }
}

/// #10325 — un original privé ou hors ligne n'est plus servi dans la
/// republication d'un autre (`repostOf: null`, `repostOfId` gardé) : la carte
/// se dit « publication d'origine indisponible » au lieu de passer pour un post
/// vide de son reposteur.
@Suite("Republication dont l'original n'est plus servi (#10325)")
struct RepostSourceUnavailableDecodingTests {

    private static func decode(_ json: String) throws -> APIPost {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(APIPost.self, from: Data(json.utf8))
    }

    @Test("repostOf null + repostOfId posé : décodé sans planter, carte « original indisponible »")
    func heldOriginal() throws {
        let post = try Self.decode(#"""
        {"id":"r1","type":"POST","content":"","createdAt":"2026-11-01T00:00:00Z",
         "author":{"id":"a1","username":"alice"},"repostOfId":"src","repostOf":null}
        """#)
        #expect(post.repostOf == nil)
        #expect(post.repostOfId == "src")
        let feed = post.toFeedPost()
        #expect(feed.repost == nil)
        #expect(feed.isRepostSourceUnavailable)
    }

    @Test("une publication ordinaire n'est pas une republication indisponible")
    func ordinaryPost() throws {
        let post = try Self.decode(#"""
        {"id":"p1","type":"POST","content":"salut","createdAt":"2026-11-01T00:00:00Z",
         "author":{"id":"a1","username":"alice"}}
        """#)
        #expect(post.toFeedPost().isRepostSourceUnavailable == false)
    }

    @Test("un original servi n'est pas indisponible")
    func servedOriginal() throws {
        let post = try Self.decode(#"""
        {"id":"r2","type":"POST","content":"","createdAt":"2026-11-01T00:00:00Z",
         "author":{"id":"a1","username":"alice"},"repostOfId":"src",
         "repostOf":{"id":"src","createdAt":"2026-10-31T00:00:00Z","author":{"id":"a2","username":"bob"}}}
        """#)
        #expect(post.toFeedPost().isRepostSourceUnavailable == false)
    }

    @Test("le cache JSON garde l'état « original indisponible »")
    func cacheRoundTrip() throws {
        var feed = FeedPost(author: "alice", content: "")
        feed.isRepostSourceUnavailable = true
        let data = try JSONEncoder().encode(feed)
        let back = try JSONDecoder().decode(FeedPost.self, from: data)
        #expect(back.isRepostSourceUnavailable)
    }
}
