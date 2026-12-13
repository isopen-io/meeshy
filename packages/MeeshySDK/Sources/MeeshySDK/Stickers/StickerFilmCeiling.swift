import Foundation

// MARK: - Le plafond d'un dossier de films (#23108)

/// Un film gardé sur l'appareil, tel que le plafond le voit : son nom, son
/// poids, et la dernière fois qu'il a servi.
public struct StickerKeptFilm: Sendable, Equatable {
    public let name: String
    public let bytes: Int
    public let lastSeen: Date

    public init(name: String, bytes: Int, lastSeen: Date) {
        self.name = name
        self.bytes = bytes
        self.lastSeen = lastSeen
    }
}

/// **Ce qui sort d'un dossier de films quand il dépasse son plafond.**
///
/// - Sous le plafond, rien ne sort.
/// - Au-delà, les films sortent du moins récemment vu au plus récent, jusqu'à
///   ce que le dossier repasse sous `relief` : un cran sous le plafond, pour
///   qu'un film de plus ne déclenche pas une sortie à chaque écriture.
/// - Un film épinglé ne sort jamais, même seul au-dessus du plafond : un
///   favori qu'on retire à quelqu'un lui coûte plus que la place qu'il prend.
/// - À date égale, l'ordre des noms départage : deux lectures du même dossier
///   rendent la même sortie.
public struct StickerFilmCeiling: Sendable, Equatable {
    public let bytes: Int
    public let relief: Int

    /// - Parameter relief: ce à quoi une sortie ramène le dossier ; par défaut
    ///   les neuf dixièmes du plafond, et jamais au-dessus de lui.
    public init(bytes: Int, relief: Int? = nil) {
        let ceiling = max(0, bytes)
        self.bytes = ceiling
        self.relief = min(ceiling, max(0, relief ?? ceiling - ceiling / 10))
    }

    public func evicted(from films: [StickerKeptFilm], keeping pinned: Set<String>) -> [String] {
        let total = films.reduce(0) { $0 + $1.bytes }
        guard total > bytes else { return [] }
        let candidates = films
            .filter { !pinned.contains($0.name) }
            .sorted { ($0.lastSeen, $0.name) < ($1.lastSeen, $1.name) }
        var remaining = total
        return candidates.prefix { film in
            guard remaining > relief else { return false }
            remaining -= film.bytes
            return true
        }.map(\.name)
    }
}

/// Ce qui dit QUELS stickers ne sortent jamais du dossier : leurs gabarits
/// (`cat.<dossier>.<nom>`). L'hôte le sait, pas le magasin.
public protocol StickerFilmPinning: Sendable {
    func pinnedTemplateIds() async -> Set<String>
}

/// **Le registre d'un dossier de films** : ce que chaque film pèse, et quand
/// il a servi pour la dernière fois.
///
/// - Il se relit du disque une fois, à la première question : le poids d'un
///   film est la taille de son fichier, et sa dernière vue la date de
///   modification du fichier, que le registre avance quand le film sert.
/// - En mémoire, chaque vue compte. Sur le disque, la date n'avance pas plus
///   souvent que `touchFloor` : une bulle qui repasse à l'écran n'écrit rien.
/// - Un fichier que le système a repris reste inscrit jusqu'à sa sortie ou sa
///   réécriture : le dossier paraît alors plus lourd qu'il n'est, jamais plus
///   léger.
struct StickerFilmLedger {
    static let touchFloor: TimeInterval = 3600
    static let filmExtension = "lottie"

    private struct Entry {
        let bytes: Int
        let lastSeen: Date
        let touched: Date
    }

    let ceiling: StickerFilmCeiling
    private let directory: URL
    private var entries: [String: Entry]?

    init(directory: URL, ceiling: StickerFilmCeiling) {
        self.directory = directory
        self.ceiling = ceiling
    }

    /// Un film vient d'être écrit dans le dossier.
    mutating func wrote(_ name: String, bytes: Int, at instant: Date) {
        measure()
        touch(name, at: instant)
        entries?[name] = Entry(bytes: bytes, lastSeen: instant, touched: instant)
    }

    /// Un film du dossier vient de servir.
    mutating func served(_ name: String, at instant: Date) {
        measure()
        guard let known = entries?[name] else { return }
        let touches = instant.timeIntervalSince(known.touched) >= Self.touchFloor
        if touches { touch(name, at: instant) }
        entries?[name] = Entry(
            bytes: known.bytes,
            lastSeen: max(known.lastSeen, instant),
            touched: touches ? instant : known.touched
        )
    }

    /// Un film a quitté le dossier par une autre porte que le plafond.
    mutating func removed(_ name: String) {
        entries?[name] = nil
    }

    /// Le dossier pèse-t-il plus que son plafond ?
    mutating func isOverCeiling() -> Bool {
        measure()
        let total = (entries ?? [:]).values.reduce(0) { $0 + $1.bytes }
        return total > ceiling.bytes
    }

    /// Sort du dossier ce que le plafond désigne, et rend les noms sortis.
    @discardableResult
    mutating func relieve(keeping pinned: Set<String>) -> [String] {
        measure()
        let films = (entries ?? [:]).map { name, entry in
            StickerKeptFilm(name: name, bytes: entry.bytes, lastSeen: entry.lastSeen)
        }
        let leaving = ceiling.evicted(from: films, keeping: pinned)
        for name in leaving {
            try? FileManager.default.removeItem(at: directory.appendingPathComponent(name))
            entries?[name] = nil
        }
        return leaving
    }

    private mutating func measure() {
        guard entries == nil else { return }
        let keys: Set<URLResourceKey> = [.fileSizeKey, .contentModificationDateKey]
        let urls = (try? FileManager.default.contentsOfDirectory(
            at: directory,
            includingPropertiesForKeys: Array(keys)
        )) ?? []
        entries = urls.reduce(into: [String: Entry]()) { table, url in
            guard url.pathExtension == Self.filmExtension,
                  let values = try? url.resourceValues(forKeys: keys),
                  let bytes = values.fileSize else { return }
            let seen = values.contentModificationDate ?? .distantPast
            table[url.lastPathComponent] = Entry(bytes: bytes, lastSeen: seen, touched: seen)
        }
    }

    private func touch(_ name: String, at instant: Date) {
        let path = directory.appendingPathComponent(name).path
        try? FileManager.default.setAttributes([.modificationDate: instant], ofItemAtPath: path)
    }
}
