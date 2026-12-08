// apps/ios/Meeshy/Features/Main/Services/StickerCombinationCenter.swift

import Combine
import Foundation
import MeeshySDK

/// **Les stickers qui se réunissent, tels que CE binaire sait les montrer (#22858).**
///
/// La table des combinaisons (`docs/product/stickers-a-deux.md`) est publiée par le catalogue ; le SDK la garde sur
/// l'appareil (`StickerCombinationStore`). Ce centre la tient LISIBLE SANS ATTENDRE : une conversation s'ouvre avec
/// ses fusions déjà en place, la copie de l'appareil d'abord, et la table relue arrive ensuite à qui la suit.
///
/// Il décide aussi de ce qui se joue ici : une fusion que ce binaire ne sait pas dessiner ne retire rien du fil.
/// Sa combinaison est écartée, et les deux moitiés restent deux stickers, comme chez un client plus ancien.
@MainActor
final class StickerCombinationCenter {
    static let shared = StickerCombinationCenter()

    /// Une `deinit` isolée au MainActor tue xctest au démontage (Swift #85663) : celle-ci ne l'est pas.
    nonisolated deinit {}

    /// La table courante, et chacune de celles qui la remplacent.
    let table: CurrentValueSubject<StickerCombinationTable, Never>

    private let store: any StickerCombinationStoreProviding
    private var isRevalidating = false

    init(store: any StickerCombinationStoreProviding = StickerCombinationStore.shared) {
        self.store = store
        self.table = CurrentValueSubject(Self.displayable(store.storedTable()))
    }

    /// Relit la table si sa copie a vieilli. Appelé quand une conversation s'ouvre ; ne bloque rien.
    func revalidate() {
        guard !isRevalidating else { return }
        isRevalidating = true
        Task { [weak self] in
            await self?.adoptRevalidated()
        }
    }

    func adoptRevalidated() async {
        let fresh = await store.revalidated()
        isRevalidating = false
        guard let fresh else { return }
        let shown = Self.displayable(fresh)
        guard shown != table.value else { return }
        table.send(shown)
    }

    /// Les combinaisons dont ce binaire sait montrer la fusion : aujourd'hui, celles dont le sticker entier est un
    /// sticker du catalogue Meeshy, qui a son film.
    nonisolated static func displayable(_ table: StickerCombinationTable) -> StickerCombinationTable {
        StickerCombinationTable(table.combinations.filter { StickerCatalogueTemplate(templateId: $0.fusion) != nil })
    }
}
