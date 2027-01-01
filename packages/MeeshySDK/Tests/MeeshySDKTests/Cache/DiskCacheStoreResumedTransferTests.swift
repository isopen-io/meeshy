import XCTest
@testable import MeeshySDK

/// Un serveur de fichiers qui coupe : il honore `Range` et `If-Range` comme la
/// passerelle (`streamStoredFile`), et ferme la connexion après `cutsAfter`
/// octets servis.
private final class CuttingFileServer: URLProtocol, @unchecked Sendable {
    struct File {
        var body: Data
        var etag: String? = "\"v1\""
        var cacheControl: String? = "private, max-age=31536000"
        var status: Int?
        /// Octets servis avant que le réseau ne tombe ; `nil` sert jusqu'au bout.
        var cutsAfter: Int?
        /// Sert `cutsAfter` octets puis se tait : à l'appelant d'annuler.
        var hangs = false
        var ignoresRange = false
        /// L'`ETag` et la taille qu'une suite annonce quand le serveur se contredit.
        var claimedEtag: String?
        var claimedTotal: Int?
    }

    struct Asked: Equatable {
        let range: String?
        let ifRange: String?
        let acceptEncoding: String?
    }

    nonisolated(unsafe) private static let lock = NSLock()
    nonisolated(unsafe) private static var files: [String: File] = [:]
    nonisolated(unsafe) private static var log: [String: [Asked]] = [:]
    /// Là où les octets servis finissent par s'écrire.
    nonisolated(unsafe) private static var landing: URL?

    static func reset(landingUnder folder: URL? = nil) {
        lock.withLock {
            files = [:]
            log = [:]
            landing = folder
        }
    }

    static func serve(_ file: File, at url: String) {
        lock.withLock { files[url] = file }
    }

    static func asked(_ url: String) -> [Asked] {
        lock.withLock { log[url, default: []] }
    }

    override nonisolated class func canInit(with request: URLRequest) -> Bool { true }
    override nonisolated class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override nonisolated func startLoading() {
        let url = request.url?.absoluteString ?? ""
        let range = request.value(forHTTPHeaderField: "Range")
        let ifRange = request.value(forHTTPHeaderField: "If-Range")
        let asked = Asked(range: range, ifRange: ifRange, acceptEncoding: request.value(forHTTPHeaderField: "Accept-Encoding"))
        let file = Self.lock.withLock { () -> File in
            Self.log[url, default: []].append(asked)
            return Self.files[url] ?? File(body: Data(), status: 500)
        }
        let total = file.body.count
        let alreadyThere = Self.filesWritten()
        let honoured = file.ignoresRange || (ifRange != nil && ifRange != file.etag) ? nil : range
        let start = honoured.flatMap { Int($0.dropFirst("bytes=".count).split(separator: "-").first ?? "") } ?? 0
        let status = file.status ?? (honoured == nil ? 200 : 206)
        let served = (200...299).contains(status) ? file.body.subdata(in: min(start, total)..<total) : Data("{}".utf8)

        var headers = ["Content-Length": "\(served.count)", "Content-Type": "video/mp4", "Accept-Ranges": "bytes"]
        headers["ETag"] = file.claimedEtag ?? file.etag
        headers["Cache-Control"] = file.cacheControl
        if status == 206 { headers["Content-Range"] = "bytes \(start)-\(total - 1)/\(file.claimedTotal ?? total)" }
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: headers)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        guard let cut = file.cutsAfter, cut < served.count else {
            client?.urlProtocol(self, didLoad: served)
            client?.urlProtocolDidFinishLoading(self)
            return
        }
        if cut > 0 { client?.urlProtocol(self, didLoad: served.prefix(cut)) }
        guard !file.hangs else { return }
        Thread.detachNewThread { [self] in
            waitUntilWritten(start + cut, besides: alreadyThere)
            guard !stop.withLock({ isStopped }) else { return }
            client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
        }
    }

    /// Une panne annoncée dans la foulée fait jeter au système les octets qu'on
    /// vient de lui remettre : le réseau ne tombe qu'une fois ceux-ci écrits.
    /// L'attente vit HORS du fil de `startLoading`, qui rend la main d'abord :
    /// bloqué, il peut retenir la remise des octets qu'elle guette (#26937).
    /// Un fichier écrit AVANT cette requête ne compte pas : celui d'un téléchargement précédent,
    /// assez gros, faisait tomber le réseau trop tôt, et les octets en route étaient perdus.
    private nonisolated func waitUntilWritten(_ count: Int, besides alreadyThere: Set<Written>) {
        guard Self.lock.withLock({ Self.landing }) != nil else { return }
        let deadline = Date().addingTimeInterval(30)
        while Date() < deadline, !Self.filesWritten().subtracting(alreadyThere).contains(where: { $0.size >= count }) {
            if stop.withLock({ isStopped }) { return }
            Thread.sleep(forTimeInterval: 0.001)
        }
    }

    private struct Written: Hashable {
        let path: String
        let size: Int
        let modified: Date?
    }

    private nonisolated static func filesWritten() -> Set<Written> {
        guard let folder = lock.withLock({ landing }) else { return [] }
        let files = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: nil)?.allObjects as? [URL] ?? []
        return Set(files.filter { !$0.hasDirectoryPath }.compactMap { file in
            guard let attributes = try? FileManager.default.attributesOfItem(atPath: file.path) else { return nil }
            return Written(path: file.path, size: (attributes[.size] as? NSNumber)?.intValue ?? 0, modified: attributes[.modificationDate] as? Date)
        })
    }

    override nonisolated func stopLoading() { stop.withLock { isStopped = true } }

    private nonisolated let stop = NSLock()
    nonisolated(unsafe) private var isStopped = false
}

private final class WrittenBytes: @unchecked Sendable {
    private let lock = NSLock()
    private var reports: [Int64] = []
    func record(_ written: Int64) { lock.withLock { reports.append(written) } }
    var all: [Int64] { lock.withLock { reports } }
}

/// #26836 — un téléchargement coupé reprend là où il s'était arrêté, tant que
/// le cache n'a pas été vidé : même après une relance de l'app, et jamais en
/// recollant deux versions d'un fichier.
final class DiskCacheStoreResumedTransferTests: XCTestCase {

    private var tempDir: URL!
    private let base = "https://media.resumed.meeshy.test/api/v1/attachments/file/"

    override func setUp() {
        super.setUp()
        tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("DiskCacheStoreResumedTransferTests-\(UUID().uuidString)", isDirectory: true)
        CuttingFileServer.reset(landingUnder: tempDir)
    }

    override func tearDown() {
        CuttingFileServer.reset()
        try? FileManager.default.removeItem(at: tempDir)
        super.tearDown()
    }

    // MARK: - Factories

    /// Deux stores faits ici partagent leur dossier : le second est l'app relancée.
    private func makeStore(
        policy: CachePolicy = .mediaVideo,
        transfer: DiskCacheStore.NetworkTransfer = .streamedToFile,
        readsWhileDownloading: Bool = true
    ) -> DiskCacheStore {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [CuttingFileServer.self]
        configuration.urlCache = nil
        return DiskCacheStore(
            policy: policy,
            baseDirectory: tempDir.appendingPathComponent("store", isDirectory: true),
            urlSession: URLSession(configuration: configuration),
            networkTransfer: transfer,
            fileDownloader: MediaFileDownloader(
                configuration: configuration,
                stagingDirectory: tempDir.appendingPathComponent("staging", isDirectory: true),
                cadenceInterval: 0
            ),
            readsWhileDownloading: readsWhileDownloading
        )
    }

    private func body(_ count: Int = 64 * 1024, seed: Int = 7) -> Data {
        Data((0..<count).map { UInt8(truncatingIfNeeded: $0 &* seed &+ seed) })
    }

    private func cutDownload(of url: String, from store: DiskCacheStore) async {
        do {
            _ = try await store.data(for: url, progress: { _, _ in })
            XCTFail("le réseau devait couper")
        } catch {}
    }

    // MARK: - La reprise

    func test_cutTransfer_resumesAtTheNextByte_andTheFileIsWhole() async throws {
        let url = base + "film.mp4"
        let payload = body()
        let store = makeStore()
        CuttingFileServer.serve(.init(body: payload, cutsAfter: 40_000), at: url)
        await cutDownload(of: url, from: store)

        CuttingFileServer.serve(.init(body: payload), at: url)
        let served = try await store.data(for: url, progress: { _, _ in })

        XCTAssertEqual(served, payload)
        XCTAssertEqual(CuttingFileServer.asked(url).map(\.range), [nil, "bytes=40000-"])
        XCTAssertEqual(CuttingFileServer.asked(url).last?.ifRange, "\"v1\"", "la suite n'est demandée que pour la même version")
        XCTAssertEqual(store.interruptedBytes(for: url), 0, "un fichier entier ne laisse aucune partie")
    }

    func test_cutTransfer_resumesAfterARelaunch_forEveryKindOfMedia() async throws {
        let kinds: [(CachePolicy, DiskCacheStore.NetworkTransfer, Bool)] = [
            (.mediaVideo, .streamedToFile, true),
            (.mediaAudio, .streamedToFile, false),
            (.mediaDocuments, .streamedToFile, false),
            (.mediaImages, .inMemory, false),
        ]
        for (index, kind) in kinds.enumerated() {
            let url = base + "piece-\(index)"
            let payload = body(seed: index + 3)
            CuttingFileServer.serve(.init(body: payload, cutsAfter: 30_000), at: url)
            await cutDownload(of: url, from: makeStore(policy: kind.0, transfer: kind.1, readsWhileDownloading: kind.2))

            let relaunched = makeStore(policy: kind.0, transfer: kind.1, readsWhileDownloading: kind.2)
            XCTAssertEqual(relaunched.interruptedBytes(for: url), 30_000)
            CuttingFileServer.serve(.init(body: payload), at: url)
            let served = try await relaunched.data(for: url, progress: { _, _ in })

            XCTAssertEqual(served, payload)
            XCTAssertEqual(CuttingFileServer.asked(url).last?.range, "bytes=30000-")
        }
    }

    func test_severalCuts_eachResumeAddsToThePrevious() async throws {
        let url = base + "metro.mp4"
        let payload = body()
        let store = makeStore()
        CuttingFileServer.serve(.init(body: payload, cutsAfter: 10_000), at: url)
        for _ in 0..<3 { await cutDownload(of: url, from: store) }

        CuttingFileServer.serve(.init(body: payload), at: url)
        let served = try await store.data(for: url)

        XCTAssertEqual(served, payload)
        XCTAssertEqual(CuttingFileServer.asked(url).map(\.range), [nil, "bytes=10000-", "bytes=20000-", "bytes=30000-"])
    }

    func test_stoppedByHand_resumesToo() async throws {
        let url = base + "arrete.mp4"
        let payload = body()
        let store = makeStore()
        CuttingFileServer.serve(.init(body: payload, cutsAfter: 20_000, hangs: true), at: url)
        let download = Task { try await store.data(for: url, progress: { _, _ in }) }
        let deadline = Date().addingTimeInterval(3)
        while store.interruptedBytes(for: url) < 20_000, Date() < deadline { try await Task.sleep(for: .milliseconds(10)) }
        download.cancel()
        _ = try? await download.value

        CuttingFileServer.serve(.init(body: payload), at: url)
        let served = try await store.data(for: url)

        XCTAssertEqual(served, payload)
        XCTAssertEqual(CuttingFileServer.asked(url).last?.range, "bytes=20000-")
    }

    func test_savingAFile_resumesACutDownload_thenCopiesWithoutTheNetwork() async throws {
        let url = base + "bilan.pdf"
        let content = body()
        CuttingFileServer.serve(.init(body: content, cutsAfter: 20_000), at: url)
        let store = makeStore(policy: .mediaDocuments)
        let first = tempDir.appendingPathComponent("premier.pdf")
        do {
            try await store.copyFile(for: url, to: first)
            XCTFail("un fichier coupé ne se copie pas")
        } catch {}
        XCTAssertFalse(FileManager.default.fileExists(atPath: first.path))

        CuttingFileServer.serve(.init(body: content), at: url)
        try await store.copyFile(for: url, to: first)
        let second = tempDir.appendingPathComponent("second.pdf")
        try await store.copyFile(for: url, to: second)

        XCTAssertEqual(try Data(contentsOf: first), content)
        XCTAssertEqual(try Data(contentsOf: second), content)
        XCTAssertEqual(CuttingFileServer.asked(url).map(\.range), [nil, "bytes=20000-"])
    }

    func test_savingAFileTheServerForbidsToKeep_leavesOnlyTheCopy() async throws {
        let url = base + "unique.pdf"
        CuttingFileServer.serve(.init(body: body(), cacheControl: "private, no-store"), at: url)
        let store = makeStore(policy: .mediaDocuments)
        let copy = tempDir.appendingPathComponent("copie.pdf")

        try await store.copyFile(for: url, to: copy)

        XCTAssertEqual(try Data(contentsOf: copy), body())
        XCTAssertNil(store.cachedFileURL(for: url))
        XCTAssertEqual(store.interruptedBytes(for: url), 0)
    }

    func test_progressOfAResume_startsWhereItStopped() async throws {
        let url = base + "progression.mp4"
        let payload = body()
        let store = makeStore()
        CuttingFileServer.serve(.init(body: payload, cutsAfter: 40_000), at: url)
        await cutDownload(of: url, from: store)
        CuttingFileServer.serve(.init(body: payload), at: url)

        let written = WrittenBytes()
        _ = try await store.data(for: url, progress: { bytes, _ in written.record(bytes) })

        XCTAssertGreaterThan(try XCTUnwrap(written.all.first), 40_000)
        XCTAssertEqual(written.all.last, Int64(payload.count))
    }

    func test_signedAddressRenewed_findsItsPartialAgain() async throws {
        let signed = "https://media.resumed.meeshy.test/api/v1/attachments/signed/"
        let first = signed + "p.l.111.mac/2026/12/film.mp4"
        let renewed = signed + "p.l.999.autre/2026/12/film.mp4"
        let payload = body()
        let store = makeStore()
        CuttingFileServer.serve(.init(body: payload, cutsAfter: 25_000), at: first)
        await cutDownload(of: first, from: store)

        CuttingFileServer.serve(.init(body: payload), at: renewed)
        let served = try await store.data(for: renewed)

        XCTAssertEqual(served, payload)
        XCTAssertEqual(CuttingFileServer.asked(renewed).map(\.range), ["bytes=25000-"])
    }

    // MARK: - Une adresse signée ne vaut que quelques heures

    private let api = "https://media.resumed.meeshy.test/api/v1"

    private func signed(_ hour: Int, _ key: String = "2026%2F12%2Ffilm.mp4") -> String {
        "\(api)/attachments/signed/piece1.lecteur1.\(1_760_000_400 + hour * 3600).mac\(hour)/\(key)"
    }

    private func serveSheet(_ addresses: [String], status: Int? = nil) {
        let body = #"{"success":true,"data":{"files":["# + addresses.map { "\"\($0)\"" }.joined(separator: ",") + "]}}"
        CuttingFileServer.serve(.init(body: Data(body.utf8), status: status), at: "\(api)/attachments/piece1/metadata")
    }

    private func gone() -> CuttingFileServer.File { .init(body: Data(), status: 404) }

    /// Le téléchargement commencé cette semaine, repris la suivante depuis le même
    /// message : son adresse est échue, le fichier est toujours là.
    func test_expiredAddress_resumesAtTheAddressOfTheDay_forEveryKindOfTransfer() async throws {
        for (index, readable) in [true, false].enumerated() {
            let key = "2026%2F12%2Ffilm-\(index).mp4"
            let payload = body(seed: index + 3)
            let store = makeStore(readsWhileDownloading: readable)
            CuttingFileServer.serve(.init(body: payload, cutsAfter: 25_000), at: signed(0, key))
            await cutDownload(of: signed(0, key), from: store)

            CuttingFileServer.serve(gone(), at: signed(0, key))
            CuttingFileServer.serve(.init(body: payload), at: signed(168, key))
            serveSheet([signed(168, "2026%2F12%2Fvignette.jpg"), signed(168, key)])
            let served = try await store.data(for: signed(0, key), progress: { _, _ in })

            XCTAssertEqual(served, payload)
            XCTAssertEqual(CuttingFileServer.asked(signed(168, key)).map(\.range), ["bytes=25000-"])
            XCTAssertNotNil(store.cachedFileURL(for: signed(200, key)), "le fichier entier se retrouve sous toute adresse")
        }
    }

    func test_expiredAddress_ofAnImage_isRenewedToo() async throws {
        let key = "2026%2F12%2Fphoto.jpg"
        let store = makeStore(policy: .mediaImages, transfer: .inMemory, readsWhileDownloading: false)
        CuttingFileServer.serve(gone(), at: signed(0, key))
        CuttingFileServer.serve(.init(body: body(4_000)), at: signed(9, key))
        serveSheet([signed(9, key)])

        let served = try await store.data(for: signed(0, key))

        XCTAssertEqual(served, body(4_000))
    }

    func test_expiredAddress_whoseSheetCannotBeRead_keepsThePartial() async throws {
        for status in [401, 503] {
            let key = "2026%2F12%2Fmuet-\(status).mp4"
            let store = makeStore()
            CuttingFileServer.serve(.init(body: body(), cutsAfter: 40_000), at: signed(0, key))
            await cutDownload(of: signed(0, key), from: store)
            CuttingFileServer.serve(gone(), at: signed(0, key))
            serveSheet([], status: status)

            await cutDownload(of: signed(0, key), from: store)

            XCTAssertEqual(store.interruptedBytes(for: signed(0, key)), 40_000)
        }
    }

    /// La pièce n'existe plus, ou n'a plus ce fichier : le début s'efface, et
    /// rien n'est redemandé en boucle.
    func test_refusedAddress_ofAPieceThatIsGone_erasesThePartial_withoutLooping() async throws {
        for (index, sheet) in [404, 410, 200].enumerated() {
            let key = "2026%2F12%2Fperdu-\(index).mp4"
            let store = makeStore()
            CuttingFileServer.serve(.init(body: body(), cutsAfter: 40_000), at: signed(0, key))
            await cutDownload(of: signed(0, key), from: store)
            CuttingFileServer.serve(gone(), at: signed(0, key))
            serveSheet([signed(0, key)], status: sheet)

            await cutDownload(of: signed(0, key), from: store)

            XCTAssertEqual(store.interruptedBytes(for: signed(0, key)), 0)
            XCTAssertEqual(CuttingFileServer.asked(signed(0, key)).count, 2)
        }
    }

    // MARK: - Jamais deux versions recollées

    /// Le serveur répond `206` pour une autre version que celle du début.
    func test_aRestThatNamesAnotherVersion_isRefused_andTheFileStartsOver() async throws {
        let liars: [CuttingFileServer.File] = [
            .init(body: body(), claimedEtag: "\"v2\""),
            .init(body: body(), claimedTotal: 99_999),
        ]
        for (index, liar) in liars.enumerated() {
            let url = base + "menteur-\(index).mp4"
            let store = makeStore()
            CuttingFileServer.serve(.init(body: body(), cutsAfter: 40_000), at: url)
            await cutDownload(of: url, from: store)

            CuttingFileServer.serve(liar, at: url)
            await cutDownload(of: url, from: store)
            XCTAssertEqual(store.interruptedBytes(for: url), 0)

            CuttingFileServer.serve(.init(body: body(seed: 11), etag: "\"v2\""), at: url)
            let served = try await store.data(for: url)
            XCTAssertEqual(served, body(seed: 11))
        }
    }

    func test_fileChangedOnTheServer_startsOver_andServesTheNewVersionWhole() async throws {
        let url = base + "remplace.mp4"
        let store = makeStore()
        CuttingFileServer.serve(.init(body: body(), cutsAfter: 40_000), at: url)
        await cutDownload(of: url, from: store)

        let replacement = body(50_000, seed: 11)
        CuttingFileServer.serve(.init(body: replacement, etag: "\"v2\""), at: url)
        let served = try await store.data(for: url)

        XCTAssertEqual(served, replacement)
        XCTAssertEqual(CuttingFileServer.asked(url).count, 2, "la réponse entière est prise, sans troisième requête")
    }

    func test_weakOrMissingValidator_leavesNoPartial() async throws {
        for (name, etag) in [("faible.mp4", "W/\"v1\""), ("sans.mp4", nil)] as [(String, String?)] {
            let url = base + name
            let payload = body()
            let store = makeStore()
            CuttingFileServer.serve(.init(body: payload, etag: etag, cutsAfter: 40_000), at: url)
            await cutDownload(of: url, from: store)
            XCTAssertEqual(store.interruptedBytes(for: url), 0)

            CuttingFileServer.serve(.init(body: payload, etag: etag), at: url)
            let served = try await store.data(for: url)

            XCTAssertEqual(served, payload)
            XCTAssertEqual(CuttingFileServer.asked(url).map(\.range), [nil, nil])
        }
    }

    func test_wholeButUnadoptedPartial_isStillConfirmedByTheServer() async throws {
        let url = base + "dernier-octet.mp4"
        let payload = body()
        let store = makeStore()
        CuttingFileServer.serve(.init(body: payload, cutsAfter: payload.count - 1), at: url)
        await cutDownload(of: url, from: store)
        CuttingFileServer.serve(.init(body: payload), at: url)

        let served = try await store.data(for: url)

        XCTAssertEqual(served, payload)
    }

    // MARK: - Ce que le serveur refuse ne reste pas

    func test_recalledFile_erasesItsPartial() async throws {
        for status in [404, 410] {
            let url = base + "rappele-\(status).mp4"
            let store = makeStore()
            CuttingFileServer.serve(.init(body: body(), cutsAfter: 40_000), at: url)
            await cutDownload(of: url, from: store)

            CuttingFileServer.serve(.init(body: Data(), status: status), at: url)
            await cutDownload(of: url, from: store)

            XCTAssertEqual(store.interruptedBytes(for: url), 0)
        }
    }

    func test_serverAwayOrAccessRefused_keepsThePartial() async throws {
        for status in [401, 403, 503] {
            let url = base + "absent-\(status).mp4"
            let store = makeStore()
            CuttingFileServer.serve(.init(body: body(), cutsAfter: 40_000), at: url)
            await cutDownload(of: url, from: store)

            CuttingFileServer.serve(.init(body: Data(), status: status), at: url)
            await cutDownload(of: url, from: store)

            XCTAssertEqual(store.interruptedBytes(for: url), 40_000)
        }
    }

    func test_viewOnceAndEphemeral_leaveNoPartial() async throws {
        for (index, cacheControl) in ["private, no-store", "private, no-cache"].enumerated() {
            let url = base + "ephemere-\(index).mp4"
            let store = makeStore()
            CuttingFileServer.serve(.init(body: body(), cacheControl: cacheControl, cutsAfter: 40_000), at: url)
            await cutDownload(of: url, from: store)

            XCTAssertEqual(store.interruptedBytes(for: url), 0)
            let kept = await store.estimatedDiskBytes()
            XCTAssertEqual(kept, 0, "aucun octet d'un média non gardable ne reste sur l'appareil")
        }
    }

    /// Une partie gardée n'est montrée à personne avant que le serveur n'ait
    /// confirmé que le fichier existe encore.
    func test_partial_isNotReadable_beforeTheServerConfirms() async throws {
        let url = base + "relu.mp4"
        let store = makeStore()
        CuttingFileServer.serve(.init(body: body(), cutsAfter: 40_000), at: url)
        await cutDownload(of: url, from: store)
        CuttingFileServer.serve(.init(body: Data(), status: 404), at: url)

        let opened = await store.readableDownload(for: url, startsTransfer: true)
        let readable = try XCTUnwrap(opened)
        _ = try? await readable.finishedFile()

        XCTAssertEqual(readable.snapshot.file.availableBytes, 0)
        XCTAssertEqual(try readable.read(offset: 0, length: 16), Data())
    }

    // MARK: - La sauvegarde de l'appareil

    func test_receivedMedia_areNotInTheDeviceBackup() throws {
        let directory = tempDir.appendingPathComponent("hors-sauvegarde", isDirectory: true)
        _ = DiskCacheStore(policy: .mediaDocuments, baseDirectory: directory)

        XCTAssertEqual(try directory.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
    }

    // MARK: - Vider le cache efface les parties

    func test_partials_countInTheCacheSize_andLeaveWithIt() async throws {
        let url = base + "compte.mp4"
        let store = makeStore()
        CuttingFileServer.serve(.init(body: body(), cutsAfter: 40_000), at: url)
        await cutDownload(of: url, from: store)

        let measured = await store.estimatedDiskBytes()
        let attributed = await store.diskBytes(forURLs: [url])
        XCTAssertEqual(measured, 40_000)
        XCTAssertEqual(attributed, 40_000)

        let freed = await store.purge(urls: [url])
        let left = await store.estimatedDiskBytes()
        XCTAssertEqual(freed, 40_000)
        XCTAssertEqual(left, 0)
        XCTAssertEqual(store.interruptedBytes(for: url), 0)
    }

    func test_unattributedPartial_isMeasuredAndPurged() async throws {
        let url = base + "orphelin.mp4"
        let store = makeStore()
        CuttingFileServer.serve(.init(body: body(), cutsAfter: 40_000), at: url)
        await cutDownload(of: url, from: store)

        let known = await store.unattributedDiskBytes(excluding: [url])
        let orphan = await store.unattributedDiskBytes(excluding: [])
        let freed = await store.purgeUnattributed(excluding: [])

        XCTAssertEqual(known, 0)
        XCTAssertEqual(orphan, 40_000)
        XCTAssertEqual(freed, 40_000)
        XCTAssertEqual(store.interruptedBytes(for: url), 0)
    }

    func test_leavingTheAccount_leavesNoPartial() async throws {
        let url = base + "compte-quitte.mp4"
        let store = makeStore()
        CuttingFileServer.serve(.init(body: body(), cutsAfter: 40_000), at: url)
        await cutDownload(of: url, from: store)

        await store.invalidateAll()

        XCTAssertEqual(store.interruptedBytes(for: url), 0)
        let left = await store.estimatedDiskBytes()
        XCTAssertEqual(left, 0)
    }

    func test_purgeDuringATransfer_leavesNothingBehind() async throws {
        let url = base + "purge-en-vol.mp4"
        let store = makeStore()
        CuttingFileServer.serve(.init(body: body(), cutsAfter: 20_000, hangs: true), at: url)
        let download = Task { try await store.data(for: url, progress: { _, _ in }) }
        let deadline = Date().addingTimeInterval(3)
        while store.interruptedBytes(for: url) < 20_000, Date() < deadline { try await Task.sleep(for: .milliseconds(10)) }

        await store.purge(urls: [url])
        _ = try? await download.value

        XCTAssertEqual(store.interruptedBytes(for: url), 0)
        let left = await store.estimatedDiskBytes()
        XCTAssertEqual(left, 0)
    }

    // MARK: - Le budget

    func test_overBudget_theOldestPartialLeavesFirst() async throws {
        let store = makeStore(policy: CachePolicy(
            ttl: .months(6), staleTTL: nil, maxItemCount: nil, storageLocation: .disk(subdir: "Budget", maxBytes: 70_000)
        ))
        let old = base + "vieux.mp4"
        let recent = base + "recent.mp4"
        for url in [old, recent] {
            CuttingFileServer.serve(.init(body: body(), cutsAfter: 40_000), at: url)
            await cutDownload(of: url, from: store)
        }
        try age(old, in: store, by: 30 * 24 * 3600)

        await store.evictOverBudget()

        XCTAssertEqual(store.interruptedBytes(for: old), 0)
        XCTAssertEqual(store.interruptedBytes(for: recent), 40_000)
    }

    func test_diskAlmostFull_takesAnIdlePartial() async throws {
        let url = base + "disque-plein.mp4"
        let store = makeStore()
        CuttingFileServer.serve(.init(body: body(), cutsAfter: 40_000), at: url)
        await cutDownload(of: url, from: store)

        await store.evictUnderDiskPressure(availableBytes: 0)

        XCTAssertEqual(store.interruptedBytes(for: url), 0)
        let left = await store.estimatedDiskBytes()
        XCTAssertEqual(left, 0)
    }

    func test_aMonthLater_thePartialIsStillThere() async throws {
        let url = base + "un-mois.mp4"
        let payload = body()
        let store = makeStore()
        CuttingFileServer.serve(.init(body: payload, cutsAfter: 40_000), at: url)
        await cutDownload(of: url, from: store)
        try age(url, in: store, by: 31 * 24 * 3600)

        await store.evictExpired()
        await store.evictOverBudget()
        CuttingFileServer.serve(.init(body: payload), at: url)
        let served = try await store.data(for: url)

        XCTAssertEqual(served, payload)
        XCTAssertEqual(CuttingFileServer.asked(url).last?.range, "bytes=40000-")
    }

    private func age(_ url: String, in store: DiskCacheStore, by seconds: TimeInterval) throws {
        try FileManager.default.setAttributes(
            [.modificationDate: Date(timeIntervalSinceNow: -seconds)],
            ofItemAtPath: store.partials.fileURL(for: DiskCacheStore.fileKey(for: url)).path
        )
    }
}
