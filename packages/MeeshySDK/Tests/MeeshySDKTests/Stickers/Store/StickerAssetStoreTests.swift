import Foundation
import XCTest
@testable import MeeshySDK

/// **Le magasin des actifs de sticker (#23143, #23147)** : un actif s'adresse par son empreinte, se vérifie
/// AVANT d'être écrit, se garde sans expiration sous un plafond LRU, et se retélécharge par son empreinte
/// quand il a été évincé. Le réseau est un `URLProtocol` : aucune requête ne quitte l'appareil.
final class StickerAssetStoreTests: XCTestCase {

    private typealias Stub = StickerStoreStub
    private typealias Reply = StickerStoreStubProtocol.Reply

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

    private func makeStore(host: String, directory: URL, ceiling: Int = StickerAssetStore.defaultCeiling,
                           prefilled: StickerPrefilledCache? = nil,
                           clock: @escaping @Sendable () -> Date = { Date() }) -> StickerAssetStore {
        StickerAssetStore(directory: directory, ceiling: ceiling, prefilled: prefilled, transport: Stub.transport(),
                          apiBaseURL: { Stub.apiBaseURL(host) }, retry: .immediate, clock: clock)
    }

    /// Une horloge qui avance de deux heures à chaque lecture : au-delà du pas où le registre date un fichier.
    private static func ticking() -> @Sendable () -> Date {
        let ticks = Locked(0.0)
        return { Date(timeIntervalSince1970: ticks.mutate { $0 += 7_200; return $0 }) }
    }

    // MARK: - Le chemin nominal

    func test_data_downloadsByDigestOnce_thenServesFromDisk() async throws {
        let host = Stub.host()
        let directory = try makeDirectory()
        let (bytes, variant) = Stub.asset("mee-coeur")
        StickerStoreStubProtocol.enqueue([.ok(bytes)], for: Stub.assetURL(host, variant))
        let store = makeStore(host: host, directory: directory)

        let first = try await store.data(for: variant)
        let second = try await store.data(for: variant)
        let reopened = makeStore(host: host, directory: directory)

        XCTAssertEqual(first, bytes)
        XCTAssertEqual(second, bytes)
        XCTAssertEqual(reopened.storedData(for: variant), bytes, "le disque garde l'actif d'un lancement à l'autre")
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.assetURL(host, variant)), 1)
    }

    func test_data_sendsNoIdentity_withThePublicAsset() async throws {
        let host = Stub.host()
        let (bytes, variant) = Stub.asset("public")
        StickerStoreStubProtocol.enqueue([.ok(bytes)], for: Stub.assetURL(host, variant))

        _ = try await makeStore(host: host, directory: makeDirectory()).data(for: variant)

        let request = try XCTUnwrap(StickerStoreStubProtocol.requests(to: Stub.assetURL(host, variant)).first)
        XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"), "un actif public ne dit pas qui le lit")
        XCTAssertNil(request.value(forHTTPHeaderField: "X-Session-Token"))
    }

    func test_data_concurrentDemands_shareOneDownload() async throws {
        let host = Stub.host()
        let (bytes, variant) = Stub.asset("partage")
        var reply = Reply.ok(bytes)
        reply.delay = 0.3
        StickerStoreStubProtocol.enqueue([reply, .ok(bytes)], for: Stub.assetURL(host, variant))
        let store = makeStore(host: host, directory: try makeDirectory())

        async let one = store.data(for: variant)
        async let two = store.data(for: variant)
        let served = try await [one, two]

        XCTAssertEqual(served, [bytes, bytes])
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.assetURL(host, variant)), 1)
    }

    // MARK: - Un téléchargement corrompu

    func test_data_corruptDownload_isRefused_andNeverCached() async throws {
        let host = Stub.host()
        let directory = try makeDirectory()
        let (bytes, variant) = Stub.asset("intact")
        let forged = Data(bytes.reversed())
        StickerStoreStubProtocol.enqueue([.ok(forged), .ok(forged)], for: Stub.assetURL(host, variant))
        let store = makeStore(host: host, directory: directory)

        await assertStickerStoreError(.corrupt) { try await store.data(for: variant) }
        await assertStickerStoreError(.corrupt) { try await store.data(for: variant) }

        XCTAssertNil(store.storedData(for: variant))
        XCTAssertTrue(try storedFiles(in: directory).isEmpty, "rien n'est écrit sur le disque")
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.assetURL(host, variant)), 2, "un refus ne se met pas en cache")
    }

    func test_data_downloadOfAnotherWeight_isRefused() async throws {
        let host = Stub.host()
        let (bytes, variant) = Stub.asset("poids")
        StickerStoreStubProtocol.enqueue([.ok(bytes + Data([0]))], for: Stub.assetURL(host, variant))
        let store = makeStore(host: host, directory: try makeDirectory())

        await assertStickerStoreError(.corrupt) { try await store.data(for: variant) }
        XCTAssertNil(store.storedData(for: variant))
    }

    func test_storedData_alteredOnDisk_isNotServed_andGetsDownloadedAgain() async throws {
        let host = Stub.host()
        let directory = try makeDirectory()
        let (bytes, variant) = Stub.asset("altere")
        StickerStoreStubProtocol.enqueue([.ok(bytes), .ok(bytes)], for: Stub.assetURL(host, variant))
        let store = makeStore(host: host, directory: directory)
        _ = try await store.data(for: variant)
        let file = try XCTUnwrap(try storedFiles(in: directory).first)
        try Data(bytes.reversed()).write(to: file)

        XCTAssertNil(store.storedData(for: variant), "un fichier altéré ne se sert pas")
        let served = try await store.data(for: variant)

        XCTAssertEqual(served, bytes)
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.assetURL(host, variant)), 2)
    }

    func test_data_variantWhoseDigestIsNotAnAddress_isRefusedWithoutNetwork() async throws {
        let host = Stub.host()
        let forged = StickerPackVariant(lang: "*", format: .lottie, sha256: "../../etc/passwd", bytes: 12)
        let store = makeStore(host: host, directory: try makeDirectory())

        await assertStickerStoreError(.corrupt) { try await store.data(for: forged) }
        XCTAssertNil(store.storedData(for: forged))
        XCTAssertTrue(StickerStoreStubProtocol.requests(onHost: host).isEmpty)
    }

    // MARK: - Le plafond LRU

    func test_lruEviction_dropsTheLeastRecentlyUsed_whichDownloadsAgainByItsDigest() async throws {
        let host = Stub.host()
        let a = Stub.asset("aaaa", size: 1_000)
        let b = Stub.asset("bbbb", size: 1_000)
        let c = Stub.asset("cccc", size: 1_000)
        StickerStoreStubProtocol.enqueue([.ok(a.data)], for: Stub.assetURL(host, a.variant))
        StickerStoreStubProtocol.enqueue([.ok(b.data), .ok(b.data)], for: Stub.assetURL(host, b.variant))
        StickerStoreStubProtocol.enqueue([.ok(c.data)], for: Stub.assetURL(host, c.variant))
        let store = makeStore(host: host, directory: try makeDirectory(), ceiling: 2_500, clock: Self.ticking())

        _ = try await store.data(for: a.variant)
        _ = try await store.data(for: b.variant)
        _ = try await store.data(for: a.variant)
        _ = try await store.data(for: c.variant)

        XCTAssertNil(store.storedData(for: b.variant), "B, le moins récemment lu, est évincé")
        XCTAssertEqual(store.storedData(for: a.variant), a.data)
        XCTAssertEqual(store.storedData(for: c.variant), c.data)
        let again = try await store.data(for: b.variant)
        XCTAssertEqual(again, b.data)
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.assetURL(host, b.variant)), 2, "retéléchargé par son empreinte")
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.assetURL(host, a.variant)), 1)
    }

    func test_lruEviction_aSynchronousReadCountsAsAUse() async throws {
        let host = Stub.host()
        let a = Stub.asset("aaaa", size: 1_000)
        let b = Stub.asset("bbbb", size: 1_000)
        let c = Stub.asset("cccc", size: 1_000)
        [a, b, c].forEach { StickerStoreStubProtocol.enqueue([.ok($0.data)], for: Stub.assetURL(host, $0.variant)) }
        let store = makeStore(host: host, directory: try makeDirectory(), ceiling: 2_500, clock: Self.ticking())

        _ = try await store.data(for: a.variant)
        _ = try await store.data(for: b.variant)
        XCTAssertEqual(store.storedData(for: a.variant), a.data)
        _ = try await store.data(for: c.variant)

        XCTAssertNil(store.storedData(for: b.variant))
        XCTAssertEqual(store.storedData(for: a.variant), a.data)
    }

    func test_lruOrder_survivesARelaunch() async throws {
        let host = Stub.host()
        let directory = try makeDirectory()
        let a = Stub.asset("aaaa", size: 1_000)
        let b = Stub.asset("bbbb", size: 1_000)
        let c = Stub.asset("cccc", size: 1_000)
        [a, b, c].forEach { StickerStoreStubProtocol.enqueue([.ok($0.data)], for: Stub.assetURL(host, $0.variant)) }
        let clock = Self.ticking()
        let before = makeStore(host: host, directory: directory, ceiling: 2_500, clock: clock)
        _ = try await before.data(for: a.variant)
        _ = try await before.data(for: b.variant)
        _ = try await before.data(for: a.variant)

        let after = makeStore(host: host, directory: directory, ceiling: 2_500, clock: clock)
        _ = try await after.data(for: c.variant)

        XCTAssertNil(after.storedData(for: b.variant), "l'ordre d'usage survit au redémarrage")
        XCTAssertEqual(after.storedData(for: a.variant), a.data)
    }

    func test_lruEviction_neverDropsTheAssetJustWritten_evenWhenTheClockWentBack() async throws {
        let host = Stub.host()
        let assets = ["avant", "pendant", "recul"].map { Stub.asset($0, size: 1_000) }
        assets.forEach { StickerStoreStubProtocol.enqueue([.ok($0.data)], for: Stub.assetURL(host, $0.variant)) }
        let instant = Locked(Date(timeIntervalSince1970: 100_000))
        let store = makeStore(host: host, directory: try makeDirectory(), ceiling: 2_500,
                              clock: { instant.read { $0 } })

        _ = try await store.data(for: assets[0].variant)
        instant.mutate { $0 = Date(timeIntervalSince1970: 200_000) }
        _ = try await store.data(for: assets[1].variant)
        instant.mutate { $0 = Date(timeIntervalSince1970: 0) }
        _ = try await store.data(for: assets[2].variant)

        XCTAssertEqual(store.storedData(for: assets[2].variant), assets[2].data, "l'actif écrit reste")
        XCTAssertNil(store.storedData(for: assets[0].variant), "le plus ancien des autres sort à sa place")
    }

    func test_keep_afterTheSystemTookTheFolder_keepsAgain() async throws {
        let host = Stub.host()
        let directory = try makeDirectory()
        let a = Stub.asset("avant")
        let b = Stub.asset("apres")
        [a, b].forEach { StickerStoreStubProtocol.enqueue([.ok($0.data)], for: Stub.assetURL(host, $0.variant)) }
        let store = makeStore(host: host, directory: directory)
        _ = try await store.data(for: a.variant)
        try FileManager.default.removeItem(at: directory)

        _ = try await store.data(for: b.variant)

        XCTAssertEqual(store.storedData(for: b.variant), b.data, "le dossier repris se recrée")
    }

    // MARK: - Un pack injoignable

    func test_data_unreachable_failsAtTheThirdAttempt() async throws {
        let host = Stub.host()
        let (bytes, variant) = Stub.asset("loin")
        StickerStoreStubProtocol.enqueue([.status(503), .offline(), .status(502), .ok(bytes)],
                                         for: Stub.assetURL(host, variant))
        let store = makeStore(host: host, directory: try makeDirectory())

        await assertStickerStoreError(.unreachable) { try await store.data(for: variant) }
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.assetURL(host, variant)), 3)
    }

    func test_data_refusedByTheTLSPinning_isATransportFailure_untilTheThirdAttempt() async throws {
        let host = Stub.host()
        let (bytes, variant) = Stub.asset("epingle")
        let refusal = Reply(status: 0, failure: .cancelled)
        StickerStoreStubProtocol.enqueue([refusal, refusal, refusal, .ok(bytes)], for: Stub.assetURL(host, variant))
        let store = makeStore(host: host, directory: try makeDirectory())

        await assertStickerStoreError(.unreachable) { try await store.data(for: variant) }
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.assetURL(host, variant)), 3)
    }

    func test_data_secondAttemptSucceeds_afterATransientFailure() async throws {
        let host = Stub.host()
        let (bytes, variant) = Stub.asset("reprise")
        StickerStoreStubProtocol.enqueue([.status(503), .ok(bytes)], for: Stub.assetURL(host, variant))
        let store = makeStore(host: host, directory: try makeDirectory())

        let served = try await store.data(for: variant)

        XCTAssertEqual(served, bytes)
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.assetURL(host, variant)), 2)
    }

    func test_data_refusedByTheGateway_isNotRetried() async throws {
        let host = Stub.host()
        let (_, variant) = Stub.asset("absent")
        StickerStoreStubProtocol.enqueue([.status(404), .status(404)], for: Stub.assetURL(host, variant))
        let store = makeStore(host: host, directory: try makeDirectory())

        await assertStickerStoreError(.refused(status: 404)) { try await store.data(for: variant) }
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.assetURL(host, variant)), 1)
    }

    // MARK: - Le cache pré-rempli

    func test_prefilledAsset_isServedWithoutNetwork() async throws {
        let host = Stub.host()
        let (bytes, variant) = Stub.asset("mee-dodo")
        let prefilled = try StickerPrefilledCacheBuilder(directory: makeDirectory()).asset(bytes, variant).build()
        let store = makeStore(host: host, directory: try makeDirectory(), prefilled: prefilled)

        XCTAssertEqual(store.storedData(for: variant), bytes)
        let served = try await store.data(for: variant)
        XCTAssertEqual(served, bytes)
        XCTAssertTrue(StickerStoreStubProtocol.requests(onHost: host).isEmpty)
    }

    func test_prefilledAssetAltered_isIgnored_andDownloaded() async throws {
        let host = Stub.host()
        let (bytes, variant) = Stub.asset("mee-coucou")
        let prefilled = try StickerPrefilledCacheBuilder(directory: makeDirectory())
            .asset(Data(bytes.reversed()), variant).build()
        StickerStoreStubProtocol.enqueue([.ok(bytes)], for: Stub.assetURL(host, variant))
        let store = makeStore(host: host, directory: try makeDirectory(), prefilled: prefilled)

        XCTAssertNil(store.storedData(for: variant))
        let served = try await store.data(for: variant)
        XCTAssertEqual(served, bytes)
        XCTAssertEqual(StickerStoreStubProtocol.hits(Stub.assetURL(host, variant)), 1)
    }

    // MARK: - Aides

    private func storedFiles(in directory: URL) throws -> [URL] {
        let enumerator = FileManager.default.enumerator(at: directory, includingPropertiesForKeys: [.isRegularFileKey])
        return (enumerator?.allObjects as? [URL] ?? []).filter {
            (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true
        }
    }
}
