import SwiftUI
import MeeshySDK

/// Nos médias partagés : les filtres du kit (K04) pour chaque type servi, la grille (K49) du type choisi, et les
/// vocaux joués sur le lecteur d'onde (K35) — un seul son à la fois, arrêté en quittant la fiche.
struct ProfileInCommonMedia: View {
    let digest: ProfileInCommonDigest
    let kind: InCommonMediaKind
    let items: [InCommonMedia]
    let tint: Color
    let onSelect: (InCommonMediaKind) -> Void
    let onOpenImage: (String) -> Void
    /// La copie de cette image est-elle déjà sur l'iPhone ? La question de l'app (#25225).
    var isImageOnDevice: @Sendable (String) -> Bool = { _ in false }
    /// La fin de la liste approche : la page suivante du type (#25225).
    var onReachEnd: () -> Void = {}

    /// Le lecteur vit dans une boîte muette : seules les rangées de vocal l'observent, et ses dix rendus par seconde
    /// pendant la lecture ne retouchent plus la grille (#25254).
    @StateObject private var voices = ProfileInCommonVoicePlayer()
    @State private var gridWidth: Double = 0
    @State private var rowHeight: Double = 0
    @State private var plan: [String: ProfileInCommonTilePlan.Tile] = [:]
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            MeeshySectionHeader(title: ProfileInCommonCopy.media, lead: { EmptyView() }, accessory: {
                ProfileInCommonTrailingTotal(text: ProfileInCommonCopy.mediaTotal(digest.mediaTotal))
            })
            .padding(.horizontal, MeeshySpacing.xl)
            MeeshyChipRow(digest.mediaFilters.map { chip(for: $0) }, selection: [kind], label: ProfileInCommonCopy.mediaFilters,
                          surface: .theme, size: .compact, inset: MeeshySpacing.xl,
                          onChange: { _, chosen in onSelect(chosen) })
            content
                .padding(.horizontal, MeeshySpacing.xl)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("profile.inCommon.media")
        .onDisappear { voices.player.stop() }
    }

    @ViewBuilder
    private var content: some View {
        switch kind {
        case .audio:
            boundedList { voice in voiceRow(voice) }
        case .file:
            boundedFiles
        default:
            VStack(spacing: MeeshySpacing.md) {
                boundedGrid
                if let voice = digest.latestVoice {
                    voiceRow(voice)
                }
            }
            .task(id: planKey) { await preparePlan(for: planKey) }
        }
    }

    /// Toute la liste du type : cinq rangées au plus à l'écran, puis elle défile DANS son cadre, et la page suivante
    /// arrive à l'approche de la fin (#25225).
    private func boundedList<Row: View>(@ViewBuilder row: @escaping (InCommonMedia) -> Row) -> some View {
        let indexes = indexById
        return bounded(gap: ProfileInCommonMediaList.gap) {
            LazyVStack(spacing: CGFloat(ProfileInCommonMediaList.gap)) {
                ForEach(items) { media in tracked(media, at: indexes[media.id] ?? 0) { row(media) } }
            }
        }
    }

    /// Les fichiers : UNE carte de groupe et ses filets, comme nos amis (K43) — jamais une carte par fichier.
    private var boundedFiles: some View {
        let indexes = indexById
        return bounded(gap: 0) {
            MeeshyGroupCard {
                MeeshyGroupCardRows(items) { file in tracked(file, at: indexes[file.id] ?? 0) { fileRow(file) } }
            }
        }
    }

    /// La place de chaque média, calculée une fois par rendu : jamais une recherche par rangée (#25254).
    private var indexById: [String: Int] {
        Dictionary(items.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { first, _ in first })
    }

    /// Cinq rangées au plus, puis le cadre défile ; la page suivante se demande à l'approche de la fin.
    private func bounded<Content: View>(gap: Double, @ViewBuilder content: () -> Content) -> some View {
        Group {
            if ProfileInCommonMediaList.scrolls(count: items.count) {
                ScrollView(.vertical) { content() }
                    .frame(height: CGFloat(ProfileInCommonMediaList.frameHeight(count: items.count, rowHeight: rowHeight, gap: gap) ?? 0))
                    .scrollIndicators(.visible)
                    .accessibilityIdentifier("profile.inCommon.media.list")
            } else {
                content()
            }
        }
    }

    private func tracked<Row: View>(_ media: InCommonMedia, at index: Int, @ViewBuilder row: () -> Row) -> some View {
        row()
            .onGeometryChange(for: Double.self) { Double($0.size.height) } action: { height in
                if index == 0 { rowHeight = height }
            }
            .onAppear {
                if ProfileInCommonMediaList.reachesEnd(index: index, count: items.count) { onReachEnd() }
            }
    }

    private func fileRow(_ file: InCommonMedia) -> some View {
        HStack(spacing: MeeshySpacing.md) {
            Image(systemName: ProfileInCommonCopy.filterGlyph(.file))
                .meeshyScaledFont(MeeshyFont.headlineSize, weight: .semibold)
                .foregroundStyle(tint)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(verbatim: file.originalName ?? ProfileInCommonCopy.filter(.file))
                    .meeshyScaledFont(MeeshyFont.bodySize, weight: .semibold)
                    .lineLimit(1)
                    .truncationMode(.middle)
                if let detail = ProfileInCommonCopy.fileDetail(size: file.fileSize) {
                    Text(verbatim: detail)
                        .meeshyScaledFont(MeeshyFont.footnoteSize)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .accessibilityElement(children: .combine)
    }

    /// Quatre lignes au plus à l'écran : au-delà, la grille défile DANS son cadre, et ses tuiles paresseuses ne se
    /// chargent qu'en approchant (#25225).
    private var boundedGrid: some View {
        Group {
            if ProfileInCommonMediaGrid.scrolls(count: items.count) {
                ScrollView(.vertical) { grid }
                    .frame(height: CGFloat(ProfileInCommonMediaGrid.frameHeight(count: items.count, width: gridWidth) ?? 0))
                    .scrollIndicators(.visible)
                    .accessibilityIdentifier("profile.inCommon.media.scroll")
            } else {
                grid
            }
        }
        .frame(maxWidth: .infinity)
        .onGeometryChange(for: Double.self) { Double($0.size.width) } action: { gridWidth = $0 }
    }

    private var grid: some View {
        MeeshyMediaGrid(label: ProfileInCommonCopy.filter(kind), items: items.map { gridItem(for: $0) },
                        layout: .regular, columns: ProfileInCommonMediaGrid.columns, shape: .square, tint: tint,
                        onOpen: { id in open(id) }, onReachEnd: onReachEnd,
                        content: { item, size in thumbnail(of: item, size: size) })
    }

    private func chip(for filter: InCommonMediaKind) -> MeeshyChip<InCommonMediaKind> {
        MeeshyChip(id: filter, title: ProfileInCommonCopy.filterTitle(filter, count: digest.mediaCounts[filter]),
                   systemImage: ProfileInCommonCopy.filterGlyph(filter))
    }

    private func gridItem(for media: InCommonMedia) -> MeeshyMediaGridItem {
        let label = media.originalName ?? ProfileInCommonCopy.filter(kind)
        switch media.mediaKind {
        case .image, .video:
            return MeeshyMediaGridItem(id: media.id, kind: .media, label: label, aspect: media.aspect,
                                       badge: media.mediaKind == .video ? videoBadge(media) : nil)
        default:
            return MeeshyMediaGridItem(id: media.id, kind: .text, label: label,
                                       badge: MeeshyMediaTileBadge(systemImage: ProfileInCommonCopy.filterGlyph(kind)),
                                       text: label)
        }
    }

    private func videoBadge(_ media: InCommonMedia) -> MeeshyMediaTileBadge {
        MeeshyMediaTileBadge(systemImage: "play.fill", value: media.duration.map { Self.clock($0) })
    }

    /// Une tuile ne LIT que le plan : aucune recherche dans la liste, aucune question au disque pendant le rendu.
    private func thumbnail(of item: MeeshyMediaGridItem, size: CGSize) -> some View {
        let tile = plan[item.id]
        return CachedAsyncImage(url: tile?.url, targetSize: size, thumbHash: tile?.thumbHash,
                                autoLoad: tile?.autoLoad ?? false, byteSize: tile?.byteSize) {
            Color.clear
        }
        .accessibilityHidden(true)
    }

    /// La largeur d'une tuile en pixels, d'après la largeur mesurée de la grille ; 0 tant qu'elle est inconnue.
    private var tilePixelWidth: Int {
        guard gridWidth > 0 else { return 0 }
        let gap = MeeshyMediaGridRecipe.spacingValue(.regular, width: gridWidth)
        let side = MeeshyMediaGridPlacement.columnWidth(columns: ProfileInCommonMediaGrid.columns, spacing: gap, width: gridWidth)
        return Int((side * displayScale).rounded(.up))
    }

    private var planKey: ProfileInCommonTilePlan.Key {
        ProfileInCommonTilePlan.Key(ids: items.map(\.id), targetWidthPx: tilePixelWidth)
    }

    /// Le plan se calcule hors du fil principal : les `stat` du disque n'arrêtent plus le défilement (#25254).
    private func preparePlan(for key: ProfileInCommonTilePlan.Key) async {
        guard key.targetWidthPx > 0 else { return }
        let media = items
        let probe = isImageOnDevice
        let made = await Task.detached(priority: .userInitiated) {
            ProfileInCommonTilePlan.make(items: media, targetWidthPx: key.targetWidthPx, isOnDevice: probe)
        }.value
        guard !Task.isCancelled else { return }
        plan = made
    }

    private func open(_ id: String) {
        guard let media = items.first(where: { $0.id == id }), media.mediaKind == .image,
              let url = media.fileUrl, !url.isEmpty else { return }
        onOpenImage(url)
    }

    private func voiceRow(_ voice: InCommonMedia) -> some View {
        ProfileInCommonVoiceRow(voice: voice, tint: tint, player: voices.player)
    }

    /// « 0:38 » depuis une durée en millisecondes.
    nonisolated static func clock(_ milliseconds: Double) -> String {
        MediaFormat.duration(milliseconds / 1000, rounding: .toNearestOrAwayFromZero)
    }
}
