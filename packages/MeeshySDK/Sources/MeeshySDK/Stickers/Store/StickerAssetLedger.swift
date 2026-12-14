import Foundation

/// **Le registre d'un dossier d'actifs (#23147)** : ce que pèse chaque actif, et quand il a servi pour la
/// dernière fois. Ce qui sort quand le dossier dépasse son plafond, c'est la loi du plafond des films
/// (`StickerFilmCeiling`) qui le dit : la même pour un film `.lottie` et pour une image `.webp`.
///
/// - Il se mesure du disque une fois, à la première écriture : le poids d'un actif est la taille de son
///   fichier, sa dernière vue la date de modification du fichier. Le magasin avance cette date quand l'actif
///   sert, au plus une fois par `touchFloor` : une bulle qui repasse à l'écran n'écrit rien, et l'ordre des
///   usages survit au redémarrage.
/// - Une vue notée avant la mesure n'est pas perdue : elle se fond dans la mesure.
struct StickerAssetLedger: Sendable {
    static let touchFloor: TimeInterval = 3600

    struct Entry: Sendable, Equatable {
        let bytes: Int
        let lastSeen: Date
    }

    let ceiling: StickerFilmCeiling
    private var entries: [String: Entry]?
    private var views: [String: Date] = [:]

    init(ceiling: StickerFilmCeiling) {
        self.ceiling = ceiling
    }

    var isMeasured: Bool { entries != nil }

    /// La mesure du disque, que le magasin fait hors du verrou.
    mutating func install(_ measured: [String: Entry]) {
        guard entries == nil else { return }
        var merged = measured
        for (name, seen) in views {
            guard let entry = merged[name] else { continue }
            merged[name] = Entry(bytes: entry.bytes, lastSeen: max(entry.lastSeen, seen))
        }
        entries = merged
        views = [:]
    }

    /// Un actif du dossier vient de servir.
    mutating func served(_ name: String, at instant: Date) {
        guard entries != nil else {
            views[name] = max(views[name] ?? .distantPast, instant)
            return
        }
        guard let entry = entries?[name] else { return }
        entries?[name] = Entry(bytes: entry.bytes, lastSeen: max(entry.lastSeen, instant))
    }

    /// Un actif vient d'être écrit dans le dossier.
    mutating func wrote(_ name: String, bytes: Int, at instant: Date) {
        entries?[name] = Entry(bytes: bytes, lastSeen: instant)
    }

    /// Ce que le plafond fait sortir, retiré du registre ; le magasin en efface les fichiers. Ce que `pinned`
    /// nomme reste : l'actif qu'on vient d'écrire ne sort pas, même daté d'une horloge qui a reculé.
    mutating func evictions(keeping pinned: Set<String> = []) -> [String] {
        guard let current = entries else { return [] }
        let kept = current.map { StickerKeptFilm(name: $0.key, bytes: $0.value.bytes, lastSeen: $0.value.lastSeen) }
        let leaving = ceiling.evicted(from: kept, keeping: pinned)
        for name in leaving {
            entries?[name] = nil
        }
        return leaving
    }

    /// Les actifs d'un dossier, tels que le disque les porte.
    static func measure(_ directory: URL) -> [String: Entry] {
        let keys: Set<URLResourceKey> = [.fileSizeKey, .contentModificationDateKey, .isRegularFileKey]
        let files = (try? FileManager.default.contentsOfDirectory(at: directory,
                                                                  includingPropertiesForKeys: Array(keys))) ?? []
        let extensions = Set(StickerAssetFormat.allCases.map(\.rawValue))
        return files.reduce(into: [:]) { table, file in
            guard extensions.contains(file.pathExtension), let values = try? file.resourceValues(forKeys: keys),
                  values.isRegularFile == true, let bytes = values.fileSize else { return }
            table[file.lastPathComponent] = Entry(bytes: bytes, lastSeen: values.contentModificationDate ?? .distantPast)
        }
    }

    /// Date un fichier de l'instant où il a servi, s'il ne l'a pas été depuis `touchFloor`.
    static func touch(_ file: URL, stored: Date?, at instant: Date) {
        guard instant.timeIntervalSince(stored ?? .distantPast) >= touchFloor else { return }
        stamp(file, at: instant)
    }

    static func stamp(_ file: URL, at instant: Date) {
        try? FileManager.default.setAttributes([.modificationDate: instant], ofItemAtPath: file.path)
    }
}
