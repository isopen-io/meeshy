import Foundation
import Testing
@testable import MeeshySDK

/// La carte d'un signet se lit en direct (#26059) : une lecture ordinaire de la publication, dont rien ne reste sur l'appareil.
struct KernelLivePostReaderTests {
    private static let now = Date(timeIntervalSince1970: 1_798_000_000)

    private static func client(token: String? = "jeton") -> (APIClient, URLCache) {
        let configuration = URLSessionConfiguration.ephemeral
        let cache = URLCache(memoryCapacity: 1 << 20, diskCapacity: 0)
        configuration.urlCache = cache
        configuration.protocolClasses = [StickerStoreStubProtocol.self]
        let api = APIClient(urlSession: URLSession(configuration: configuration), replayPause: { _ in })
        api.setTokens(auth: token, anonymous: nil)
        return (api, cache)
    }

    private static func address(_ id: String) -> String {
        PostsEndpoint.byPostId(postId: id).absoluteURLString(apiBaseURL: MeeshyConfig.shared.apiBaseURL)
    }

    private static func post(_ id: String, expiresAt: String? = nil, access: String? = nil) -> Data {
        let extra = [expiresAt.map { "\"expiresAt\":\"\($0)\"" }, access.map { "\"referenceAccess\":\"\($0)\"" }].compactMap { $0 }
        let fields = ["\"id\":\"\(id)\"", "\"type\":\"STORY\"", "\"content\":\"Bonjour\"", "\"createdAt\":\"2026-12-23T10:00:00.000Z\"",
                      "\"author\":{\"id\":\"awa\",\"username\":\"awa\",\"displayName\":\"Awa\"}"] + extra
        return Data("{\"success\":true,\"data\":{\(fields.joined(separator: ","))}}".utf8)
    }

    @Test("une publication servie se montre, sans en-tête du Kernel ni trace sur l'appareil")
    func served() async throws {
        let id = UUID().uuidString, (api, cache) = Self.client()
        StickerStoreStubProtocol.enqueue([.ok(Self.post(id), headers: ["Cache-Control": "max-age=3600"])], for: Self.address(id))

        guard case .served(let post) = await KernelLivePostReader(api: api).read(postId: id) else { Issue.record("refusée"); return }

        #expect(post.id == id)
        #expect(KernelLivePostReader.card(of: post, viewerId: "moi", now: Self.now) == .shown)
        let request = try #require(StickerStoreStubProtocol.requests(to: Self.address(id)).first)
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer jeton")
        #expect(request.allHTTPHeaderFields?.keys.contains { $0.lowercased().contains("kernel") } == false)
        #expect(request.url?.query == nil)
        #expect(cache.cachedResponse(for: request) == nil)
    }

    private static func communityAddress(_ id: String) -> String {
        CommunitiesEndpoint.byId(id: id).absoluteURLString(apiBaseURL: MeeshyConfig.shared.apiBaseURL)
    }

    @Test("une communauté gardée se lit de même : sa réponse ordinaire, sans en-tête du Kernel ni trace")
    func servedCommunity() async throws {
        let id = UUID().uuidString, (api, cache) = Self.client()
        let body = Data("""
        {"success":true,"data":{"id":"\(id)","identifier":"mshy_cuisine","name":"Cuisine","isPrivate":false,"createdBy":"awa",
         "createdAt":"2026-12-23T10:00:00.000Z"}}
        """.utf8)
        StickerStoreStubProtocol.enqueue([.ok(body, headers: ["Cache-Control": "max-age=3600"])], for: Self.communityAddress(id))

        guard case .served(let community) = await KernelLivePostReader(api: api).read(communityId: id) else { Issue.record("refusée"); return }

        #expect(community.name == "Cuisine")
        let request = try #require(StickerStoreStubProtocol.requests(to: Self.communityAddress(id)).first)
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer jeton")
        #expect(request.allHTTPHeaderFields?.keys.contains { $0.lowercased().contains("kernel") } == false)
        #expect(cache.cachedResponse(for: request) == nil)
    }

    @Test("une communauté fermée ou perdue est indisponible, une panne se retente", arguments: [
        (404, KernelKeptCard.unavailable), (403, .unavailable), (401, .signedOut), (503, .unreachable),
    ])
    func refusedCommunity(status: Int, expected: KernelKeptCard) async {
        let id = UUID().uuidString, (api, _) = Self.client()
        StickerStoreStubProtocol.enqueue([.init(status: status, body: Data(#"{"success":false}"#.utf8))], for: Self.communityAddress(id))
        guard case .refused(let card) = await KernelLivePostReader(api: api).read(communityId: id) else { Issue.record("servie"); return }
        #expect(card == expected)
    }

    @Test("chaque refus dit sa raison, et une panne n'est jamais une suppression", arguments: [
        (404, #"{"success":false,"code":"POST_DELETED"}"#, KernelKeptCard.deleted),
        (404, #"{"success":false,"code":"POST_NOT_FOUND"}"#, .unavailable),
        (404, #"{"success":false,"code":"POST_NOT_FOUND","reason":"SESSION_NOT_RECOGNIZED"}"#, .signedOut),
        (403, #"{"success":false}"#, .unavailable),
        (401, #"{"success":false}"#, .signedOut),
        (503, "", .unreachable),
        (429, #"{"success":false}"#, .unreachable),
        (200, "{", .unreachable),
    ])
    func refused(status: Int, body: String, expected: KernelKeptCard) async {
        let id = UUID().uuidString, (api, _) = Self.client()
        StickerStoreStubProtocol.enqueue([.init(status: status, body: Data(body.utf8))], for: Self.address(id))
        guard case .refused(let card) = await KernelLivePostReader(api: api).read(postId: id) else { Issue.record("servie"); return }
        #expect(card == expected)
    }

    @Test("sans réseau, « Impossible de charger » ; sans session, rien ne part")
    func silent() async {
        let id = UUID().uuidString
        guard case .refused(.unreachable) = await KernelLivePostReader(api: Self.client().0).read(postId: id) else { Issue.record("réseau"); return }
        let other = UUID().uuidString
        guard case .refused(.signedOut) = await KernelLivePostReader(api: Self.client(token: nil).0).read(postId: other) else { Issue.record("session"); return }
        #expect(StickerStoreStubProtocol.hits(Self.address(other)) == 0)
    }

    @Test("l'échéance se relit à chaque affichage, et l'auteur garde la sienne")
    func expiry() async {
        let id = UUID().uuidString, (api, _) = Self.client()
        StickerStoreStubProtocol.enqueue([.ok(Self.post(id, expiresAt: "2026-12-23T10:00:00.000Z", access: "granted"))], for: Self.address(id))
        guard case .served(let post) = await KernelLivePostReader(api: api).read(postId: id) else { Issue.record("refusée"); return }
        let before = Date(timeIntervalSince1970: 1_700_000_000), after = Date(timeIntervalSince1970: 1_900_000_000)
        #expect(KernelLivePostReader.card(of: post, viewerId: "moi", now: before) == .shown)
        #expect(KernelLivePostReader.card(of: post, viewerId: "moi", now: after) == .opensElsewhere)
        #expect(KernelLivePostReader.card(of: post, viewerId: "awa", now: after) == .shown)
        #expect(KernelLivePostReader.card(of: post, viewerId: nil, now: after) == .opensElsewhere)
    }

    @Test("une image se lit en mémoire seulement, et le jeton ne part jamais ailleurs que chez Meeshy")
    func images() async {
        let foreign = "https://\(StickerStoreStub.host())/a.jpg", (api, cache) = Self.client()
        StickerStoreStubProtocol.enqueue([.ok(Data([1, 2, 3]), headers: ["Cache-Control": "max-age=3600"]), .status(404)], for: foreign)
        let reader = KernelLivePostReader(api: api)
        #expect(await reader.image(foreign) == Data([1, 2, 3]))
        #expect(await reader.image(foreign) == nil)
        let sent = StickerStoreStubProtocol.requests(to: foreign)
        #expect(sent.count == 2)
        #expect(sent.allSatisfy { $0.value(forHTTPHeaderField: "Authorization") == nil })
        #expect(sent.first.flatMap { cache.cachedResponse(for: $0) } == nil)
    }

    @Test("chaque ouverture du Kernel crée un lecteur : sa session réseau se ferme avec lui, délégué compris")
    func closesItsSession() async throws {
        final class Pinning: NSObject, URLSessionDelegate {}
        weak var held: Pinning?
        do {
            let delegate = Pinning()
            held = delegate
            let session = URLSession(configuration: .ephemeral, delegate: delegate, delegateQueue: nil)
            let reader = KernelLivePostReader(api: APIClient(urlSession: session))
            session.invalidateAndCancel()
            #expect(await reader.image("file:///rien") == nil)
        }
        for _ in 0..<100 where held != nil { try await Task.sleep(for: .milliseconds(20)) }
        #expect(held == nil)
    }
}
