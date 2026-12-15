import SwiftUI
import MeeshySDK

// MARK: - Les boutiques d'un créateur (#24017)

extension PublisherShopKind {
    var title: String {
        switch self {
        case .stickers: String(localized: "shop.kind.stickers", defaultValue: "Stickers", bundle: .module)
        case .decorations: String(localized: "shop.kind.decorations", defaultValue: "Décorations", bundle: .module)
        case .achievements: String(localized: "shop.kind.achievements", defaultValue: "Achievements", bundle: .module)
        }
    }

    var symbol: String {
        switch self {
        case .stickers: "face.smiling"
        case .decorations: "sparkles.rectangle.stack"
        case .achievements: "trophy"
        }
    }
}

extension PublisherShopSampleGroup {
    var title: String {
        switch self {
        case .stickers: PublisherShopKind.stickers.title
        case .banner: String(localized: "shop.sample.banner", defaultValue: "Bannière", bundle: .module)
        case .avatar: String(localized: "shop.sample.avatar", defaultValue: "Avatar", bundle: .module)
        case .achievement: PublisherShopKind.achievements.title
        }
    }
}

/// **Les boutiques sur la fiche d'un créateur** : un bouton par boutique qu'il remplit — absent,
/// jamais grisé, sinon — et sous chacun un échantillon de ce qu'elle vend.
struct PublisherShopsPanel: View {
    let publisher: PackPublisherRef
    @ObservedObject var model: PackShowcaseModel
    @ObservedObject var store: PackShopStore
    let onRoute: (PackShowcaseRoute) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            Text(String(localized: "shop.creator.shops", defaultValue: "Ses boutiques", bundle: .module))
                .font(MeeshyFont.relative(17, weight: .semibold))
                .accessibilityAddTraits(.isHeader)
            content
        }
        .task(id: publisher.slug) { await store.load() }
    }

    @ViewBuilder
    private var content: some View {
        if let kinds = PublisherShopCatalog.kinds(in: store.state) {
            if kinds.isEmpty {
                Text(String(localized: "shop.empty", defaultValue: "Rien à découvrir ici pour l’instant.", bundle: .module))
                    .font(MeeshyFont.relative(13))
                    .foregroundStyle(.secondary)
            }
            ForEach(kinds) { kind in
                shopCard(kind)
            }
        } else if store.loadFailed {
            PublisherShopRetry { Task { await store.load() } }
        } else {
            ForEach(0..<3, id: \.self) { _ in
                RoundedRectangle(cornerRadius: MeeshyRadius.md)
                    .fill(Color.primary.opacity(0.05))
                    .frame(height: 120)
            }
            .accessibilityHidden(true)
        }
    }

    private func shopCard(_ kind: PublisherShopKind) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Button {
                HapticFeedback.light()
                onRoute(.publisherShop(publisher, kind))
            } label: {
                HStack(spacing: MeeshySpacing.sm) {
                    Image(systemName: kind.symbol)
                        .font(MeeshyFont.relative(17, weight: .semibold))
                        .foregroundStyle(MeeshyColors.indigo500)
                        .frame(width: 28)
                        .accessibilityHidden(true)
                    Text(kind.title)
                        .font(MeeshyFont.relative(16, weight: .semibold, design: .rounded))
                        .foregroundStyle(.primary)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.forward")
                        .foregroundStyle(.tertiary)
                        .accessibilityHidden(true)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(String(localized: "shop.kind.open.hint", defaultValue: "Ouvre la boutique", bundle: .module))
            .accessibilityIdentifier("shop.creator.kind.\(kind.rawValue)")
            ForEach(PublisherShopSampleGroup.groups(of: kind)) { group in
                sampleStrip(group, multiple: kind == .decorations)
            }
        }
        .padding(MeeshySpacing.md)
        .background(RoundedRectangle(cornerRadius: MeeshyRadius.md).fill(Color.primary.opacity(0.05)))
    }

    @ViewBuilder
    private func sampleStrip(_ group: PublisherShopSampleGroup, multiple: Bool) -> some View {
        let samples = PublisherShopCatalog.samples(of: group, in: store.state)
        if !samples.isEmpty {
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                if multiple {
                    Text(group.title)
                        .font(MeeshyFont.relative(12, weight: .semibold))
                        .foregroundStyle(.secondary)
                }
                PackExampleStrip(samples: samples, model: model) { sample in
                    onRoute(.pack(PackDetailTarget(domain: sample.domain, slug: sample.pack.slug)))
                }
            }
            .accessibilityIdentifier("shop.creator.sample.\(group.rawValue)")
        }
    }
}

/// **Une boutique d'un créateur** : ses packs, chacun avec de trois à sept exemples puis
/// Télécharger, ou Supprimer s'il est déjà téléchargé. Le geste est optimiste et revient en
/// arrière en le disant ; la boutique s'ouvre sur ce qu'elle a déjà lu.
struct PublisherShopPage: View {
    let publisher: PackPublisherRef
    let kind: PublisherShopKind
    @ObservedObject var model: PackShowcaseModel
    @ObservedObject var store: PackShopStore
    var language: String = "fr"
    let onRoute: (PackShowcaseRoute) -> Void

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: MeeshySpacing.md) {
                if store.state.failure != nil {
                    Text(String(localized: "sticker.shop.failed", defaultValue: "Le pack n’a pas pu changer d’état. Réessaie.",
                                bundle: .module))
                        .font(MeeshyFont.relative(13, weight: .medium))
                        .foregroundStyle(MeeshyColors.error)
                }
                content
            }
            .padding(MeeshySpacing.lg)
        }
        .navigationTitle(kind.title)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: publisher.slug) { if store.state.sections == nil { await store.load() } }
        .onDisappear { store.dismissFailure() }
    }

    @ViewBuilder
    private var content: some View {
        let items = PublisherShopCatalog.items(of: kind, in: store.state)
        if store.state.sections == nil, store.loadFailed {
            PublisherShopRetry { Task { await store.load() } }
        } else if store.state.sections == nil {
            ForEach(0..<3, id: \.self) { _ in
                RoundedRectangle(cornerRadius: MeeshyRadius.md)
                    .fill(Color.primary.opacity(0.05))
                    .frame(height: 140)
            }
            .accessibilityHidden(true)
        } else if items.isEmpty {
            Text(String(localized: "shop.empty", defaultValue: "Rien à découvrir ici pour l’instant.", bundle: .module))
                .font(MeeshyFont.relative(13))
                .foregroundStyle(.secondary)
        } else {
            ForEach(items) { item in
                PublisherShopPackCard(item: item, row: UnifiedShopView.row(item.pack, language: language,
                                                                           balance: store.state.balance),
                                      busy: store.state.pending.contains(PackShopState.key(item.domain, item.pack.slug)),
                                      model: model,
                                      onOpen: { onRoute(.pack(PackDetailTarget(domain: item.domain, slug: item.pack.slug))) },
                                      onToggle: { Task { await store.tap(domain: item.domain, slug: item.pack.slug) } })
            }
        }
    }
}

/// Un pack d'une boutique de créateur : son nom, ses exemples, son bouton.
struct PublisherShopPackCard: View {
    let item: PublisherShopItem
    let row: PackRow
    let busy: Bool
    @ObservedObject var model: PackShowcaseModel
    let onOpen: () -> Void
    let onToggle: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            HStack(alignment: .center, spacing: MeeshySpacing.sm) {
                Button {
                    HapticFeedback.light()
                    onOpen()
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(row.name)
                            .font(MeeshyFont.relative(15, weight: .semibold, design: .rounded))
                            .foregroundStyle(.primary)
                        if !row.description.isEmpty {
                            Text(row.description)
                                .font(MeeshyFont.relative(12))
                                .foregroundStyle(.secondary)
                                .lineLimit(2)
                        }
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint(String(localized: "shop.row.open.hint", defaultValue: "Ouvre la fiche du pack", bundle: .module))
                .accessibilityIdentifier("shop.creator.pack.\(item.pack.slug)")
                action
            }
            PackExampleStrip(samples: Self.samples(of: item), model: model) { _ in onOpen() }
            if let unlock = row.unlockText {
                Label(unlock, systemImage: row.locked ? "lock.fill" : "clock")
                    .font(MeeshyFont.relative(12, weight: .semibold))
                    .foregroundStyle(.secondary)
            }
        }
        .padding(MeeshySpacing.md)
        .background(RoundedRectangle(cornerRadius: MeeshyRadius.md).fill(Color.primary.opacity(0.05)))
        .accessibilityElement(children: .contain)
    }

    /// Le geste du pack : Télécharger, Supprimer, Acheter — ou rien qu'un mot quand il n'y en a pas
    /// (un pack inclus ne se supprime pas, un pack à débloquer ne se télécharge pas encore).
    @ViewBuilder
    private var action: some View {
        if PackShopView.showsLocked(row) {
            Text(PackUnlockCopy.lockedTitle)
                .font(MeeshyFont.relative(13, weight: .semibold, design: .rounded))
                .foregroundStyle(.secondary)
                .frame(minHeight: 44)
        } else if row.installed && !row.removable {
            Text(String(localized: "shop.pack.included", defaultValue: "Inclus", bundle: .module))
                .font(MeeshyFont.relative(13, weight: .semibold, design: .rounded))
                .foregroundStyle(.secondary)
                .frame(minHeight: 44)
                .accessibilityIdentifier("shop.pack.included.\(row.slug)")
        } else {
            PackInstallButton(row: row, busy: busy, wording: .download) { _ in onToggle() }
        }
    }

    static func samples(of item: PublisherShopItem) -> [PublisherShopSample] {
        let examples = item.pack.shownExamples
        guard !examples.isEmpty else { return [PublisherShopSample(domain: item.domain, pack: item.pack, example: nil)] }
        return examples.map { PublisherShopSample(domain: item.domain, pack: item.pack, example: $0) }
    }
}

/// Une rangée d'exemples, défilable : chacun tient dans SA case — rien n'en dépasse, pas même un
/// film de Mee qui lève les bras.
struct PackExampleStrip: View {
    let samples: [PublisherShopSample]
    @ObservedObject var model: PackShowcaseModel
    let onOpen: (PublisherShopSample) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: MeeshySpacing.sm) {
                ForEach(samples) { sample in
                    Button {
                        HapticFeedback.light()
                        onOpen(sample)
                    } label: {
                        PackExampleView(sample: sample, model: model)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(sample.pack.name)
                    .accessibilityHint(String(localized: "shop.row.open.hint", defaultValue: "Ouvre la fiche du pack", bundle: .module))
                }
            }
        }
    }
}

/// **Un exemple, dessiné** : l'image fixe servie, le film d'un Mee (figé — une rangée de sept films
/// qui jouent ensemble coûterait des images), ou l'item dessiné par sa clé depuis le contrat du pack.
struct PackExampleView: View {
    let sample: PublisherShopSample
    @ObservedObject var model: PackShowcaseModel

    static let height: CGFloat = 64

    static func size(of domain: PackDomain) -> CGSize {
        let aspect = PackDetailView.tileAspect(domain)
        return CGSize(width: (height * aspect).rounded(), height: height)
    }

    var body: some View {
        let size = Self.size(of: sample.domain)
        art(size)
            .frame(width: size.width, height: size.height)
            .background(RoundedRectangle(cornerRadius: MeeshyRadius.sm).fill(Color.primary.opacity(0.04)))
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
            .frame(minHeight: 44)
            .contentShape(Rectangle())
    }

    @ViewBuilder
    private func art(_ size: CGSize) -> some View {
        let side = min(size.width, size.height)
        if let example = sample.example {
            if let image = example.image {
                served(image, key: example.key, side: side)
            } else {
                drawn(key: example.key)
                    .task(id: sample.id) { await model.prepare(domain: sample.domain, pack: sample.pack.slug) }
            }
        } else {
            PackCoverView(cover: UnifiedShopView.row(sample.pack).cover, side: side)
                .frame(width: side, height: side)
        }
    }

    @ViewBuilder
    private func served(_ image: String, key: String, side: CGFloat) -> some View {
        if let mee = PublisherShopCatalog.meeSticker(packSlug: sample.pack.slug, key: key) {
            MeeStickerFilmView(sticker: mee, side: side * 0.9, animates: false, pixelCap: MeeStickerFilmView.gridPixelCap)
        } else if let file = PackAssetFile(servedPath: image), PublisherShopCatalog.isFilm(file) {
            PackExampleFilm(file: file)
                .frame(width: side * 0.9, height: side * 0.9)
        } else if let file = PackAssetFile(servedPath: image) {
            StoredPackImage(file: file, maxPixelSize: Int(side * 3))
        } else {
            CachedAsyncImage(url: image, targetSize: CGSize(width: side, height: side), showsStatusOverlays: false, autoLoad: true) {
                placeholder
            }
            .scaledToFit()
        }
    }

    @ViewBuilder
    private func drawn(key: String) -> some View {
        if case .ready(let elements) = model.elements(domain: sample.domain, pack: sample.pack.slug),
           let element = elements.first(where: { $0.item == key }) {
            PackElementStage(element: element, wearer: .current, animates: false, compact: true)
        } else {
            placeholder
        }
    }

    private var placeholder: some View {
        RoundedRectangle(cornerRadius: MeeshyRadius.sm).fill(Color.primary.opacity(0.06))
    }
}

/// Le film d'un sticker de pack, tenu à son image de repos — et coupé à sa case par le lecteur.
/// Il vient du magasin adressé par contenu (le disque d'abord, le réseau une fois, vérifié).
struct PackExampleFilm: View {
    let file: PackAssetFile
    var store: ContentAddressedStore = .shared

    @State private var source: LottieFilmSource?

    var body: some View {
        ZStack {
            if let source {
                StickerFilmPlayer(film: source, isPlaying: false)
            } else {
                RoundedRectangle(cornerRadius: MeeshyRadius.sm).fill(Color.primary.opacity(0.06))
            }
        }
        .task(id: file) {
            guard let url = try? await store.fileURL(for: file),
                  let loaded = await LottieFilm.load(url: url), !Task.isCancelled else { return }
            source = loaded
        }
    }
}

/// La boutique n'a pas pu se lire et n'a rien en cache : le dire, et offrir de réessayer.
struct PublisherShopRetry: View {
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(String(localized: "shop.error.load", defaultValue: "La boutique n’a pas pu se charger.", bundle: .module))
                .font(MeeshyFont.relative(13, weight: .medium))
                .foregroundStyle(MeeshyColors.error)
            Button {
                HapticFeedback.light()
                retry()
            } label: {
                Text(String(localized: "common.retry", defaultValue: "Réessayer", bundle: .module))
                    .font(MeeshyFont.relative(13, weight: .semibold, design: .rounded))
                    .padding(.horizontal, 14)
                    .frame(minHeight: 44)
                    .contentShape(Capsule())
            }
            .buttonStyle(.bordered)
            .accessibilityIdentifier("shop.retry")
        }
    }
}
