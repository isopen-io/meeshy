import XCTest
@testable import MeeshySDK

/// Le marque-page d'une story (#22636) : la passerelle sert `isBookmarkedByMe`
/// et `bookmarkCount` sur chaque post, story comprise. Ils voyagent du fil au
/// lecteur de stories, et survivent aux copies que le lecteur fabrique.
final class StoryItemBookmarkServedTests: XCTestCase {

    private let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return decoder
    }()

    private func story(_ extra: String) throws -> APIPost {
        try decoder.decode(APIPost.self, from: Data("""
        {"id":"6aa868a7d5f0ce06898b8401","type":"STORY","content":"","createdAt":"2026-12-18T10:00:00Z",
         "author":{"id":"68f33afa8ae497b2054c84e9","username":"auteur"},"media":[]\(extra)}
        """.utf8))
    }

    func test_toStoryGroups_servedBookmark_reachesTheStory() throws {
        let groups = [try story(#","isBookmarkedByMe":true,"bookmarkCount":3"#)].toStoryGroups()
        let item = try XCTUnwrap(groups.first?.stories.first)
        XCTAssertEqual(item.isBookmarkedByMe, true)
        XCTAssertEqual(item.bookmarkCount, 3)
    }

    func test_toStoryGroups_olderServerWithoutTheFields_staysUnknown() throws {
        let item = try XCTUnwrap([try story("")].toStoryGroups().first?.stories.first)
        XCTAssertNil(item.isBookmarkedByMe)
        XCTAssertNil(item.bookmarkCount)
    }

    func test_mergingContentTranslation_keepsTheBookmark() {
        var item = StoryItem(id: "s1", content: "Bonjour")
        item.isBookmarkedByMe = true
        item.bookmarkCount = 4
        let merged = item.mergingContentTranslation(language: "en", content: "Hello")
        XCTAssertEqual(merged.isBookmarkedByMe, true)
        XCTAssertEqual(merged.bookmarkCount, 4)
    }

    func test_codableRoundTrip_keepsTheBookmark() throws {
        var item = StoryItem(id: "s1")
        item.isBookmarkedByMe = false
        item.bookmarkCount = 7
        let decoded = try JSONDecoder().decode(StoryItem.self, from: JSONEncoder().encode(item))
        XCTAssertEqual(decoded.isBookmarkedByMe, false)
        XCTAssertEqual(decoded.bookmarkCount, 7)
    }

    func test_codable_cacheRowWithoutTheFields_decodes() throws {
        let legacy = try JSONEncoder().encode(StoryItem(id: "s1"))
        var json = try XCTUnwrap(JSONSerialization.jsonObject(with: legacy) as? [String: Any])
        json.removeValue(forKey: "isBookmarkedByMe")
        json.removeValue(forKey: "bookmarkCount")
        let decoded = try JSONDecoder().decode(StoryItem.self, from: JSONSerialization.data(withJSONObject: json))
        XCTAssertNil(decoded.isBookmarkedByMe)
    }

    func test_feedPostBridge_carriesTheBookmark() throws {
        var post = try story(#","isBookmarkedByMe":true,"bookmarkCount":2"#).toFeedPost()
        post.isBookmarkedByMe = true
        let item = StoryItem(feedPost: post)
        XCTAssertEqual(item.isBookmarkedByMe, true)
        XCTAssertEqual(item.bookmarkCount, 2)
    }
}
