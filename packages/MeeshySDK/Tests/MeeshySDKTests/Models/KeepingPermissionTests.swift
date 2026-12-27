import XCTest
@testable import MeeshySDK

/// **La permission de garder le rendu se lit sur la charge servie** (#22821) : sur la publication ET sur celle
/// qu'elle republie, absente = refus.
final class KeepingPermissionTests: XCTestCase {

    private func decode(own: String?, source: String?) async throws -> APIPost {
        let ownField = own.map { #""allowKeeping":\#($0),"# } ?? ""
        let sourceField = source.map { #""allowKeeping":\#($0),"# } ?? ""
        let wire = #"""
        {"id":"6aeb00fe31240d07248a0d69","type":"POST","visibility":"PUBLIC","content":null,\#(ownField)"createdAt":"2026-11-04T09:55:10.287Z","author":{"id":"6ada27bf28983c39d9838be9","username":"auteur"},"repostOf":{"id":"6aea9043674bc60d1d3ff682","type":"STORY",\#(sourceField)"content":null,"author":{"id":"6ada27bf28983c39d9838be8","username":"source"},"createdAt":"2026-11-04T01:54:11.924Z"}}
        """#
        return try await APIClient.decodeOffMain(APIPost.self, from: Data(wire.utf8))
    }

    private func json(_ value: some Encodable) throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? [String: Any])
    }

    func test_decode_carriesEachPermissionToItsOwnPublication() async throws {
        let post = try await decode(own: "false", source: "true").toFeedPost()

        XCTAssertFalse(post.allowKeeping)
        XCTAssertEqual(post.repost?.allowKeeping, true)
    }

    func test_decode_withoutTheField_refuses() async throws {
        let post = try await decode(own: nil, source: nil).toFeedPost()

        XCTAssertFalse(post.allowKeeping)
        XCTAssertEqual(post.repost?.allowKeeping, false)
    }

    /// Le cache du fil est un `FeedPost` encodé : la permission y survit, et une ligne ancienne refuse.
    func test_cachedPost_keepsThePermission() async throws {
        let post = try await decode(own: "true", source: nil).toFeedPost()

        let relu = try JSONDecoder().decode(FeedPost.self, from: JSONEncoder().encode(post))

        XCTAssertTrue(relu.allowKeeping)
    }

    /// Une story déjà en cache porte encore `sourceAllowKeeping`, retiré du modèle (#26501) : elle se lit entière, et le
    /// champ ne se réécrit pas.
    func test_cachedStory_withTheRetiredSourcePermission_stillReads() throws {
        var story = StoryItem(id: "6aeb00fe31240d07248a0d70", content: "Bonjour", repostOfId: "6aea9043674bc60d1d3ff682")
        story.allowKeeping = true
        var row = try json(story)
        row["sourceAllowKeeping"] = true

        let relue = try JSONDecoder().decode(StoryItem.self, from: JSONSerialization.data(withJSONObject: row))

        XCTAssertEqual(relue.id, story.id)
        XCTAssertEqual(relue.content, "Bonjour")
        XCTAssertEqual(relue.repostOfId, story.repostOfId)
        XCTAssertEqual(relue.allowKeeping, true)
        XCTAssertNil(try json(relue)["sourceAllowKeeping"])
    }

    func test_bodies_carryThePermissionOnlyWhenAsked() throws {
        XCTAssertEqual(try json(CreateStoryRequest(content: "x", allowKeeping: true))["allowKeeping"] as? Bool, true)
        XCTAssertNil(try json(CreateStoryRequest(content: "x"))["allowKeeping"])
        XCTAssertEqual(try json(UpdatePostRequest(allowKeeping: false))["allowKeeping"] as? Bool, false)
        XCTAssertNil(try json(UpdatePostRequest(content: "x"))["allowKeeping"])
    }

    func test_setAllowKeeping_putsOneField_andReturnsTheWrittenState() async throws {
        let mock = MockAPIClient()
        mock.stubWire("/posts/p1", json: #"{"success":true,"data":{"id":"p1","type":"POST","visibility":"PUBLIC","allowKeeping":true,"createdAt":"2026-11-04T09:55:10.287Z","author":{"id":"a1","username":"auteur"}}}"#)

        let written = try await PostService(api: mock).setAllowKeeping(postId: "p1", allowed: true)

        XCTAssertTrue(written)
        XCTAssertEqual(mock.lastRequest?.method, "PUT")
        XCTAssertEqual(mock.lastRequest?.bodyJSON?.count, 1, "tout le reste est omis, donc inchangé")
    }
}
