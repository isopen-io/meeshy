import XCTest
@testable import MeeshySDK

/// Les fils lus par `GET /social/posts?scope=…` (#26655).
final class SocialPostsReadTests: XCTestCase {

    private let canonical = "/social/posts"
    private let emptyPage = #"{"success":true,"data":[]}"#

    private func makeSUT() throws -> (reader: SocialPostsRead, api: MockAPIClient) {
        let suite = "social-posts-read.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        addTeardownBlock { UserDefaults().removePersistentDomain(forName: suite) }
        let api = MockAPIClient()
        api.stubWire(canonical, json: emptyPage)
        return (SocialPostsRead(api: api, capabilities: GatewayCapabilityMemory(defaults: defaults)), api)
    }

    private func query(_ api: MockAPIClient) -> [String: String] {
        let items = api.lastRequest?.queryItems ?? []
        return Dictionary(uniqueKeysWithValues: items.map { ($0.name, $0.value ?? "") })
    }

    func test_eachFeed_isAskedAtTheCanonicalAddress_withItsOwnParameters() async throws {
        let since = Date(timeIntervalSince1970: 1_800_000_000)
        let expected: [(SocialPostsRead.Scope, [String: String])] = [
            (.home, ["scope": "home"]),
            (.reels(seed: "r1"), ["scope": "reels", "seed": "r1"]),
            (.reels(seed: nil), ["scope": "reels"]),
            (.stories(updatedSince: since), ["scope": "stories", "updatedSince": WireDate.string(from: since)]),
            (.statuses(discover: false), ["scope": "statuses"]),
            (.statuses(discover: true), ["scope": "statuses", "audience": "public"]),
            (.bookmarks, ["scope": "bookmarks"]),
        ]
        for (scope, own) in expected {
            let (reader, api) = try makeSUT()

            _ = try await reader.page(scope, cursor: "c1", limit: 15)

            XCTAssertEqual(api.requests.map(\.endpoint), [canonical])
            XCTAssertEqual(query(api), own.merging(["limit": "15", "cursor": "c1"]) { $1 })
        }
    }

    func test_anOlderGateway_isReadAtTheHistoricalAddress_andTheCanonicalOneIsNotAskedAgain() async throws {
        let (reader, api) = try makeSUT()
        api.stubError(canonical, error: MeeshyError.server(
            statusCode: 404, message: "Route GET:/api/v1/social/posts?scope=reels&limit=20 not found"
        ))
        api.stubWire("/posts/feed/reels", json: emptyPage)
        api.stubWire("/posts/feed", json: emptyPage)

        _ = try await reader.page(.reels(seed: "r1"), cursor: nil, limit: 20)
        XCTAssertEqual(query(api), ["limit": "20", "seed": "r1"])
        _ = try await reader.page(.home, cursor: nil, limit: 20)

        XCTAssertEqual(api.requests.map(\.endpoint), [canonical, "/posts/feed/reels", "/posts/feed"])
    }

    func test_aRefusalThatIsNotAMissingRoute_isNotReadElsewhere() async throws {
        let (reader, api) = try makeSUT()
        api.stubError(canonical, error: MeeshyError.server(statusCode: 503, message: "Service unavailable"))

        do {
            _ = try await reader.page(.home, cursor: nil, limit: 20)
            XCTFail("le refus doit remonter")
        } catch {
            XCTAssertEqual(api.requestCount, 1)
        }
    }

    /// Les stories disparues arrivent sous `deletedIds` : le plateau les purge sous le nom qu'il lit.
    func test_storyTombstones_ofTheCanonicalAddress_reachTheTray() async throws {
        let (reader, api) = try makeSUT()
        api.stubWire(canonical, json: #"{"success":true,"data":[],"meta":{"deletedIds":["s1"],"deletedIdsTruncated":true,"feedRequestId":"f1"}}"#)

        let page = try await reader.page(.stories(updatedSince: Date()), cursor: nil, limit: 50)

        XCTAssertEqual(page.meta?.deletedStoryIds, ["s1"])
        XCTAssertEqual(page.meta?.deletedStoryIdsTruncated, true)
        XCTAssertEqual(page.meta?.feedRequestId, "f1")
    }
}
