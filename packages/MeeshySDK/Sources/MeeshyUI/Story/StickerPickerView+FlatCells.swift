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
            MeeInstantCell(instant: instant, typed: meeInstantTypedSlots, side: grid.cellSide, pixelCap: grid.stillPixelCap, live: false)
        case .vivant(let vivant):
            StickerVivantCell(vivant: vivant, values: instantValues.filled, side: grid.cellSide, live: false)
        case .live(.meeInstant(let instant)):
            MeeInstantCell(instant: instant, typed: meeInstantTypedSlots, side: grid.cellSide, pixelCap: grid.stillPixelCap, live: true)
        case .live(.vivant(let vivant)):
            StickerVivantCell(vivant: vivant, values: instantValues.filled, side: grid.cellSide, live: true)
        case .catalogue, .catalogueInstant, .live(.catalogueInstant):
            catalogueShelf?.view(of: item, side: grid.cellSide, typed: instantTyped.filled)
        case .live:
            EmptyView()
        case .pack(let slug, let packItem):
            if let shelf = packShelf, let pack = shelf.installed?.first(where: { $0.slug == slug }) {
                StickerPackCell(pack: pack, item: packItem, side: grid.cellSide,
                                completes: shelf.completes(packItem, of: pack)) { shelf.onPick(pack, packItem) }
            }
        case .library(let libraryItem):
            LibraryStickerButton(item: libraryItem, usage: usage, onSelect: onLibraryStickerSelected)
        case .packRef(let shelfItem): if let revisionShelf { StickerPackRefCell(item: shelfItem, shelf: revisionShelf, usage: usage) }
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
    /// chacune, sous la puce qui les porte. Le pack des gabarits installé
    /// remplace les décorations figées (`StickerTemplatesPack`).
    /// - Parameter includesTemplatesPackSection: `false` en recherche, où ses
    ///   items répondent déjà un par un : la section entière n'y est pas ajoutée.
    @ViewBuilder
    func familySections(_ familles: [StickerPaletteTab], includesTemplatesPackSection: Bool = true) -> some View {
        let pack = StickerTemplatesPack.replacing(familles, in: revisionShelf)
        ForEach(StickerTemplatesPack.families(familles, beside: pack)) { onglet in
            Group {
                if onglet == .place {
                    sectionHeader(symbole: onglet.symbolName, titre: StickerPickerView.tabTitle(onglet)) {
                        StickerPlaceChips(places: places, picksExact: storyLocationPicker != nil,
                                          selection: $selectedPlaceIndex) { showsPlacePicker = true }
                    }
                } else {
                    sectionHeader(symbole: onglet.symbolName, titre: StickerPickerView.tabTitle(onglet))
                }
            }
            .padding(.top, MeeshySpacing.xl)
            stickerSectionContent(onglet)
        }
        if includesTemplatesPackSection, let pack {
            templatesPackSection(pack)
        }
    }

    // MARK: Les champs des Instants

    /// Ce que le toucher d'une icône de la bande va chercher (#23188).
    var instantFetcher: StickerInstantFetcher {
        StickerInstantFetcher(band: $instantBand, message: $typedStickerText, showsMap: $showsPlacePicker,
                              place: currentPlace, draft: flatHost?.draft ?? "", map: storyLocationPicker != nil,
                              nearby: nearbyPlaces, weather: stickerWeather, now: clock)
    }

    /// Ce que l'appareil sait remplir à l'ouverture, et le message de la zone de saisie.
    var instantDevice: StickerInstantValues {
        instantFetcher.device(at: openedAt)
    }

    /// Ce que l'auteur a tapé, tel quel ; le message est celui de la famille Texte.
    var instantTyped: StickerInstantValues {
        instantBand.typedValues(message: typedStickerText)
    }

    /// Ce que l'appareil sait, sous ce que l'auteur a saisi.
    var instantValues: StickerInstantValues {
        instantTyped.over(instantDevice)
    }

    /// Ce que les Instants de Mee écrivent, rangé par emplacement.
    var meeInstantTypedSlots: [MeeSlot: String] {
        instantValues.meeSlots
    }

    /// La vue des Instants, ou celle des Instants en direct (#23432), rangée par donnée (#23220) : l'onglet vient de la rangée du panneau, ou de la sienne.
    func instantsPage(_ chip: StickerFlatChip) -> some View {
        let page = StickerInstantsListing(items: StickerShelfItem.shown(by: chip, in: shelfItems), families: StickerFlatChip.families(of: chip, offered: offeredTabs), chosen: flatHost?.instantTab ?? instantTab)
        return StickerInstantsPage(page: page, drawsTabRow: flatHost?.instantTab == nil, onTab: { instantTab = $0 }, band: instantFieldsBand(page.fields)) { itemRows(page.items); familySections(page.families) }
    }

    func instantFieldsBand(_ fields: [StickerInstantData]) -> some View {
        let fetcher = instantFetcher
        return StickerInstantFieldsBand(typed: instantTyped, device: instantDevice, accent: accent, fields: fields,
                                        fetchable: fetcher.fetchable) { datum, value in
            if datum == .texte {
                typedStickerText = value
            } else {
                instantBand.typed = instantBand.typed.setting(datum, to: value)
            }
        } onFetch: { fetcher.fetch($0) }
        .padding(.bottom, MeeshySpacing.md)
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
