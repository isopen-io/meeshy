import XCTest
@testable import MeeshySDK

/// #24604 — `GET /conversations/:id` sert `openCommunity` (#24603) : le salon
/// d'une communauté ouverte élargit la portée `@` à l'annuaire. Le client le
/// lit, le porte sur la conversation et le garde en cache ; absent, rien.
final class ConversationOpenCommunityTests: XCTestCase {

    private func decodeAPIConversation(_ json: String) throws -> APIConversation {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(APIConversation.self, from: Data(json.utf8))
    }

    func test_decode_servedTrue_reachesTheConversation() throws {
        let api = try decodeAPIConversation(#"{"id":"c1","type":"group","communityId":"k1","createdAt":"2026-12-01T00:00:00Z","openCommunity":true}"#)

        XCTAssertEqual(api.openCommunity, true)
        XCTAssertEqual(api.toConversation(currentUserId: "me").openCommunity, true)
    }

    func test_decode_servedFalse_staysFalse() throws {
        let api = try decodeAPIConversation(#"{"id":"c1","type":"group","communityId":"k1","createdAt":"2026-12-01T00:00:00Z","openCommunity":false}"#)

        XCTAssertEqual(api.toConversation(currentUserId: "me").openCommunity, false)
    }

    func test_decode_absentKey_isUnknown() throws {
        let api = try decodeAPIConversation(#"{"id":"c1","type":"group","createdAt":"2026-12-01T00:00:00Z"}"#)

        XCTAssertNil(api.toConversation(currentUserId: "me").openCommunity)
    }

    func test_cacheRoundTrip_keepsTheOpenness() throws {
        var conversation = MeeshyConversation(
            id: "c1", identifier: "salon", type: .group,
            lastMessageAt: Date(timeIntervalSince1970: 1_700_000_000),
            createdAt: Date(timeIntervalSince1970: 1_700_000_000),
            updatedAt: Date(timeIntervalSince1970: 1_700_000_000)
        )
        conversation.openCommunity = true

        let decoded = try JSONDecoder().decode(MeeshyConversation.self, from: JSONEncoder().encode(conversation))

        XCTAssertEqual(decoded.openCommunity, true)
    }

    func test_cacheRowOfAnEarlierVersion_decodesWithoutOpenness() throws {
        let conversation = MeeshyConversation(
            id: "c1", identifier: "salon", type: .group,
            lastMessageAt: Date(timeIntervalSince1970: 1_700_000_000),
            createdAt: Date(timeIntervalSince1970: 1_700_000_000),
            updatedAt: Date(timeIntervalSince1970: 1_700_000_000)
        )

        let decoded = try JSONDecoder().decode(MeeshyConversation.self, from: JSONEncoder().encode(conversation))

        XCTAssertNil(decoded.openCommunity)
    }
}
