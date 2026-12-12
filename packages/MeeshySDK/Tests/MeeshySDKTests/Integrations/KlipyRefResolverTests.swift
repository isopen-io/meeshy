import Foundation
import Testing
@testable import MeeshySDK

/// **Un GIF ou un sticker KLIPY voyage par référence et se résout chez le LECTEUR (#23146, lot I-klipy)** : la
/// référence ne porte ni URL ni fichier, les slugs visibles partent groupés dans `items?slugs=`, les octets
/// viennent du CDN de KLIPY seulement, et un média qui manque rend la carte — jamais une bulle vide.
@Suite("Résolution d'un média KLIPY par le destinataire")
struct KlipyRefResolverTests {

    // MARK: - Fabriques

    private static func media(_ slug: String, kind: KlipyKind = .gifs,
                              cdn: String = "https://static.klipy.com") -> KlipyMedia {
        KlipyMedia(id: slug, kind: kind, title: "Titre \(slug)",
                   preview: KlipyRendition(url: URL(string: "\(cdn)/\(slug)-sm.webp")!, width: 220, height: 160),
                   full: KlipyRendition(url: URL(string: "\(cdn)/\(slug)-md.gif")!, width: 480, height: 350))
    }

    private static func ref(_ slug: String, kind: KlipyKind = .gifs) throws -> ProviderMediaRef {
        try #require(ProviderMediaRef(klipy: media(slug, kind: kind)))
    }

    /// Le fournisseur : ce qu'il sert pour chaque demande, et les demandes reçues.
    private actor Catalogue: KlipyItemsReading {
        private(set) var calls: [(KlipyKind, [String])] = []
        let served: [KlipyMedia]
        let fails: Bool
        init(served: [KlipyMedia], fails: Bool = false) { self.served = served; self.fails = fails }

        func items(_ kind: KlipyKind, slugs: [String]) async throws -> [KlipyMedia] {
            calls.append((kind, slugs))
            if fails { throw KlipyError.status(503) }
            return served.filter { $0.kind == kind && slugs.contains($0.id) }
        }
    }

    /// Le CDN : un octet par URL demandée.
    private actor CDN: KlipyTransport {
        private(set) var urls: [URL] = []
        let status: Int
        init(status: Int = 200) { self.status = status }
        func send(_ request: URLRequest) async throws -> (Data, Int) {
            if let url = request.url { urls.append(url) }
            return (Data("GIF89a".utf8), status)
        }
    }

    private static func resolver(_ catalogue: Catalogue?, cdn: CDN = CDN(),
                                 missingTTL: Duration = .seconds(300)) -> KlipyRefResolver {
        KlipyRefResolver(items: { catalogue }, transport: cdn, batchWindow: .milliseconds(20), missingTTL: missingTTL)
    }

    // MARK: - Ce qui part

    @Test("la référence d'un GIF choisi porte slug, titre et dimensions, et aucune URL")
    func referenceCarriesNoURL() throws {
        let ref = try Self.ref("chat-roux")
        #expect(ref.provider == .klipy)
        #expect(ref.media == .gif)
        #expect(ref.slug == "chat-roux")
        #expect(ref.title == "Titre chat-roux")
        #expect(ref.width == 480 && ref.height == 350)
        let json = String(decoding: try JSONEncoder().encode(StickerReference.provider(ref)), as: UTF8.self)
        #expect(!json.contains("http"))
        #expect(!json.contains("klipy.com"))
        #expect(!json.contains("customer"))
    }

    @Test("un sticker KLIPY part en média `sticker`")
    func stickerKind() throws {
        #expect(try Self.ref("coeur", kind: .stickers).media == .sticker)
    }

    @Test("un slug hors de la grammaire des références ne fait aucune référence")
    func unsendableSlug() {
        #expect(ProviderMediaRef(klipy: Self.media("a+b")) == nil)
    }

    // MARK: - Lots regroupés

    @Test("les slugs demandés ensemble partent en UNE requête items")
    func slugsAreBatched() async throws {
        let catalogue = Catalogue(served: [Self.media("a"), Self.media("b"), Self.media("c")])
        let resolver = KlipyRefResolver(items: { catalogue }, transport: CDN(), batchWindow: .milliseconds(400))
        let refs = try ["a", "b", "c"].map { try Self.ref($0) }
        async let first = resolver.media(for: refs[0])
        async let second = resolver.media(for: refs[1])
        async let third = resolver.media(for: refs[2])
        let loads = await [first, second, third]
        #expect(loads.allSatisfy { $0 == .data(Data("GIF89a".utf8)) })
        let calls = await catalogue.calls
        #expect(calls.count == 1)
        #expect(Set(calls.first?.1 ?? []) == ["a", "b", "c"])
    }

    @Test("un média déjà résolu se resert de la mémoire, sans requête")
    func resolvedMediaIsKept() async throws {
        let catalogue = Catalogue(served: [Self.media("a")])
        let cdn = CDN()
        let resolver = Self.resolver(catalogue, cdn: cdn)
        let ref = try Self.ref("a")
        _ = await resolver.media(for: ref)
        #expect(await resolver.storedMedia(for: ref) == Data("GIF89a".utf8))
        _ = await resolver.media(for: ref)
        #expect(await catalogue.calls.count == 1)
        #expect(await cdn.urls.count == 1)
    }

    @Test("les octets viennent du rendu animé, sur le CDN de KLIPY")
    func bytesComeFromTheProviderCDN() async throws {
        let cdn = CDN()
        let resolver = Self.resolver(Catalogue(served: [Self.media("a")]), cdn: cdn)
        _ = await resolver.media(for: try Self.ref("a"))
        #expect(await cdn.urls.map(\.absoluteString) == ["https://static.klipy.com/a-sm.webp"])
    }

    // MARK: - Média absent ⇒ carte

    @Test("un slug que KLIPY ne sert plus est manquant")
    func unknownSlugIsMissing() async throws {
        let resolver = Self.resolver(Catalogue(served: []))
        #expect(await resolver.media(for: try Self.ref("retire")) == .missing)
    }

    @Test("sans clé servie, tout est manquant")
    func noClientMeansMissing() async throws {
        #expect(await Self.resolver(nil).media(for: try Self.ref("a")) == .missing)
    }

    @Test("un rendu hors du CDN de KLIPY n'est jamais chargé")
    func foreignHostIsNeverLoaded() async throws {
        let cdn = CDN()
        let resolver = Self.resolver(Catalogue(served: [Self.media("a", cdn: "https://evil.test")]), cdn: cdn)
        #expect(await resolver.media(for: try Self.ref("a")) == .missing)
        #expect(await cdn.urls.isEmpty)
    }

    @Test("un slug que KLIPY ne sert plus se garde un moment : une bulle qui revient ne redemande pas aussitôt")
    func provenAbsenceIsKeptForAWhile() async throws {
        let empty = Catalogue(served: [])
        let resolver = Self.resolver(empty)
        let ref = try Self.ref("retire")
        #expect(await resolver.media(for: ref) == .missing)
        #expect(await resolver.media(for: ref) == .missing)
        #expect(await empty.calls.count == 1)
    }

    @Test("passé le délai, une absence se redemande")
    func provenAbsenceExpires() async throws {
        let empty = Catalogue(served: [])
        let resolver = Self.resolver(empty, missingTTL: .zero)
        let ref = try Self.ref("retire")
        _ = await resolver.media(for: ref)
        _ = await resolver.media(for: ref)
        #expect(await empty.calls.count == 2)
    }

    @Test("un échec passager du fournisseur ne se garde pas : la prochaine apparition redemande")
    func transientFailureIsNotKept() async throws {
        let failing = Catalogue(served: [Self.media("a")], fails: true)
        let resolver = Self.resolver(failing)
        let ref = try Self.ref("a")
        #expect(await resolver.media(for: ref) == .missing)
        #expect(await resolver.media(for: ref) == .missing)
        #expect(await failing.calls.count == 2)
    }

    @Test("sans clé servie (hors ligne au démarrage), l'absence ne se garde pas")
    func missingClientIsNotKept() async throws {
        let resolver = Self.resolver(nil)
        let ref = try Self.ref("a")
        #expect(await resolver.media(for: ref) == .missing)
        #expect(await resolver.storedMedia(for: ref) == nil)
    }

    /// Un CDN qui retient chaque téléchargement jusqu'à `release()` : la purge tombe PENDANT la résolution.
    private actor GatedCDN: KlipyTransport {
        private var waiters: [CheckedContinuation<Void, Never>] = []
        private(set) var started = 0
        func send(_ request: URLRequest) async throws -> (Data, Int) {
            started += 1
            await withCheckedContinuation { waiters.append($0) }
            return (Data("GIF89a".utf8), 200)
        }
        func release() {
            waiters.forEach { $0.resume() }
            waiters = []
        }
    }

    @Test("une résolution partie avant la purge n'écrit rien après elle")
    func purgeWinsOverAResolutionInFlight() async throws {
        let cdn = GatedCDN()
        let catalogue = Catalogue(served: [Self.media("a")])
        let resolver = KlipyRefResolver(items: { catalogue }, transport: cdn, batchWindow: .milliseconds(1))
        let ref = try Self.ref("a")
        let inFlight = Task { await resolver.media(for: ref) }
        while await cdn.started == 0 { await Task.yield() }
        await resolver.purge()
        await cdn.release()
        _ = await inFlight.value
        #expect(await resolver.storedMedia(for: ref) == nil)
    }

    @Test("la purge oublie ce qui a été résolu")
    func purgeForgets() async throws {
        let resolver = Self.resolver(Catalogue(served: [Self.media("a")]))
        let ref = try Self.ref("a")
        _ = await resolver.media(for: ref)
        await resolver.purge()
        #expect(await resolver.storedMedia(for: ref) == nil)
    }

    // MARK: - La porte unique de lecture

    @Test("le chargeur rend le média résolu, ou la carte manquante")
    func loaderPaintsTheResolution() async throws {
        let found = try Self.ref("a")
        let gone = try Self.ref("b")
        let loader = StickerRefLoader(providerMedia: Self.resolver(Catalogue(served: [Self.media("a")])))
        #expect(await loader.artwork(for: .provider(found), prism: ["fr"]) == .providerMedia(found, Data("GIF89a".utf8)))
        #expect(await loader.artwork(for: .provider(gone), prism: ["fr"]) == .providerMissing(gone))
    }

    @Test("sans rien en mémoire, la première lecture ne prétend rien : la vue garde sa carte d'attente")
    func storedArtworkIsNilBeforeResolution() async throws {
        let loader = StickerRefLoader(providerMedia: Self.resolver(Catalogue(served: [])))
        #expect(await loader.storedArtwork(for: .provider(try Self.ref("a")), prism: ["fr"]) == nil)
    }
}
