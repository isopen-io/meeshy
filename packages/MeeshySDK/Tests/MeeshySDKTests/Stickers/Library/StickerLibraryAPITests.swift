import Foundation
import XCTest
@testable import MeeshySDK

/// **Une requête de bibliothèque parle au nom du compte CAPTURÉ, vers SON serveur (#23150, #21244)** : un
/// changement de compte ou d'environnement pendant qu'elle est en vol ne la redirige jamais.
final class StickerLibraryAPITests: XCTestCase {

    /// Un transport figé qui retient ce qu'on lui a demandé et rend la réponse donnée.
    private final class RecordingPinned: PinnedRequesting, @unchecked Sendable {
        private let lock = NSLock()
        private var calls: [(path: String, method: String, body: Data?, token: String, origin: String?)] = []
        let reply: Data

        init(reply: Data) { self.reply = reply }

        var recorded: [(path: String, method: String, body: Data?, token: String, origin: String?)] {
            lock.withLock { calls }
        }

        func requestPinned<T: Decodable>(_ endpoint: any MeeshyEndpoint, method: String, body: Data?,
                                         headers: [String: String], bearerToken: String) async throws -> T {
            lock.withLock { calls.append((endpoint.path, method, body, bearerToken, nil)) }
            return try JSONDecoder().decode(T.self, from: reply)
        }

        func requestPinned<T: Decodable>(_ endpoint: any MeeshyEndpoint, method: String, body: Data?,
                                         headers: [String: String], bearerToken: String, serverOrigin: String) async throws -> T {
            lock.withLock { calls.append((endpoint.path, method, body, bearerToken, serverOrigin)) }
            return try JSONDecoder().decode(T.self, from: reply)
        }
    }

    func test_resolve_speaksWithTheCapturedTokenToItsOwnServer() async throws {
        let pinned = RecordingPinned(reply: Data(#"{"success":true,"data":{"id":null}}"#.utf8))
        let api = StickerLibraryAPI(pinned: pinned)
        let key = StickerSourceKey.genmoji(contentIdentifier: "G-1")!

        let id = try await api.resolve(key, account: .testB)

        let call = try XCTUnwrap(pinned.recorded.first)
        XCTAssertNil(id)
        XCTAssertEqual(call.path, "/api/v1/stickers/resolve")
        XCTAssertEqual(call.method, "POST")
        XCTAssertEqual(call.token, "token-b")
        XCTAssertEqual(call.origin, "https://b.example")
        let body = try XCTUnwrap(call.body.flatMap { try JSONSerialization.jsonObject(with: $0) as? [String: String] })
        XCTAssertEqual(body, ["sourceKey": "genmoji:G-1"])
    }

    func test_resolve_knownSource_returnsItsOpaqueID() async throws {
        let id = String(repeating: "a", count: 32)
        let pinned = RecordingPinned(reply: Data(#"{"success":true,"data":{"id":"\#(id)"}}"#.utf8))
        let resolved = try await StickerLibraryAPI(pinned: pinned).resolve(StickerSourceKey.bytes(Data([1])), account: .testA)
        XCTAssertEqual(resolved, id)
    }
}
