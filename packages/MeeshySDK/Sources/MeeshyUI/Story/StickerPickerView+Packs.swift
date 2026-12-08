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
        StickerSheetPage.resolved(selectedPage ?? .opening(catalogueFirst: catalogueShelf?.opensFirst == true),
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
                ForEach(pack.sendableItems) { item in
                    Button {
                        HapticFeedback.medium()
                        pick(pack, item)
                    } label: {
                        packCellArtwork(item)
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

    /// **La vignette d'un sticker de pack — ANIMÉE s'il est cinématique**
    /// (#9210). Le film passe par `AnimatedCachedImage`, décodé hors du fil
    /// principal et borné à la case ; la première image reste son repli, donc
    /// la case n'est jamais vide le temps du décodage. L'état décodé vit dans
    /// la case : il part avec elle au défilement et à la fermeture de la feuille.
    @ViewBuilder
    private func packCellArtwork(_ item: StickerPackItem) -> some View {
        if item.isAnimated {
            AnimatedCachedImage(urlString: MeeshyConfig.resolveMediaURL(item.fileUrl)?.absoluteString ?? item.fileUrl,
                                pointSize: grid.cellSide) {
                packCellStill(item)
            }
        } else {
            packCellStill(item)
        }
    }

    private func packCellStill(_ item: StickerPackItem) -> some View {
        CachedAsyncImage(url: item.fileUrl,
                         targetSize: CGSize(width: grid.cellSide, height: grid.cellSide),
                         showsStatusOverlays: false,
                         autoLoad: true) {
            Text(item.emoji).font(.system(size: 40))
        }
        .scaledToFit()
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
