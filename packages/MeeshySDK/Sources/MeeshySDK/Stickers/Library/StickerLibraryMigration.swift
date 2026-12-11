import Foundation

/// **Le registre des stickers locaux déjà portés vers la bibliothèque du serveur** (#23150) : identifiant local
/// (nom de fichier de « Mes stickers ») → identifiant opaque. Persisté en JSON quand un fichier est donné, en
/// mémoire sinon (témoins). Un fichier illisible repart vide : la migration est rejouable, la résolution du
/// serveur rendant l'identifiant déjà rangé sans un octet.
public actor StickerLibraryLedger {
    private let fileURL: URL?
    private var entries: [String: String]?

    public init(fileURL: URL?) {
        self.fileURL = fileURL
    }

    public func serverID(forLocalID localID: String) -> String? {
        loaded()[localID]
    }

    public func record(localID: String, serverID: String) {
        var current = loaded()
        guard current[localID] != serverID else { return }
        current[localID] = serverID
        entries = current
        persist(current)
    }

    public func snapshot() -> [String: String] {
        loaded()
    }

    private func loaded() -> [String: String] {
        if let entries { return entries }
        let read = fileURL.flatMap { try? Data(contentsOf: $0) }
            .flatMap { try? JSONDecoder().decode([String: String].self, from: $0) } ?? [:]
        entries = read
        return read
    }

    private func persist(_ value: [String: String]) {
        guard let fileURL, let data = try? JSONEncoder().encode(value) else { return }
        try? data.write(to: fileURL, options: .atomic)
    }
}

/// **La bibliothèque locale passe UNE fois vers les identifiants du serveur, sans double effet** (#23150).
///
/// Chaque sticker local non encore porté est lu, désigné par l'empreinte de ses octets (`sha256:` — les octets
/// d'origine d'un sticker déjà gardé ne sont plus sur l'appareil), rangé par le téléverseur AU NOM DU COMPTE
/// donné, et inscrit au registre AUSSITÔT : une migration interrompue reprend où elle s'est arrêtée, une migration
/// rejouée ne téléverse rien de ce qui est déjà inscrit, et deux appels concurrents n'en font qu'un.
///
/// Une passe est BORNÉE (`limit` rangements au plus) et s'ARRÊTE au premier refus du serveur : une grosse
/// bibliothèque ne vide jamais le seau de débit des téléversements au détriment des vrais collages.
public actor StickerLibraryMigration {
    private let uploader: StickerLibraryUploading
    private let ledger: StickerLibraryLedger
    private var running: Task<[String: String], Never>?

    public init(uploader: StickerLibraryUploading, ledger: StickerLibraryLedger) {
        self.uploader = uploader
        self.ledger = ledger
    }

    /// Porte les identifiants locaux donnés et rend le registre complet. Un sticker illisible reste local et
    /// n'arrête pas la passe ; un refus du serveur l'arrête, et tout ce qui reste sera repris à la passe suivante.
    public func migrate(localIDs: [String], alt: String, account: StickerLibraryAccount, limit: Int,
                        origin: @escaping @Sendable (String) -> StickerLibraryOrigin,
                        load: @escaping @Sendable (String) async -> StickerLibraryImage?) async -> [String: String] {
        if let running { return await running.value }
        let uploader = self.uploader
        let ledger = self.ledger
        let task = Task<[String: String], Never> {
            var ported = 0
            for localID in localIDs {
                guard ported < limit else { break }
                guard await ledger.serverID(forLocalID: localID) == nil, let image = await load(localID) else { continue }
                let key = StickerSourceKey.bytes(image.bytes)
                do {
                    let ref = try await uploader.reference(for: key, alt: alt, origin: origin(localID), account: account,
                                                           image: { image })
                    await ledger.record(localID: localID, serverID: ref.id)
                    ported += 1
                } catch {
                    break
                }
            }
            return await ledger.snapshot()
        }
        running = task
        defer { running = nil }
        return await task.value
    }
}
