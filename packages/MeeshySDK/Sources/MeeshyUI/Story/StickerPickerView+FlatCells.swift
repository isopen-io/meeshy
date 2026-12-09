import SwiftUI
import UIKit
import MeeshySDK

// MARK: - Les cases, les packs, les constructions et la boutique de la vue à plat (#23116)

extension StickerPickerView {

    // MARK: Les rangées

    /// Des rangées de cases qui se touchent (#22882), chacune enfant direct de
    /// la pile paresseuse, d'une hauteur connue : seules celles de l'écran existent.
    func itemRows(_ items: [StickerShelfItem]) -> some View {
        ForEach(StickerFlatListing.rows(items, columns: grid.columns), id: \.first?.id) { row in
            HStack(spacing: 0) {
                ForEach(row) { item in
                    flatCell(item)
                        .frame(width: grid.cellSide, height: grid.cellSide)
                        .overlay { highlight(item) }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .frame(height: grid.cellSide)
        }
    }

    /// Le sticker que la barre a mis en avant porte un liseré de l'accent de l'hôte.
    @ViewBuilder
    private func highlight(_ item: StickerShelfItem) -> some View {
        if item.id == flatHost?.highlighted {
            RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous)
                .strokeBorder(accent, lineWidth: 2)
                .accessibilityHidden(true)
        }
    }

    /// La case d'un élément, avec les gestes de sa source : toucher pour
    /// envoyer ou poser, appui long pour l'épingler.
    @ViewBuilder
    func flatCell(_ item: StickerShelfItem) -> some View {
        switch item {
        case .mee(let sticker):
            meeCell(sticker)
        case .meeInstant(let instant):
            if let meeInstantPick {
                instantCell(instant, typed: meeInstantTypedSlots, pick: meeInstantPick)
            }
        case .catalogue(let entry):
            catalogueShelf?.cell(entry, grid.cellSide)
        case .pack(let slug, let packItem):
            if let shelf = packShelf, let pack = shelf.installed?.first(where: { $0.slug == slug }) {
                StickerPackCell(pack: pack, item: packItem, side: grid.cellSide,
                                completes: shelf.completes(packItem, of: pack)) { shelf.onPick(pack, packItem) }
            }
        case .library(let libraryItem):
            Button {
                usage.noteUse(.library(libraryItem))
                onLibraryStickerSelected(libraryItem)
                HapticFeedback.medium()
            } label: {
                LibraryStickerThumbnail(item: libraryItem)
            }
            .buttonStyle(.plain)
            .stickerFavoriteMenu(.library(libraryItem), usage: usage)
            .accessibilityLabel(String(localized: "story.sticker.library.a11y",
                                       defaultValue: "Autocollant de votre bibliothèque", bundle: .module))
        }
    }

    // MARK: Les packs de tiers

    /// Un pack de tiers garde son nom et son auteur en intertitre.
    @ViewBuilder
    var packSections: some View {
        ForEach(thirdPartyPacks, id: \.slug) { pack in
            sectionHeader(symbole: "square.stack.3d.up.fill", titre: pack.name) {
                Text(String(format: String(localized: "sticker.sheet.pack.by", defaultValue: "par %@",
                                           bundle: .module), pack.author))
                    .font(MeeshyFont.relative(12, design: .rounded))
                    .foregroundStyle(.secondary)
            }
            .padding(.top, MeeshySpacing.lg)
            itemRows((packShelf?.offered(of: pack) ?? pack.sendableItems).map { StickerShelfItem.pack(slug: pack.slug, item: $0) })
        }
    }

    // MARK: Les constructions

    /// Mes stickers, les décorations et les familles vivantes, une section
    /// chacune, sous la puce qui les porte.
    @ViewBuilder
    func familySections(_ familles: [StickerPaletteTab]) -> some View {
        ForEach(familles) { onglet in
            Group {
                if onglet == .place {
                    sectionHeader(symbole: onglet.symbolName, titre: StickerPickerView.tabTitle(onglet)) { placeChips }
                } else {
                    sectionHeader(symbole: onglet.symbolName, titre: StickerPickerView.tabTitle(onglet))
                }
            }
            .padding(.top, MeeshySpacing.xl)
            stickerSectionContent(onglet)
        }
    }

    // MARK: Les champs des Instants

    /// Ce que l'appareil sait remplir.
    var instantDevice: StickerInstantValues {
        let device = StickerInstantPrefill.values(at: openedAt, calendar: .current, locale: .current,
                                                  battery: batteryLevel, device: UIDevice.current.model,
                                                  place: currentPlace?.name)
        let clock = StickerSlotFiller.timeSlots(at: openedAt)[StickerSlotFiller.timeSlot]
        return clock.map { device.setting(.heure, to: $0) } ?? device
    }

    /// Ce que l'auteur a tapé, tel quel ; le message est celui de la famille Texte.
    var instantTyped: StickerInstantValues {
        typedInstant.setting(.texte, to: typedStickerText)
    }

    /// Ce que l'appareil sait, sous ce que l'auteur a saisi.
    var instantValues: StickerInstantValues {
        instantTyped.over(instantDevice)
    }

    /// Ce que les Instants de Mee écrivent, rangé par emplacement.
    var meeInstantTypedSlots: [MeeSlot: String] {
        instantValues.meeSlots
    }

    var instantFieldsBand: some View {
        StickerInstantFieldsBand(typed: instantTyped, device: instantDevice, accent: accent) { datum, value in
            if datum == .texte {
                typedStickerText = value
            } else {
                typedInstant = typedInstant.setting(datum, to: value)
            }
        }
        .padding(.bottom, MeeshySpacing.md)
    }

    /// Le niveau lu une fois, la surveillance rendue dans l'état où on l'a trouvée.
    static func readBatteryLevel() -> Float {
        let device = UIDevice.current
        let wasMonitoring = device.isBatteryMonitoringEnabled
        device.isBatteryMonitoringEnabled = true
        defer { device.isBatteryMonitoringEnabled = wasMonitoring }
        return device.batteryLevel
    }

    // MARK: La boutique

    /// « Plus de stickers », partout où l'hôte sert la boutique.
    @ViewBuilder
    var shopRow: some View {
        if packShelf?.shop != nil {
            StickerShopRow(accent: accent) { showsShop = true }
                .padding(.top, MeeshySpacing.xl)
        }
    }

    /// La boutique de l'hôte. Sa sortie vers la vitrine ferme aussi la vue
    /// qui l'a ouverte, comme la page Boutique d'avant.
    @ViewBuilder
    var shopSheet: some View {
        if let shop = packShelf?.shop {
            shop()
                .environment(\.meeshySheetClose, {
                    showsShop = false
                    if let hostClose { hostClose() } else { dismiss() }
                })
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
    }
}
