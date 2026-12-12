import Foundation
import Testing
@testable import MeeshySDK

@Suite("Le client KLIPY d'iOS appelle le fournisseur en direct (#22998, #22989)")
struct KlipyClientTests {

    private static let key = "abcdefghijklmnop_0123"

    private static func item(_ slug: String, extra: String = "") -> String {
        """
        {"id":1,"slug":"\(slug)","title":"Titre \(slug)",\(extra)
         "file":{"sm":{"webp":{"url":"https://static.klipy.com/\(slug)-sm.webp","width":220,"height":160}},
                 "md":{"gif":{"url":"https://static.klipy.com/\(slug)-md.gif","width":480,"height":350}}}}
        """
    }

    private static func page(_ items: [String], hasNext: Bool = true) -> Data {
        Data(#"{"result":true,"data":{"data":[\#(items.joined(separator: ","))],"current_page":2,"per_page":24,"has_next":\#(hasNext)}}"#.utf8)
    }

    private actor Wire: KlipyTransport {
        private(set) var requests: [URLRequest] = []
        let body: Data
        let status: Int
        init(body: Data = Data(), status: Int = 200) { self.body = body; self.status = status }
        func send(_ request: URLRequest) async throws -> (Data, Int) {
            requests.append(request)
            return (body, status)
        }
    }

    private func client(_ wire: Wire, customerId: String = "c-1") -> KlipyClient {
        KlipyClient(key: Self.key, customerId: customerId, locale: "fr", transport: wire)
    }

    // MARK: Décodage

    @Test("une page se décode : aperçu animé pour la grille, GIF pour l'envoi")
    func pageDecodes() throws {
        let page = try KlipyDecoding.page(Self.page([Self.item("chat")]), kind: .gifs, requested: 1)
        #expect(page.items.count == 1)
        #expect(page.items[0].id == "chat")
        #expect(page.items[0].title == "Titre chat")
        #expect(page.items[0].kind == .gifs)
        #expect(page.items[0].preview.url.absoluteString == "https://static.klipy.com/chat-sm.webp")
        #expect(page.items[0].full.url.absoluteString == "https://static.klipy.com/chat-md.gif")
        #expect(page.items[0].full.width == 480)
        #expect(page.page == 2)
        #expect(page.hasNext)
    }

    @Test("une publicité, un élément sans média ou hors du CDN de KLIPY ne se sert pas")
    func unservableItemsAreSkipped() throws {
        let ad = Self.item("pub", extra: #""type":"ad","#)
        let bare = #"{"slug":"nu"}"#
        let elsewhere = #"{"slug":"ailleurs","file":{"sm":{"gif":{"url":"https://evil.test/a.gif","width":1,"height":1}},"md":{"gif":{"url":"https://evil.test/b.gif","width":1,"height":1}}}}"#
        let http = #"{"slug":"http","file":{"sm":{"gif":{"url":"http://static.klipy.com/a.gif","width":1,"height":1}},"md":{"gif":{"url":"http://static.klipy.com/b.gif","width":1,"height":1}}}}"#
        let page = try KlipyDecoding.page(Self.page([ad, bare, elsewhere, http, Self.item("ok")]), kind: .stickers, requested: 1)
        #expect(page.items.map(\.id) == ["ok"])
    }

    @Test("un slug qui ne tient pas dans un chemin (barre oblique) ou plus long que le relais ne l admet (200), un titre de plus de 300, ne se sert pas")
    func slugAndTitleFollowTheRelayGrammar() throws {
        let slash = Self.item("../../a")
        let long = Self.item(String(repeating: "s", count: 201))
        let title = Self.item("titre").replacingOccurrences(of: "Titre titre", with: String(repeating: "t", count: 301))
        let page = try KlipyDecoding.page(Self.page([slash, long, title, Self.item("ok")]), kind: .gifs, requested: 1)
        #expect(page.items.map(\.id) == ["ok"])
    }

    @Test("un média dont le slug ne pourrait pas partir en référence n'est pas proposé (#23146)")
    func unsendableSlugIsNotOffered() throws {
        let page = try KlipyDecoding.page(Self.page([Self.item("a+b"), Self.item("ok")]), kind: .gifs, requested: 1)
        #expect(page.items.map(\.id) == ["ok"])
    }

    @Test("les requêtes KLIPY (clé, recherche tapée) ne s'écrivent pas dans le cache disque de l'appareil")
    func transportKeepsNothingOnDisk() {
        let configuration = URLSessionKlipyTransport().session.configuration
        #expect(configuration.urlCache == nil)
        #expect(configuration.requestCachePolicy == .reloadIgnoringLocalCacheData)
    }

    @Test("la forme « files » au pluriel se lit aussi")
    func pluralFilesDecodes() throws {
        let raw = Self.item("pluriel").replacingOccurrences(of: #""file":"#, with: #""files":"#)
        #expect(try KlipyDecoding.page(Self.page([raw]), kind: .gifs, requested: 1).items.map(\.id) == ["pluriel"])
    }

    // MARK: Les requêtes

    @Test("les tendances partent chez KLIPY avec la clé dans le chemin et le customer_id")
    func trendingRequest() async throws {
        let wire = Wire(body: Self.page([Self.item("a")]))
        let page = try await client(wire).trending(.gifs, page: 1)
        #expect(page.items.map(\.id) == ["a"])
        let url = try #require(await wire.requests.first?.url)
        let parts = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false))
        #expect(parts.host == "api.klipy.com")
        #expect(parts.path == "/api/v1/\(Self.key)/gifs/trending")
        let query = Dictionary(uniqueKeysWithValues: (parts.queryItems ?? []).map { ($0.name, $0.value ?? "") })
        #expect(query["customer_id"] == "c-1")
        #expect(query["page"] == "1")
        #expect(query["per_page"] == "24")
        #expect(query["locale"] == "fr")
        #expect(query["q"] == nil)
    }

    @Test("la recherche de stickers porte la requête")
    func stickerSearchRequest() async throws {
        let wire = Wire(body: Self.page([]))
        _ = try await client(wire).search(.stickers, query: "  chat roux ", page: 3)
        let url = try #require(await wire.requests.first?.url)
        let parts = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false))
        #expect(parts.path == "/api/v1/\(Self.key)/stickers/search")
        #expect(parts.queryItems?.first { $0.name == "q" }?.value == "chat roux")
        #expect(parts.queryItems?.first { $0.name == "page" }?.value == "3")
    }

    @Test("un statut d'erreur du fournisseur est une erreur")
    func providerFailureThrows() async {
        let wire = Wire(status: 401)
        await #expect(throws: KlipyError.self) { _ = try await client(wire).trending(.gifs, page: 1) }
    }

    @Test("chaque envoi est signalé au fournisseur : POST share/{slug}")
    func shareIsReported() async throws {
        let wire = Wire()
        let media = try #require(try KlipyDecoding.page(Self.page([Self.item("chat")]), kind: .stickers, requested: 1).items.first)
        await client(wire, customerId: "c-9").reportShare(media, query: "chat")
        let request = try #require(await wire.requests.first)
        #expect(request.httpMethod == "POST")
        #expect(request.url?.path == "/api/v1/\(Self.key)/stickers/share/chat")
        let body = try #require(request.httpBody)
        let json = try #require(try JSONSerialization.jsonObject(with: body) as? [String: String])
        #expect(json["customer_id"] == "c-9")
        #expect(json["q"] == "chat")
    }

    // MARK: items?slugs= — la résolution d'une référence chez le lecteur (#23146)

    @Test("items demande les slugs groupés, avec le customer_id et le classement de contenu")
    func itemsRequest() async throws {
        let wire = Wire(body: Self.page([Self.item("a"), Self.item("b")]))
        let served = try await client(wire).items(.gifs, slugs: ["a", "b", "a"])
        #expect(served.map(\.id) == ["a", "b"])
        let url = try #require(await wire.requests.first?.url)
        let parts = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false))
        #expect(parts.path == "/api/v1/\(Self.key)/gifs/items")
        let query = Dictionary(uniqueKeysWithValues: (parts.queryItems ?? []).map { ($0.name, $0.value ?? "") })
        #expect(query["slugs"] == "a,b")
        #expect(query["customer_id"] == "c-1")
        #expect(query["rating"] == KlipyClient.contentRating)
    }

    @Test("au-delà d'un lot, items découpe en plusieurs requêtes")
    func itemsAreSplitInBatches() async throws {
        let wire = Wire(body: Self.page([]))
        let slugs = (0..<(KlipyClient.itemsBatchSize + 1)).map { "s\($0)" }
        _ = try await client(wire).items(.stickers, slugs: slugs)
        #expect(await wire.requests.count == 2)
    }

    @Test("seul un slug de la grammaire des références est demandé ou signalé (virgule, &, #, %, barre oblique, ..)")
    func itemsAndShareDropUnsafeSlugs() async throws {
        let wire = Wire(body: Self.page([]))
        _ = try await client(wire).items(.gifs, slugs: ["a,b", "../x", "a&b", "a#b", "a%20", ".."])
        await client(wire).share(.gifs, slug: "..", query: nil)
        #expect(await wire.requests.isEmpty)
    }

    @Test("la réponse items se lit aussi quand la liste est directement sous data")
    func flatItemsDecode() throws {
        let flat = Data(#"{"result":true,"data":[\#(Self.item("plat"))]}"#.utf8)
        #expect(try KlipyDecoding.items(flat, kind: .gifs).map(\.id) == ["plat"])
    }

    @Test("share(slug:) signale l'envoi d'un slug, sans média en main")
    func shareBySlug() async throws {
        let wire = Wire()
        await client(wire).share(.gifs, slug: "chat", query: nil)
        let request = try #require(await wire.requests.first)
        #expect(request.httpMethod == "POST")
        #expect(request.url?.path == "/api/v1/\(Self.key)/gifs/share/chat")
    }

    // MARK: customer_id

    @Test("le customer_id est stable sur l'appareil et n'identifie personne")
    func customerIdIsStableAndOpaque() throws {
        let defaults = try #require(UserDefaults(suiteName: "klipy.customer.\(UUID().uuidString)"))
        let first = KlipyCustomerId.stable(in: defaults)
        #expect(KlipyCustomerId.stable(in: defaults) == first)
        #expect(UUID(uuidString: first) != nil)
        let other = try #require(UserDefaults(suiteName: "klipy.customer.\(UUID().uuidString)"))
        #expect(KlipyCustomerId.stable(in: other) != first)
    }
}
