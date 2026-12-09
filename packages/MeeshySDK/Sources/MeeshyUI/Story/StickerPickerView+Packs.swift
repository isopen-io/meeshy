import SwiftUI
import MeeshySDK

// MARK: - Un onglet par pack installé, et la Boutique (#9190)

extension StickerPickerView {

    /// Les pages servies — la règle pure, alimentée par ce que l'hôte injecte.
    var offeredPages: [StickerSheetPage] {
        StickerSheetPage.offered(hasMee: meeStickerPick != nil,
                                 installed: packShelf?.installed,
                                 hasPackPick: packShelf != nil,
                                 hasShop: packShelf?.shop != nil,
                                 hasCatalogue: catalogueShelf != nil)
    }

    /// La page RENDUE : la choisie si elle est encore servie, sinon la première
    /// — un pack retiré depuis la Boutique ne laisse pas un onglet fantôme.
    var displayedPage: StickerSheetPage {
        StickerSheetPage.resolved(selectedPage ?? .opening(catalogueFirst: catalogueShelf?.opensFirst == true,
                                                           completingPack: packShelf?.completing?.slug),
                                  among: offeredPages)
    }

    var displayedPageBinding: Binding<StickerSheetPage> {
        Binding(get: { displayedPage }, set: { selectedPage = $0 })
    }

    var tabEntries: [StickerSheetTabBar.Entry] {
        offeredPages.map { page in
            StickerSheetTabBar.Entry(page: page, title: page.title(packs: packShelf?.installed),
                                     symbolName: page.symbolName)
        }
    }

    // MARK: - Le contenu d'un pack

    @ViewBuilder
    func packContent(slug: String) -> some View {
        if let cast = MeeStickerCatalog.cast(forPackSlug: slug) {
            meeSections(cast: cast)
        } else if let shelf = packShelf, let pack = shelf.installed?.first(where: { $0.slug == slug }) {
            thirdPartyPackSection(pack, pick: shelf.onPick)
        }
    }

    /// **Un pack de tiers** : son auteur, puis ses stickers fixes et
    /// cinématiques. Un tap les remet à l'hôte, qui les envoie ou les pose avec
    /// leur image de repli et le descripteur `pack.<slug>.<clé>` du web.
    @ViewBuilder
    private func thirdPartyPackSection(_ pack: StickerPack,
                                       pick: @escaping (StickerPack, StickerPackItem) -> Void) -> some View {
        Section {
            LazyVGrid(columns: grid.items, alignment: .leading, spacing: 0) {
                ForEach(packShelf?.offered(of: pack) ?? pack.sendableItems) { item in
                    Button {
                        HapticFeedback.medium()
                        pick(pack, item)
                    } label: {
                        StickerPackCellArtwork(item: item, side: grid.cellSide)
                            .frame(width: grid.cellSide, height: grid.cellSide)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(item.title)
                    .accessibilityIdentifier(StickerAccessibilityID.pack(pack.slug, item: item.id))
                }
            }
        } header: {
            sectionHeader(symbole: StickerSheetPage.pack(pack.slug).symbolName, titre: pack.name) {
                Text(String(format: String(localized: "sticker.sheet.pack.by", defaultValue: "par %@",
                                           bundle: .module), pack.author))
                    .font(MeeshyFont.relative(12, design: .rounded))
                    .foregroundStyle(.secondary)
            }
        }
    }

    // MARK: - La Boutique

    @ViewBuilder
    var shopContent: some View {
        if let shop = packShelf?.shop {
            shop()
        }
    }

    /// Le catalogue défile dans la pile de l'hôte ; toute autre page, dans celle de la feuille.
    @ViewBuilder
    var pageContent: some View {
        if displayedPage == .catalogue, let shelf = catalogueShelf { shelf.page() } else { tabbedContent }
    }
}
