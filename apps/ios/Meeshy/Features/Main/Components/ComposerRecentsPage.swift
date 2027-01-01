import SwiftUI
import Photos
import Contacts
import MeeshySDK
import MeeshyUI

/// Ce que la page des récents remet à l'hôte, par section : chaque champ
/// `nil` retire sa section (loi 3).
struct ComposerRecentsSources {
    /// La tête NON filtrée de la photothèque, à Récents seul
    /// (`RecentMediaStripModelHolder.head`) : la puce de la Galerie n'y touche pas.
    var media: RecentMediaStripModel?
    var attachedAssetIds: [String] = []
    /// Les deux remises de la grille (`RecentMediaStripModel.deliver`).
    var linked: ((RecentMediaAsset) -> Void)?
    var plain: ((RecentMediaPick) -> Void)?
    var stickers: StickerSheetDestination?
    var onContact: ((CNContact) -> Void)?
    /// Les contacts partagés, lus à l'ouverture du panneau (`ComposerRecentsSnapshot`).
    var contactIds: [String] = []
    /// Le relais commun aux autres onglets : un même ajout a le même effet de
    /// bord, qu'il parte de Récents, de Stickers ou d'une porte.
    var onStickerPicked: () -> Void = {}
    var onInteraction: () -> Void = {}
    /// Où se dit qu'un média touché est en route vers la zone : l'envoi l'attend.
    var joining: RecentMediaGridSession?
}

extension ComposerRecentsWiring {
    /// **Ce que la barre sert de Récents** (#22446) : des sections chez l'hôte
    /// qui sert ses pages en ligne (conversation, commentaires, réponse à une story), une par type qu'il sait
    /// ajouter, rangées par l'usage LU À L'OUVERTURE (`ComposerDrawerSelection.recents`) ; ailleurs,
    /// Récents reste la grille. Sans accès au carnet, pas de section Contacts.
    static func bar(pages: ComposerDrawerInlinePages?, offer: ComposerAttachmentOffer,
                    selection: Binding<ComposerDrawerSelection>, sources: ComposerRecentsSources) -> ComposerRecentsWiring? {
        guard let pages else { return nil }
        let snapshot = selection.wrappedValue.recents
        var sources = sources
        sources.onContact = offer.contact && snapshot.contactsGranted ? pages.onContact : nil
        sources.contactIds = snapshot.contactIds
        return served(offer: offer, selection: selection, sources: sources)
    }

    /// **Ce que la feuille d'une scène sert de Récents** (écran C1, #22454) :
    /// les mêmes sections que la barre, sans le carnet (la scène ne pose pas
    /// de contact) ; la Galerie porte alors la grille et ses albums.
    static func sheet(offer: ComposerAttachmentOffer, selection: Binding<ComposerDrawerSelection>,
                      sources: ComposerRecentsSources) -> ComposerRecentsWiring? {
        var sources = sources
        sources.onContact = nil
        sources.contactIds = []
        return served(offer: offer, selection: selection, sources: sources)
    }

    private static func served(offer: ComposerAttachmentOffer, selection: Binding<ComposerDrawerSelection>,
                               sources: ComposerRecentsSources) -> ComposerRecentsWiring? {
        let focus = selection.recentsSector
        let served: [ComposerRecentsSector: Bool] = [.images: sources.media != nil && sources.plain != nil,
                                                     .contacts: sources.onContact != nil,
                                                     .stickers: offer.sticker && sources.stickers != nil]
        let sectors = ComposerRecentsSector.allCases.filter { served[$0] == true }
        guard !sectors.isEmpty else { return nil }
        return ComposerRecentsWiring(sectors: ComposerRecentsSector.ordered(sectors, usage: selection.wrappedValue.recents.usage),
                                     focus: focus.wrappedValue, onFocus: { focus.wrappedValue = $0 }, sources: sources)
    }
}

extension ComposerRecentsUsage {
    /// Les récents du compte connecté ; `nil` sans compte (invité) : rien ne s'écrit.
    @MainActor static var current: ComposerRecentsUsage? {
        AuthManager.shared.currentUser.map { ComposerRecentsUsage(owner: $0.id) }
    }
}

extension ComposerRecentsSnapshot {
    /// Lu UNE fois, quand le panneau s'ouvre.
    @MainActor static func opening() -> ComposerRecentsSnapshot {
        let access = ComposerContactsAccess(status: CNContactStore.authorizationStatus(for: .contacts))
        return ComposerRecentsSnapshot(reading: .current, contactsGranted: access == .granted,
                                       emojis: RecentEmojiStore.load())
    }
}

/// Une carte de contact partagée depuis Récents : la fiche relue du carnet,
/// remise à l'hôte, puis gardée en tête des contacts récents. Une fiche que
/// le carnet ne connaît plus quitte les récents.
enum ComposerRecentContact {
    enum Outcome: Equatable { case joined, gone }

    @MainActor
    static func join(_ row: ComposerContactRow, with join: (CNContact) -> Void,
                     usage: ComposerRecentsUsage? = .current,
                     card: (String) async -> CNContact? = { await ComposerContactRows.card(id: $0) }) async -> Outcome {
        guard let contact = await card(row.id) else {
            usage?.forget(contactIds: [row.id])
            return .gone
        }
        join(contact)
        usage?.record(contactId: row.id)
        return .joined
    }
}

/// **Récents** (écran P1 de `panneau-d-ajout-vue-finale.md`, #22446) : ce qui
/// se partage, une section par type, rangées selon l'usage lu à l'ouverture.
/// Chaque section s'ouvre sur la tuile « Tout », qui mène à l'onglet du type
/// entier ; la puce d'un secteur n'en montre qu'un, en grille. Tout est lu
/// d'un cache local (photothèque, bibliothèque de stickers, carnet) : jamais
/// de squelette ni d'attente.
struct ComposerRecentsPage: View {
    let sectors: [ComposerRecentsSector]
    let focus: ComposerRecentsSector?
    let sources: ComposerRecentsSources
    let tint: Color
    let onOpenType: (ComposerRecentsSector) -> Void

    @State private var stickers: [StoryStickerLibraryItem] = []
    @State private var contacts: [ComposerContactRow] = []
    @State private var busy: Set<String> = []
    /// La tuile suit la taille du texte : « Toutes » ne se tronque pas.
    @ScaledMetric(relativeTo: .body) private var tile: CGFloat = 52

    static let rowCount = 8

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
        // Le modèle de la tête n'observe la photothèque que tant que Récents est à l'écran.
        .onDisappear { sources.media?.suspend() }
        .task(id: sources.contactIds) { await resolveContacts() }
    }

    private var shown: [ComposerRecentsSector] {
        focus.map { [$0] } ?? sectors
    }

    /// Les noms relus du carnet ; une fiche disparue quitte les récents.
    private func resolveContacts() async {
        guard sources.onContact != nil, !sources.contactIds.isEmpty,
              let found = await ComposerContactRows.rows(ids: sources.contactIds) else { return }
        ComposerRecentsUsage.current?.forget(contactIds: Set(sources.contactIds).subtracting(found.map(\.id)))
        contacts = found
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
                    MeeshyAvatar(name: row.name, context: .custom(tile), accentColor: DynamicColorGenerator.colorForName(row.name), avatarURL: nil)
                        .opacity(busy.contains(row.id) ? 0.5 : 1)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(row.name)
                .accessibilityHint(String(localized: "composer.panel.attachHint", defaultValue: "Le joint au message", bundle: .main))
            }
        }
    }

    private func capped<T>(_ items: [T], _ limit: Int?) -> [T] {
        limit.map { Array(items.prefix($0)) } ?? items
    }

    /// « Tout » : la première tuile de chaque section, vers l'onglet du type entier.
    private func allTile(_ sector: ComposerRecentsSector) -> some View {
        Button {
            onOpenType(sector)
        } label: {
            Text(sector.allLabel)
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .bold))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .padding(.horizontal, MeeshySpacing.xxs)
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
        guard let media = sources.media, let plain = sources.plain else { return }
        guard !sources.attachedAssetIds.contains(asset.localIdentifier) else { return }
        let linked = sources.linked
        let joining = sources.joining
        run(asset.localIdentifier) {
            joining?.joiningIds.insert(asset.localIdentifier)
            defer { joining?.joiningIds.remove(asset.localIdentifier) }
            guard await media.deliver(asset, linked: linked, plain: plain) else {
                return FeedbackToastManager.shared.showNotice(String(localized: "recentMedia.resolveFailed",
                    defaultValue: "Ce média n'a pas pu être préparé — passez par la photothèque complète", bundle: .main))
            }
            ComposerRecentsUsage.current?.record(.images)
        }
    }

    private func pick(_ item: StoryStickerLibraryItem) {
        guard let stickers = sources.stickers else { return }
        stickers.onChoice(.library(item))
        sources.onStickerPicked()
        ComposerRecentsUsage.current?.record(.stickers)
    }

    private func pick(_ row: ComposerContactRow) {
        guard let onContact = sources.onContact else { return }
        run(row.id) {
            guard await ComposerRecentContact.join(row, with: onContact) == .gone else { return }
            contacts.removeAll { $0.id == row.id }
            FeedbackToastManager.shared.showNotice(String(localized: "composer.recents.contactGone",
                defaultValue: "Ce contact n’est plus dans votre carnet", bundle: .main))
        }
    }

    /// Un double toucher ne joint pas deux fois la même pièce ; une pièce lente à venir n'arrête pas les autres.
    private func run(_ id: String, _ work: @escaping () async -> Void) {
        guard busy.insert(id).inserted else { return }
        sources.onInteraction()
        Task {
            await work()
            busy.remove(id)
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
    let busy: Set<String>
    let onTap: (PHAsset) -> Void

    var body: some View {
        ForEach(Array(model.assets.prefix(limit ?? RecentMediaStrip.headSampleCount)), id: \.localIdentifier) { asset in
            ComposerRecentAssetTile(asset: asset, model: model, side: side, tint: tint,
                                    rank: attached.firstIndex(of: asset.localIdentifier).map { $0 + 1 },
                                    isBusy: busy.contains(asset.localIdentifier)) { onTap(asset) }
        }
    }
}

/// Une vignette de la photothèque dans une section de Récents.
private struct ComposerRecentAssetTile: View {
    let asset: PHAsset
    let model: RecentMediaStripModel
    let side: CGFloat
    let tint: Color
    /// Son rang dans la zone d'attachement (pastille numérotée de la planche) ; `nil`, pas jointe.
    let rank: Int?
    let isBusy: Bool
    let onTap: () -> Void

    @State private var thumbnail: UIImage?
    @Environment(\.displayScale) private var displayScale

    private var spokenState: String {
        if isBusy { return AttachmentPreparationStage.loading.spokenLabel }
        return rank == nil ? ""
            : String(localized: "composer.recent.alreadyAttached", defaultValue: "Déjà dans les pièces jointes", bundle: .main)
    }

    var body: some View {
        CardBounceButton(action: onTap) {
            ZStack {
                Color.secondary.opacity(0.18)
                if let thumbnail {
                    Image(uiImage: thumbnail).resizable().scaledToFill()
                }
            }
            .frame(width: side, height: side)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous))
            .overlay(alignment: .topTrailing) {
                if let rank {
                    Text("\(rank)")
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(minWidth: 20, minHeight: 20)
                        .background(tint, in: Circle())
                        .overlay(Circle().stroke(.white, lineWidth: 2))
                        .padding(MeeshySpacing.xxs)
                }
            }
            .overlay {
                if isBusy { MeeshyProgressRing(progress: nil, label: nil, diameter: MeeshyIconSize.xxxl, scrim: true, tone: .deep) }
            }
        }
        .buttonStyle(.plain)
        .modifier(ElasticPress())
        .accessibilityLabel(asset.mediaType == .video
            ? String(localized: "composer.a11y.recentVideo", defaultValue: "Vidéo récente", bundle: .main)
            : String(localized: "composer.a11y.recentPhoto", defaultValue: "Photo récente", bundle: .main))
        .accessibilityValue(spokenState)
        .task(id: asset.localIdentifier) {
            let px = side * displayScale
            for await box in model.thumbnails(for: asset, size: CGSize(width: px, height: px)) {
                thumbnail = box.image
            }
        }
    }
}
