import Foundation
import XCTest
@testable import MeeshySDK

/// **#23147, lot I3 — une référence ne se lit JAMAIS sur le site web.** Un sticker par référence se résout par le
/// manifeste de sa version et l'actif de sa variante, servis par la passerelle (`/api/v1/sticker-packs/…`,
/// `/api/v1/pack-assets/…`). Les fichiers `/stickers/…` du site (index des films, catalogue, combinations.json)
/// ne servent plus que les messages hérités. Le réseau est un `URLProtocol` : aucune requête ne quitte l'appareil.
final class StickerRefNoWebOriginTests: XCTestCase {

    private typealias Stub = StickerStoreStub

    private var directories: [URL] = []

    override func tearDown() {
        directories.forEach { try? FileManager.default.removeItem(at: $0) }
        directories = []
        super.tearDown()
    }

    private func makeDirectory() throws -> URL {
        let url = try Stub.directory()
        directories.append(url)
        return url
    }

    func test_aPackReference_isReadFromTheGatewayOnly() async throws {
        let host = Stub.host()
        let (bytes, variant) = Stub.asset("mee-salut")
        let key = Stub.key("mee", 1)
        StickerStoreStubProtocol.enqueue([Stub.manifestReply(Stub.manifest("mee", rev: 1, variants: [variant]))],
                                         for: Stub.manifestURL(host, key))
        StickerStoreStubProtocol.enqueue([.ok(bytes)], for: Stub.assetURL(host, variant))
        let revisions = StickerPackRevisionStore(directory: try makeDirectory(), prefilled: nil, transport: Stub.transport(),
                                                 apiBaseURL: { Stub.apiBaseURL(host) }, retry: .immediate)
        let assets = StickerAssetStore(directory: try makeDirectory(), prefilled: nil, transport: Stub.transport(),
                                       apiBaseURL: { Stub.apiBaseURL(host) }, retry: .immediate)
        let loader = StickerRefLoader(revisions: revisions, assets: assets, userStickers: StubUserStickers())
        let ref = try XCTUnwrap(PackStickerRef(pack: "mee", rev: 1, key: "item-0", alt: "🙂"))

        let artwork = await loader.artwork(for: .pack(ref), prism: ["fr"])

        guard case .pack(let pack) = artwork else { return XCTFail("attendu l'actif du pack, obtenu \(artwork)") }
        XCTAssertEqual(pack.data, bytes)
        let paths = StickerStoreStubProtocol.requests(onHost: host).compactMap { $0.url?.path }
        XCTAssertFalse(paths.isEmpty)
        XCTAssertTrue(paths.allSatisfy { $0.hasPrefix("/api/v1/") }, "une référence ne se lit que sur la passerelle : \(paths)")
        XCTAssertFalse(paths.contains { $0.contains("/stickers/") }, "aucun fichier du site pour une référence : \(paths)")
    }

    func test_anEmojiReference_readsNothing() async throws {
        let host = Stub.host()
        let revisions = StickerPackRevisionStore(directory: try makeDirectory(), prefilled: nil, transport: Stub.transport(),
                                                 apiBaseURL: { Stub.apiBaseURL(host) }, retry: .immediate)
        let assets = StickerAssetStore(directory: try makeDirectory(), prefilled: nil, transport: Stub.transport(),
                                       apiBaseURL: { Stub.apiBaseURL(host) }, retry: .immediate)
        let loader = StickerRefLoader(revisions: revisions, assets: assets, userStickers: StubUserStickers())
        let emoji = try XCTUnwrap(EmojiStickerRef(glyph: "🎉"))

        let artwork = await loader.artwork(for: .emoji(emoji), prism: ["fr"])

        XCTAssertEqual(artwork, .glyph("🎉"))
        XCTAssertTrue(StickerStoreStubProtocol.requests(onHost: host).isEmpty)
    }
}
