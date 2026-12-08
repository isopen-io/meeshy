import SwiftUI
import Photos
import Contacts
import MeeshySDK
import MeeshyUI

/// Ce que la page des récents remet à l'hôte, par section : chaque champ
/// `nil` retire sa section (loi 3).
struct ComposerRecentsSources {
    var media: RecentMediaStripModel?
    var attachedAssetIds: [String] = []
    /// Les deux remises de la grille (`RecentMediaStripModel.deliver`).
    var linked: ((RecentMediaAsset) -> Void)?
    var plain: ((RecentMediaPick) -> Void)?
    var stickers: StickerSheetDestination?
    var onContact: ((CNContact) -> Void)?
}

extension ComposerRecentsWiring {
    /// **Ce que la barre sert de Récents** (#22446) : des sections chez l'hôte
    /// qui sert ses pages en ligne (la conversation), une par type qu'il sait
    /// ajouter, rangées par l'usage ; ailleurs, Récents reste la grille.
    static func bar(pages: ComposerDrawerInlinePages?, offer: ComposerAttachmentOffer,
                    focus: Binding<ComposerRecentsSector?>, sources: ComposerRecentsSources) -> ComposerRecentsWiring? {
        guard let pages else { return nil }
        var sources = sources
        sources.onContact = offer.contact ? pages.onContact : nil
        let served: [ComposerRecentsSector: Bool] = [.images: sources.media != nil && sources.plain != nil,
                                                     .contacts: sources.onContact != nil,
                                                     .stickers: offer.sticker && sources.stickers != nil]
        let sectors = ComposerRecentsSector.allCases.filter { served[$0] == true }
        guard !sectors.isEmpty else { return nil }
        return ComposerRecentsWiring(sectors: ComposerRecentsSector.ordered(sectors, usage: ComposerRecentsUsage().counts),
                                     focus: focus.wrappedValue, onFocus: { focus.wrappedValue = $0 }, sources: sources)
    }
}

/// Une carte de contact partagée depuis Récents : la fiche relue du carnet,
/// remise à l'hôte, puis gardée en tête des contacts récents.
enum ComposerRecentContact {
    @MainActor
    static func join(_ row: ComposerContactRow, with join: (CNContact) -> Void) async -> Bool {
        guard let contact = await ComposerContactRows.card(id: row.id) else { return false }
        join(contact)
        ComposerRecentsUsage().record(contact: row)
        return true
    }
}

/// **Récents** (écran P1 de `panneau-d-ajout-vue-finale.md`, #22446) : ce qui
/// se partage, une section par type, rangées selon l'usage. Chaque section
/// s'ouvre sur la tuile « Tout », qui mène à l'onglet du type entier ; la puce
/// d'un secteur n'en montre qu'un, en grille. Tout est lu d'un cache local
/// (photothèque déjà lue, bibliothèque de stickers, contacts partagés) :
/// jamais de squelette ni d'attente.
struct ComposerRecentsPage: View {
    let sectors: [ComposerRecentsSector]
    let focus: ComposerRecentsSector?
    let sources: ComposerRecentsSources
    let tint: Color
    let onOpenType: (ComposerRecentsSector) -> Void

    @State private var stickers: [StoryStickerLibraryItem] = []
    @State private var contacts: [ComposerContactRow] = ComposerRecentsUsage().contacts
    @State private var busy: String?

    static let rowCount = 8
    private let tile: CGFloat = 56

    var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            LazyVStack(alignment: .leading, spacing: MeeshySpacing.lg) {
                ForEach(shown, id: \.self) { sector in
                    section(sector)
                }
            }
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.smPlus)
        }
        .task {
            sources.media?.load(filter: .all)
            if sources.stickers != nil { stickers = await StickerLibraryPaste.recents() }
        }
        .onAppear { contacts = ComposerRecentsUsage().contacts }
    }

    private var shown: [ComposerRecentsSector] {
        focus.map { [$0] } ?? sectors
    }

    private func section(_ sector: ComposerRecentsSector) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            Text(sector.label)
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .foregroundStyle(.secondary)
                .accessibilityAddTraits(.isHeader)
            if focus == nil {
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(spacing: MeeshySpacing.sm) { tiles(sector, limit: Self.rowCount) }
                }
            } else {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: tile), spacing: MeeshySpacing.sm)],
                          alignment: .leading, spacing: MeeshySpacing.sm) { tiles(sector, limit: nil) }
            }
        }
    }

    @ViewBuilder
    private func tiles(_ sector: ComposerRecentsSector, limit: Int?) -> some View {
        allTile(sector)
        switch sector {
        case .images:
            if let media = sources.media {
                ComposerRecentAssetTiles(model: media, limit: limit, side: tile, tint: tint,
                                         attached: sources.attachedAssetIds, busy: busy) { pick($0) }
            }
        case .stickers:
            ForEach(capped(stickers, limit)) { item in
                Button { pick(item) } label: {
                    Image(uiImage: item.thumbnail).resizable().scaledToFit().frame(width: tile, height: tile)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(String(localized: "composer.recents.a11y.sticker", defaultValue: "Sticker récent", bundle: .main))
            }
        case .contacts:
            ForEach(capped(contacts, limit)) { row in
                Button { pick(row) } label: {
                    VStack(spacing: MeeshySpacing.xxs) {
                        MeeshyAvatar(name: row.name, context: .userListItem, accentColor: DynamicColorGenerator.colorForName(row.name))
                        Text(row.name).font(MeeshyFont.relative(MeeshyFont.footnoteSize)).lineLimit(1).frame(width: tile)
                    }
                    .opacity(busy == row.id ? 0.5 : 1)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(row.name)
                .accessibilityHint(String(localized: "composer.contacts.rowHint", defaultValue: "Joint la carte de ce contact", bundle: .main))
            }
        }
    }

    private func capped<T>(_ items: [T], _ limit: Int?) -> [T] {
        limit.map { Array(items.prefix($0)) } ?? items
    }

    /// « Tout » : la première tuile de chaque section, vers l'onglet du type entier.
    private func allTile(_ sector: ComposerRecentsSector) -> some View {
        Button {
            HapticFeedback.light()
            onOpenType(sector)
        } label: {
            Text(sector.allLabel)
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .bold))
                .foregroundStyle(tint)
                .frame(width: tile, height: tile)
                .background(tint.opacity(0.12), in: RoundedRectangle(cornerRadius: MeeshyRadius.smPlus, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus, style: .continuous)
                    .stroke(tint.opacity(0.5), style: StrokeStyle(lineWidth: 1, dash: [4, 3])))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(String(localized: "composer.recents.a11y.all", defaultValue: "Tout voir : \(sector.label)", bundle: .main))
        .accessibilityIdentifier("composer.recents.all.\(sector.rawValue)")
    }

    private func pick(_ asset: PHAsset) {
        guard busy == nil, let media = sources.media, let plain = sources.plain else { return }
        guard !sources.attachedAssetIds.contains(asset.localIdentifier) else { return HapticFeedback.warning() }
        HapticFeedback.light()
        let linked = sources.linked
        run(asset.localIdentifier, sector: .images) { await media.deliver(asset, linked: linked, plain: plain) }
    }

    private func pick(_ item: StoryStickerLibraryItem) {
        guard let stickers = sources.stickers else { return }
        HapticFeedback.light()
        stickers.onChoice(.library(item))
        ComposerRecentsUsage().record(.stickers)
    }

    private func pick(_ row: ComposerContactRow) {
        guard busy == nil, let onContact = sources.onContact else { return }
        HapticFeedback.light()
        run(row.id, sector: nil) { await ComposerRecentContact.join(row, with: onContact) }
    }

    /// Une pièce à la fois : un double toucher ne la joint pas deux fois.
    private func run(_ id: String, sector: ComposerRecentsSector?, _ work: @escaping () async -> Bool) {
        busy = id
        Task {
            let done = await work()
            busy = nil
            if done, let sector { ComposerRecentsUsage().record(sector) }
            if done { contacts = ComposerRecentsUsage().contacts }
        }
    }
}

/// Les vignettes de la photothèque déjà lue : elles suivent le modèle, qui
/// publie sa tête sans que la page entière se redessine.
private struct ComposerRecentAssetTiles: View {
    @ObservedObject var model: RecentMediaStripModel
    let limit: Int?
    let side: CGFloat
    let tint: Color
    let attached: [String]
    let busy: String?
    let onTap: (PHAsset) -> Void

    var body: some View {
        ForEach(limit.map { Array(model.assets.prefix($0)) } ?? model.assets, id: \.localIdentifier) { asset in
            ComposerRecentAssetTile(asset: asset, model: model, side: side, tint: tint,
                                    isAttached: attached.contains(asset.localIdentifier),
                                    isBusy: busy == asset.localIdentifier) { onTap(asset) }
        }
    }
}

/// Une vignette de la photothèque dans une section de Récents.
private struct ComposerRecentAssetTile: View {
    let asset: PHAsset
    let model: RecentMediaStripModel
    let side: CGFloat
    let tint: Color
    let isAttached: Bool
    let isBusy: Bool
    let onTap: () -> Void

    @State private var thumbnail: UIImage?
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        Button(action: onTap) {
            ZStack {
                Color.secondary.opacity(0.18)
                if let thumbnail {
                    Image(uiImage: thumbnail).resizable().scaledToFill()
                }
            }
            .frame(width: side, height: side)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous)
                .stroke(tint, lineWidth: isAttached ? 2 : 0))
            .opacity(isBusy ? 0.5 : 1)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(asset.mediaType == .video
            ? String(localized: "composer.a11y.recentVideo", defaultValue: "Vidéo récente", bundle: .main)
            : String(localized: "composer.a11y.recentPhoto", defaultValue: "Photo récente", bundle: .main))
        .accessibilityValue(isAttached
            ? String(localized: "composer.recent.alreadyAttached", defaultValue: "Déjà dans les pièces jointes", bundle: .main)
            : "")
        .task(id: asset.localIdentifier) {
            let px = side * displayScale
            for await box in model.thumbnails(for: asset, size: CGSize(width: px, height: px)) {
                thumbnail = box.image
            }
        }
    }
}
