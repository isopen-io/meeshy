import XCTest
import CryptoKit
@testable import MeeshySDK

/// #25229 — l'adresse signée d'un fichier change à chaque pas d'heure ; le
/// fichier, lui, ne change pas. Deux adresses du même fichier désignent la même
/// copie sur l'appareil, deux fichiers n'en partagent jamais une.
final class MediaCacheIdentityTests: XCTestCase {

    private static let base = MeeshyConfig.shared.apiBaseURL
    private static let piece = "68f0c0c0c0c0c0c0c0c0c0c0"
    private static let reader = "68f1c1c1c1c1c1c1c1c1c1c1"
    private static let storageKey = "2026/10/68c07400/9f86d081884c7d659a2feaa0c55ad015.mp4"

    private var directory: URL!
    private var store: DiskCacheStore!

    override func setUp() async throws {
        try await super.setUp()
        directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("media-identity-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        store = DiskCacheStore(policy: .mediaVideo, baseDirectory: directory)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: directory)
        store = nil
        directory = nil
        try await super.tearDown()
    }

    private static func signed(_ key: String = storageKey, expiresAt: Int, mac: String = "AAAAAAAAAAAAAAAAAAAAAA") -> String {
        let encoded = key.replacingOccurrences(of: "/", with: "%2F")
        return "\(base)/attachments/signed/\(piece).\(reader).\(expiresAt).\(mac)/\(encoded)"
    }

    private func write(_ bytes: [UInt8], named name: String) throws -> URL {
        let url = directory.appendingPathComponent(name)
        try Data(bytes).write(to: url)
        return url
    }

    private static func formerFileName(_ address: String) -> String {
        let hex = SHA256.hash(data: Data(address.utf8)).prefix(8).map { String(format: "%02x", $0) }.joined()
        return "\(hex).\(URL(string: address)?.pathExtension ?? "")"
    }

    // MARK: - Une identité par fichier

    func test_fileKey_sameFileSignedAtTwoHours_isTheSame() {
        XCTAssertEqual(
            DiskCacheStore.fileKey(for: Self.signed(expiresAt: 1_760_000_400, mac: "AAAAAAAAAAAAAAAAAAAAAA")),
            DiskCacheStore.fileKey(for: Self.signed(expiresAt: 1_760_004_000, mac: "BBBBBBBBBBBBBBBBBBBBBB"))
        )
    }

    func test_fileKey_twoFilesSignedAtTheSameHour_differ() {
        XCTAssertNotEqual(
            DiskCacheStore.fileKey(for: Self.signed(expiresAt: 1_760_000_400)),
            DiskCacheStore.fileKey(for: Self.signed("2026/10/68c07400/other.mp4", expiresAt: 1_760_000_400))
        )
    }

    func test_fileKey_signedAddress_isTheIdentityOfItsStorageKey() {
        XCTAssertEqual(
            DiskCacheStore.fileKey(for: Self.signed(expiresAt: 1_760_000_400)),
            DiskCacheStore.fileKey(for: TusUploadManager.renderCacheKey(forFileUrl: Self.storageKey))
        )
    }

    func test_fileKey_prefixedPosterKey_followsTheFileNotTheHour() {
        XCTAssertEqual(
            DiskCacheStore.fileKey(for: "thumb:" + Self.signed(expiresAt: 1_760_000_400)),
            DiskCacheStore.fileKey(for: "thumb:" + Self.signed(expiresAt: 1_760_004_000))
        )
        XCTAssertNotEqual(
            DiskCacheStore.fileKey(for: "thumb:" + Self.signed(expiresAt: 1_760_000_400)),
            DiskCacheStore.fileKey(for: Self.signed(expiresAt: 1_760_000_400))
        )
    }

    func test_fileKey_unsignedAddresses_keepTheirFormerName() {
        for address in ["https://cdn.meeshy.me/u/i/2025/11/a.jpg",
                        "\(Self.base)/attachments/file/2025/10/a.mp4",
                        "\(Self.base)/attachments/signed/not-a-token/2025%2Fa.mp4"] {
            XCTAssertEqual(DiskCacheStore.fileKey(for: address), Self.formerFileName(address), address)
        }
    }

    // MARK: - La copie se retrouve à l'heure suivante

    func test_cachedFileURL_addressSignedAgain_findsTheSameCopy() async throws {
        let source = try write([1, 2, 3], named: "source.mp4")
        await store.seed(copyingLocalFile: source, for: Self.signed(expiresAt: 1_760_000_400))

        XCTAssertNotNil(store.cachedFileURL(for: Self.signed(expiresAt: 1_760_004_000)))
    }

    // MARK: - Les copies rangées avant ce lot

    func test_cachedFileURL_copyFiledUnderTheFormerName_isStillFound() async throws {
        let address = Self.signed(expiresAt: 1_760_000_400)
        _ = try write([7, 7, 7], named: Self.formerFileName(address))

        let found = try XCTUnwrap(store.cachedFileURL(for: address))
        XCTAssertEqual(try Data(contentsOf: found), Data([7, 7, 7]))
        XCTAssertNotNil(store.cachedFileURL(for: Self.signed(expiresAt: 1_760_004_000)),
                        "une copie retrouvée vaut ensuite pour toutes les heures")
    }

    func test_isCached_copyFiledUnderTheFormerName_isTrue() async throws {
        let address = Self.signed(expiresAt: 1_760_000_400)
        _ = try write([7], named: Self.formerFileName(address))

        let cached = await store.isCached(address)
        XCTAssertTrue(cached)
    }

    func test_load_copyFiledUnderTheFormerName_isServed() async throws {
        let address = Self.signed(expiresAt: 1_760_000_400)
        _ = try write([7, 8], named: Self.formerFileName(address))

        let bytes = await store.load(for: address).snapshot()?.first
        XCTAssertEqual(bytes, Data([7, 8]))
    }

    func test_purge_copyFiledUnderTheFormerName_leavesNothing() async throws {
        let address = Self.signed(expiresAt: 1_760_000_400)
        let former = try write([7, 8], named: Self.formerFileName(address))

        let freed = await store.purge(urls: [address])
        XCTAssertEqual(freed, 2)
        XCTAssertFalse(FileManager.default.fileExists(atPath: former.path))
    }

    func test_unattributedDiskBytes_copyFiledUnderTheFormerName_isAttributed() async throws {
        let address = Self.signed(expiresAt: 1_760_000_400)
        _ = try write([7, 8], named: Self.formerFileName(address))

        let residue = await store.unattributedDiskBytes(excluding: [address])
        XCTAssertEqual(residue, 0)
    }

    func test_evict_copyFiledUnderTheFormerName_isGone() async throws {
        let address = Self.signed(expiresAt: 1_760_000_400)
        _ = try write([7, 8], named: Self.formerFileName(address))

        await store.remove(for: address)
        let cached = await store.isCached(address)
        XCTAssertFalse(cached, "une protection expirée ne laisse pas sa copie sous l'ancien nom")
    }

    // MARK: - Effacer un média

    func test_forgetMedia_signedVideo_leavesNeitherVideoNorPoster() async throws {
        let key = "2026/10/68c07400/\(UUID().uuidString.lowercased()).mp4"
        let address = try XCTUnwrap(MeeshyConfig.resolveMediaURL(key)).absoluteString
        await CacheCoordinator.shared.video.store(Data([1]), for: address)
        await CacheCoordinator.shared.thumbnails.store(Data([1]), for: "thumb:" + address)

        await CacheCoordinator.shared.forgetMedia(at: key)

        XCTAssertNil(CacheCoordinator.videoLocalFileURL(for: address))
        XCTAssertNil(CacheCoordinator.thumbnailLocalFileURL(for: "thumb:" + address))
    }
}
