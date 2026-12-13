import Foundation

// MARK: - Chercher dans les packs installés d'abord, puis dans les autres (#23736)

/// Un résultat de recherche, et si son pack est déjà installé : sinon, l'utiliser installera le pack.
public struct StickerSearchHit: Equatable, Sendable {
    public let match: StickerMatch
    public let installed: Bool

    public init(match: StickerMatch, installed: Bool) {
        self.match = match
        self.installed = installed
    }
}

/// **La recherche de la feuille de stickers** — miroir de `searchStickersInstalledFirst`
/// (`packages/shared/utils/sticker-search.ts`) : les stickers des packs INSTALLÉS d'abord, puis
/// le contenu des autres packs, qu'un pack masqué ne rejoint jamais s'il n'est pas installé.
/// Sur l'appareil : aucun texte tapé ne part au serveur (directive du porteur du 2026-12-13).
extension StickerSearchIndex {

    public func searchInstalledFirst(
        _ query: String,
        installed: Set<String>,
        hidden: Set<String> = [],
        limit: Int? = nil,
        perCategory: Int? = nil
    ) -> [StickerSearchHit] {
        let bound = limit ?? Self.searchLimit
        let mine = search(query, options: StickerQueryOptions(limit: bound, packs: installed, perCategory: perCategory))
            .map { StickerSearchHit(match: $0, installed: true) }
        let room = bound - mine.count
        guard room > 0 else { return mine }
        let others = Set(entries.map(\.pack)).subtracting(installed).subtracting(hidden)
        let theirs = search(query, options: StickerQueryOptions(limit: room, packs: others, perCategory: perCategory))
            .map { StickerSearchHit(match: $0, installed: false) }
        return mine + theirs
    }
}
