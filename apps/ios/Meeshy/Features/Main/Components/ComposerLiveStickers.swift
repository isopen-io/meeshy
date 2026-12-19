import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Les stickers vivants de la feuille de l'appui long sur le sticker** (#24574) : les Instants rangés par donnée
/// (#23220) et la puce Vivant qui les fait partir en direct (#23669). C'est la vue que le panneau d'ajout portait
/// sous Stickers ; elle l'a quitté pour la feuille, et la même vue du SDK la dessine. L'onglet « Plus » ouvre la
/// rangée (#24651) : il mène à tous les stickers, et n'est jamais sélectionné.
struct ComposerLiveStickers {
    static let moreID = "more"

    let instantTabs: [StickerInstantTab]
    /// Un Instant au moins peut partir EN DIRECT : la rangée porte la puce Vivant.
    let offersVivant: Bool
    let instantTab: StickerInstantTab?
    /// `.instant` (figés) ou `.vivant` (en direct) : la puce que la vue du SDK montre.
    let chip: StickerFlatChip
    private let onVivant: (Bool) -> Void
    private let onTab: (StickerInstantTab) -> Void
    /// « Plus » : tous les stickers ; `nil`, l'onglet n'est pas posé (une puce sans effet n'existe pas).
    private let onMore: (() -> Void)?

    init(catalogue: StickerCatalogueSource?, vivant: Bool, tab chosen: StickerInstantTab?,
         onVivant: @escaping (Bool) -> Void = { _ in },
         onTab: @escaping (StickerInstantTab) -> Void = { _ in },
         onMore: (() -> Void)? = nil) {
        let items = ComposerStickerShelf.instantItems(catalogue: catalogue)
        let offersVivant = items.contains { $0.chip == .vivant }
        let chip: StickerFlatChip = vivant && offersVivant ? .vivant : .instant
        self.offersVivant = offersVivant
        self.chip = chip
        instantTabs = StickerInstantTabs.offered(ComposerStickerShelf.instantOffers(for: chip, in: items))
        instantTab = StickerInstantTabs.resolved(chosen, among: instantTabs)
        self.onVivant = onVivant
        self.onTab = onTab
        self.onMore = onMore
    }

    /// **Vivant est une BASCULE sur les onglets**, pas un onglet de plus : allumée, la vue montre les mêmes Instants
    /// EN DIRECT ; éteinte, ils reviennent figés. Elle ouvre la rangée, où on la voit sans faire défiler les onglets.
    var filters: MeeshyAddPanelFilters {
        MeeshyAddPanelFilters(chips: chips, selection: selection, label: StickerInstantTab.rowLabel,
                              mode: .multiple) { [onVivant, onTab, onMore, chip] _, tapped in
            guard tapped != Self.moreID else { onMore?(); return }
            guard tapped != StickerFlatChip.vivant.rawValue else { return onVivant(chip != .vivant) }
            StickerInstantTab(rawValue: tapped).map(onTab)
        }
    }

    /// Ce que la vue à plat reçoit : sa puce, l'onglet que la feuille montre (la vue ne dessine alors pas sa rangée)
    /// et le message de la zone de saisie, que le champ Message des Instants suit (#23188).
    func host(draft: String, accent: Color) -> StickerFlatHost {
        StickerFlatHost(chip: chip, draft: draft, instantTab: instantTab, accent: accent)
    }

    private var chips: [MeeshyChip<String>] {
        let vivant = MeeshyChip(id: StickerFlatChip.vivant.rawValue, title: StickerFlatChip.vivant.title,
                                systemImage: StickerFlatChip.vivant.symbolName,
                                accessibilityIdentifier: "sticker.instants.vivant")
        let more = MeeshyChip(id: Self.moreID,
                              title: String(localized: "composer.liveStickers.more", defaultValue: "Plus", bundle: .main),
                              systemImage: "square.grid.2x2", accessibilityIdentifier: "sticker.instants.more")
        return (onMore == nil ? [] : [more]) + (offersVivant ? [vivant] : []) + instantTabs.map(\.chip)
    }

    private var selection: Set<String> {
        Set([instantTab?.rawValue, chip == .vivant ? StickerFlatChip.vivant.rawValue : nil].compactMap { $0 })
    }
}
