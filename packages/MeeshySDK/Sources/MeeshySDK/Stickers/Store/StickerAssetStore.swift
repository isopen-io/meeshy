import CryptoKit
import Foundation

/// Ce qui garde les actifs des stickers de packs sur l'appareil.
public protocol StickerAssetStoreProviding: Sendable {
    /// Les octets de l'actif que `variant` nomme : du cache pré-rempli ou du disque s'ils y sont intacts, sinon
    /// téléchargés par leur empreinte (`GET /api/v1/pack-assets/<sha16>.<ext>`, public, sans jeton), vérifiés
    /// AVANT d'être écrits, puis gardés. Jette `StickerStoreError`.
    func data(for variant: StickerPackVariant) async throws -> Data

    /// Les mêmes s'ils sont déjà sur l'appareil, intacts ; jamais de réseau. Une lecture compte comme un usage.
    /// Elle lit le disque et vérifie l'empreinte sur le fil qui l'appelle : de quoi peindre une cellule dès sa
    /// première image, pas de quoi parcourir une liste.
    func storedData(for variant: StickerPackVariant) -> Data?
}

/// **Les actifs des stickers de packs, sur l'appareil, par empreinte (#23141 § 6, #23147).**
///
/// - Un actif se nomme par son empreinte SHA-256 : il ne change jamais, donc il n'expire jamais et ne se
///   revalide jamais. Ses octets se vérifient — poids et empreinte ENTIÈRE — avant d'être écrits, puis à
///   chaque lecture : un téléchargement qui ne les tient pas est refusé et jamais gardé, un fichier altéré ne
///   sert pas et se retélécharge.
/// - Le cache pré-rempli de l'application sert d'abord, sans rien copier.
/// - Deux demandes simultanées du même actif partagent une seule requête, et un actif injoignable le dit au
///   dernier essai de `retry`.
/// - Le DOSSIER a un plafond : au-delà, les actifs sortent du moins récemment servi au plus récent, et un
///   actif sorti se retélécharge par son empreinte à la demande suivante.
///
/// `Caches/meeshy-sticker-assets` : tout s'y retélécharge, et le système peut le reprendre quand la place
/// manque.
public actor StickerAssetStore: StickerAssetStoreProviding {
    public static let shared = StickerAssetStore()

    /// Le plafond du dossier, mesuré sur les vingt packs officiels que la conversion du catalogue publie
    /// (#23144) : un lecteur qui a tout vu dans sa langue y garde au plus 94,2 Mio (3 404 actifs en français,
    /// dont 29,1 Mio de films et 65,1 Mio d'images de transition, #23258). Tout ce qu'un lecteur voit tient
    /// dessous, avec la marge des packs de tiers.
    public static let defaultCeiling = 128 * 1024 * 1024

    private let directory: URL
    private let prefilled: StickerPrefilledCache?
    private let transport: any StickerPackTransporting
    private let apiBaseURL: @Sendable () -> String
    private let retry: StickerPackRetry
    private let clock: @Sendable () -> Date
    private let ledger: Locked<StickerAssetLedger>
    private var downloads: [String: Task<Data, any Error>] = [:]

    public init(
        directory: URL = StickerAssetStore.defaultDirectory,
        ceiling: Int = StickerAssetStore.defaultCeiling,
        prefilled: StickerPrefilledCache? = StickerPrefilledCache.bundled(),
        transport: any StickerPackTransporting = URLSessionStickerPackTransport(),
        apiBaseURL: @escaping @Sendable () -> String = { MeeshyConfig.shared.apiBaseURL },
        retry: StickerPackRetry = .standard,
        clock: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.directory = directory
        self.prefilled = prefilled
        self.transport = transport
        self.apiBaseURL = apiBaseURL
        self.retry = retry
        self.clock = clock
        self.ledger = Locked(StickerAssetLedger(ceiling: StickerFilmCeiling(bytes: ceiling)))
    }

    public static var defaultDirectory: URL {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return caches.appendingPathComponent("meeshy-sticker-assets", isDirectory: true)
    }

    public nonisolated func storedData(for variant: StickerPackVariant) -> Data? {
        guard Self.isAddressable(variant) else { return nil }
        if let bundled = prefilled?.assetData(variant), Self.holds(bundled, variant) { return bundled }
        let file = location(of: variant)
        guard let data = try? Data(contentsOf: file), Self.holds(data, variant) else { return nil }
        let now = clock()
        let stored = try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
        StickerAssetLedger.touch(file, stored: stored, at: now)
        let name = file.lastPathComponent
        ledger.mutate { $0.served(name, at: now) }
        return data
    }

    public func data(for variant: StickerPackVariant) async throws -> Data {
        guard Self.isAddressable(variant) else { throw StickerStoreError.corrupt }
        if let stored = storedData(for: variant) { return stored }
        let demand = "\(variant.sha256).\(variant.format.rawValue)#\(variant.bytes)"
        if let running = downloads[demand] { return try await running.value }
        let download = Task { try await self.download(variant) }
        downloads[demand] = download
        defer { downloads[demand] = nil }
        return try await download.value
    }

    private func download(_ variant: StickerPackVariant) async throws -> Data {
        let address = PackAssetsEndpoint.byFile(file: variant.assetFile).absoluteURLString(apiBaseURL: apiBaseURL())
        guard let url = URL(string: address) else { throw StickerStoreError.unreachable }
        let response = try await retry.response(from: transport, url: url, headers: [:])
        guard response.status == 200 else { throw StickerStoreError.refused(status: response.status) }
        guard Self.holds(response.body, variant) else { throw StickerStoreError.corrupt }
        keep(response.body, for: variant)
        return response.body
    }

    /// Écrit un actif vérifié, le date, puis fait sortir ce que le plafond désigne. Le dossier se recrée à
    /// chaque écriture : le système peut le reprendre pendant que l'application vit. Un disque qui refuse
    /// l'écriture ne refuse pas l'actif : il sert sans être gardé, et l'échec se journalise.
    private func keep(_ data: Data, for variant: StickerPackVariant) {
        let file = location(of: variant)
        let written: Void? = bestEffort("stickers.assets.keep", category: .cache) {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try data.write(to: file, options: .atomic)
        }
        guard written != nil else { return }
        let now = clock()
        StickerAssetLedger.stamp(file, at: now)
        if !ledger.read({ $0.isMeasured }) {
            let measured = StickerAssetLedger.measure(directory)
            ledger.mutate { $0.install(measured) }
        }
        let name = file.lastPathComponent
        let bytes = data.count
        let leaving = ledger.mutate { ledger -> [String] in
            ledger.wrote(name, bytes: bytes, at: now)
            return ledger.evictions(keeping: [name])
        }
        for evicted in leaving {
            try? FileManager.default.removeItem(at: directory.appendingPathComponent(evicted))
        }
    }

    private nonisolated func location(of variant: StickerPackVariant) -> URL {
        directory.appendingPathComponent("\(variant.sha256).\(variant.format.rawValue)")
    }

    /// Une variante dont l'empreinte peut nommer un fichier : de l'hexadécimal, et un poids que son format admet.
    static func isAddressable(_ variant: StickerPackVariant) -> Bool {
        StickerRefPattern.isLowerHex(variant.sha256, count: 64) && (1...variant.format.maxBytes).contains(variant.bytes)
    }

    /// Les octets tiennent-ils ce que la variante engage : son poids, et son empreinte ENTIÈRE ?
    static func holds(_ data: Data, _ variant: StickerPackVariant) -> Bool {
        data.count == variant.bytes && digest(data) == variant.sha256
    }

    static func digest(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}
