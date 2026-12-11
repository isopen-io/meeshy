import CryptoKit
import Foundation
import MeeshyCore
import XCTest
@testable import MeeshySDK

/// Le réseau des témoins du magasin des stickers : une FILE de réponses par adresse absolue, servie dans
/// l'ordre et comptée, et chaque requête reçue gardée avec ses en-têtes. Aucune requête ne quitte
/// l'appareil : une adresse sans réponse rend `notConnectedToInternet`. Chaque témoin prend un hôte à lui
/// (`StickerStoreStub.host()`), si bien que deux témoins ne se partagent jamais une file.
final class StickerStoreStubProtocol: URLProtocol {

    struct Reply: Sendable {
        var status: Int
        var body: Data = Data()
        var headers: [String: String] = [:]
        var failure: URLError.Code?
        var delay: TimeInterval = 0

        static func ok(_ body: Data, headers: [String: String] = [:]) -> Reply {
            Reply(status: 200, body: body, headers: headers)
        }

        static func status(_ status: Int) -> Reply { Reply(status: status) }

        static func offline() -> Reply { Reply(status: 0, failure: .notConnectedToInternet) }
    }

    private struct Registry {
        var queues: [String: [Reply]] = [:]
        var received: [URLRequest] = []
    }

    private static let registry = Locked(uncheckedState: Registry())

    static func enqueue(_ replies: [Reply], for url: String) {
        registry.mutateUnchecked { $0.queues[url, default: []].append(contentsOf: replies) }
    }

    static func requests(to url: String) -> [URLRequest] {
        registry.mutateUnchecked { $0.received.filter { $0.url?.absoluteString == url } }
    }

    static func hits(_ url: String) -> Int { requests(to: url).count }

    /// Les requêtes reçues par un hôte, toutes adresses confondues.
    static func requests(onHost host: String) -> [URLRequest] {
        registry.mutateUnchecked { $0.received.filter { $0.url?.host == host } }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let url = request.url?.absoluteString ?? ""
        let reply = Self.registry.mutateUnchecked { registry -> Reply in
            registry.received.append(request)
            guard var queue = registry.queues[url], !queue.isEmpty else { return .offline() }
            let next = queue.removeFirst()
            registry.queues[url] = queue
            return next
        }
        if reply.delay > 0 { Thread.sleep(forTimeInterval: reply.delay) }
        if let failure = reply.failure {
            client?.urlProtocol(self, didFailWithError: URLError(failure))
            return
        }
        guard let address = request.url,
              let response = HTTPURLResponse(url: address, statusCode: reply.status, httpVersion: "HTTP/1.1",
                                             headerFields: reply.headers) else { return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: reply.body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

/// Les briques des témoins : un hôte neuf, une session qui ne parle qu'au faux réseau, un dossier jetable,
/// des actifs et des manifestes VALIDES (ils passent le juge du format).
enum StickerStoreStub {

    static func host() -> String { "s\(UUID().uuidString.lowercased().prefix(12)).sticker-store.test" }

    static func apiBaseURL(_ host: String) -> String { "https://\(host)/api/v1" }

    static func transport() -> URLSessionStickerPackTransport {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.protocolClasses = [StickerStoreStubProtocol.self]
        return URLSessionStickerPackTransport(session: URLSession(configuration: configuration))
    }

    static func directory() throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("sticker-store-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    static func sha256(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    /// Un actif de `size` octets, et la variante `*` qui l'adresse.
    static func asset(_ seed: String, size: Int = 1_024, format: StickerAssetFormat = .lottie,
                      lang: String = "*") -> (data: Data, variant: StickerPackVariant) {
        let unit = Array(seed.utf8)
        let data = Data((0..<size).map { unit[$0 % unit.count] })
        return (data, StickerPackVariant(lang: lang, format: format, sha256: sha256(data), bytes: data.count))
    }

    static func assetURL(_ host: String, _ variant: StickerPackVariant) -> String {
        "https://\(host)/api/v1/pack-assets/\(variant.sha256.prefix(16)).\(variant.format.rawValue)"
    }

    static func manifestURL(_ host: String, _ key: StickerPackRevisionKey) -> String {
        "https://\(host)/api/v1/sticker-packs/\(key.slug)/revisions/\(key.rev)"
    }

    static func installedURL(_ host: String) -> String {
        "https://\(host)/api/v1/sticker-packs/installed/revisions"
    }

    static func key(_ slug: String, _ rev: Int) -> StickerPackRevisionKey {
        guard let key = StickerPackRevisionKey(slug: slug, rev: rev) else { preconditionFailure("\(slug)@\(rev)") }
        return key
    }

    /// Les octets d'un manifeste valide : trois items, chacun d'une variante `*` dont l'actif est donné ou inventé.
    static func manifest(_ slug: String, rev: Int, variants: [StickerPackVariant] = []) -> Data {
        let served = variants + (variants.count..<3).map { asset("\(slug)-\(rev)-\($0)").variant }
        let items: [[String: Any]] = served.enumerated().map { index, variant in
            [
                "key": "item-\(index)",
                "titles": ["fr": "Item \(index)"],
                "alt": "🙂",
                "meaning": ["keywords": ["fr": ["mot"]]],
                "variants": [["lang": variant.lang, "format": variant.format.rawValue,
                              "sha256": variant.sha256, "bytes": variant.bytes]],
            ]
        }
        let manifest: [String: Any] = [
            "pack": slug,
            "rev": rev,
            "publisher": ["slug": "meeshy", "name": "Meeshy", "verified": true, "official": true],
            "names": ["fr": ["name": "Pack \(slug)", "description": "Le pack \(slug)"]],
            "items": items,
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: manifest, options: [.sortedKeys]) else {
            preconditionFailure("manifeste illisible")
        }
        return data
    }

    /// La réponse de la passerelle pour un manifeste : ses octets, et son empreinte en ETag fort.
    static func manifestReply(_ data: Data) -> StickerStoreStubProtocol.Reply {
        .ok(data, headers: ["ETag": "\"\(sha256(data))\"", "Content-Type": "application/json; charset=utf-8"])
    }

    /// La réponse de `GET /sticker-packs/installed/revisions` : l'enveloppe de `sendSuccess`, et son ETag.
    static func installedReply(_ keys: [StickerPackRevisionKey], etag: String) -> StickerStoreStubProtocol.Reply {
        let revisions = keys.map { ["slug": $0.slug, "rev": $0.rev] as [String: Any] }
        let envelope: [String: Any] = ["success": true, "data": ["revisions": revisions]]
        let body = (try? JSONSerialization.data(withJSONObject: envelope)) ?? Data()
        return .ok(body, headers: ["ETag": etag, "Content-Type": "application/json"])
    }
}

extension XCTestCase {
    /// Le corps jette `expected`, et rien d'autre.
    func assertStickerStoreError<T>(_ expected: StickerStoreError, file: StaticString = #filePath, line: UInt = #line,
                                    _ body: () async throws -> T) async {
        do {
            _ = try await body()
            XCTFail("aucune erreur, \(expected) attendue", file: file, line: line)
        } catch let error as StickerStoreError {
            XCTAssertEqual(error, expected, file: file, line: line)
        } catch {
            XCTFail("\(error) au lieu de \(expected)", file: file, line: line)
        }
    }
}
