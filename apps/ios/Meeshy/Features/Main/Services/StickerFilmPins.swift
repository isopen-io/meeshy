// apps/ios/Meeshy/Features/Main/Services/StickerFilmPins.swift

import Foundation
import MeeshySDK
import MeeshyUI

/// **Ce qui ne sort jamais du cache des films de stickers : les favoris et les récents du compte (#23108).**
///
/// Le magasin des films borne son dossier et en sort d'abord ce qui a servi il y a le plus longtemps
/// (`StickerFilmStore.ceiling`). Il ne sait pas ce que quelqu'un aime : c'est l'application qui le lui dit, au
/// moment où il s'apprête à sortir quelque chose (`MeeshyApp.bootCaches`). Tant qu'elle ne l'a pas dit, il ne
/// sort rien.
///
/// Seuls les stickers du catalogue Meeshy ont un film dans ce magasin : un emoji, un gabarit, une image de
/// « Mes stickers » ou un Mee n'y épinglent rien.
nonisolated struct StickerFilmPins: StickerFilmPinning {
    private let usage: @MainActor @Sendable () -> [StickerUsageEntry]

    init(usage: @escaping @MainActor @Sendable () -> [StickerUsageEntry] = {
        StickerUsageStore.shared.favorites + StickerUsageStore.shared.recents
    }) {
        self.usage = usage
    }

    /// Les gabarits du catalogue parmi ces entrées.
    static func templateIds(in entries: [StickerUsageEntry]) -> Set<String> {
        Set(entries.filter { $0.kind == .catalogue }.map(\.value))
    }

    func pinnedTemplateIds() async -> Set<String> {
        let entries = await usage()
        return Self.templateIds(in: entries)
    }
}
