import MeeshySDK
import MeeshyUI
import SwiftUI
import UniformTypeIdentifiers

private struct ComposerMeeshyFilterKey: EnvironmentKey {
    static let defaultValue: MeeshySpaceFilter? = nil
}

extension EnvironmentValues {
    /// La puce de l'onglet Meeshy que le panneau a posée ; `nil` hors du panneau (la feuille Sources garde ses segments).
    var composerMeeshyFilter: MeeshySpaceFilter? {
        get { self[ComposerMeeshyFilterKey.self] }
        set { self[ComposerMeeshyFilterKey.self] = newValue }
    }
}

/// **Ce que l'hôte sert de l'onglet Meeshy** (#22448) : les puces servies et celle qu'on a touchée.
struct ComposerMeeshyWiring {
    var filter: MeeshySpaceFilter
    var onFilter: (MeeshySpaceFilter) -> Void
    var available: [MeeshySpaceFilter]

    var shown: MeeshySpaceFilter { MeeshySpaceFilter.shown(chosen: filter, among: available) }

    var filters: MeeshyAddPanelFilters {
        MeeshyAddPanelFilters(
            chips: available.map { MeeshyChip(id: $0.rawValue, title: $0.label) },
            selection: [shown.rawValue],
            label: MeeshySpaceFilter.rowLabel
        ) { _, tapped in
            if let filter = MeeshySpaceFilter(rawValue: tapped) { onFilter(filter) }
        }
    }

    /// **Ce que la barre sert** : les puces seulement quand l'onglet Meeshy est offert, lues de ce que la passerelle sert.
    @MainActor
    static func bar(offer: ComposerAttachmentOffer, selection: Binding<ComposerDrawerSelection>,
                    memory: GatewayCapabilityMemory = .shared) -> ComposerMeeshyWiring? {
        guard offer.sources else { return nil }
        return ComposerMeeshyWiring(
            filter: selection.wrappedValue.meeshyFilter,
            onFilter: { selection.wrappedValue.meeshyFilter = $0 },
            available: MeeshySpaceFilter.available(mediaLibrary: memory.verdict(.mediaLibrary),
                                                   kernelShown: KernelEntryAvailability.isAvailable(memory: memory)))
    }
}

/// **P4 — mes scènes, par sections** : une scène par en-tête (« Story · 2 déc. »), ses médias en rangée.
/// Toucher un média le télécharge et le remet à la zone ; la page reste.
struct MeeshySpaceScenesView: View {
    let kinds: [KernelService.SceneKind]
    let onPick: ([URL]) -> Void
    let exits: SourcesExits
    @State private var phase: SourcesPhase<KernelService.SceneMedia> = .initial
    @State private var join: SourcesJoin = .idle

    var body: some View {
        Group {
            switch SourcesBlockPlan.resolve(phase: phase) {
            case .skeleton:
                SourcesSkeletonGrid()
            case .block(let block):
                SourcesStateBlock(block: block,
                                  emptyTitle: String(localized: "sources.scenes.empty", defaultValue: "Aucun média dans tes Scènes"),
                                  exits: exits, retry: { Task { await load() } })
                    .frame(maxHeight: .infinity)
            case .content:
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: MeeshySpacing.md) {
                        ForEach(MeeshySpaceSections.group(phase.items)) { section in
                            sectionView(section)
                        }
                    }
                    .padding(.horizontal, MeeshySpacing.md)
                    .padding(.vertical, MeeshySpacing.sm)
                }
            }
        }
        .task(id: kinds) {
            phase = .initial
            await load()
        }
    }

    private func sectionView(_ section: MeeshySpaceSection) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            Text(section.title)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.secondary)
                .accessibilityAddTraits(.isHeader)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(spacing: MeeshySpacing.xs) {
                    ForEach(section.items) { media in
                        Button { Task { await pick(media) } } label: {
                            MeeshySpaceTile(media: media, kind: section.kind, title: section.title)
                                .overlay { if join.isDownloading(media.id) { SourcesJoinProgress(fraction: join.fraction) } }
                        }
                        .buttonStyle(.plain)
                        .disabled(join.isBusy)
                    }
                }
            }
        }
    }

    /// La réponse ne s'écrit que pour les genres qui l'ont demandée : une puce voisine ne peint pas celle-ci.
    private func load() async {
        let requested = kinds
        if case .failed = phase { phase = .initial }
        guard let next = await SourcesFetch.outcome(previous: phase, keepsServed: true, {
            try await MeeshySpaceScenes.load(kinds: requested) { kind in
                try await KernelService.shared.sceneMedia(kind: kind, cursor: nil).items
            }
        }), requested == kinds else { return }
        phase = next
    }

    private func pick(_ media: KernelService.SceneMedia) async {
        let ext = UTType(mimeType: media.mimeType)?.preferredFilenameExtension ?? "bin"
        let name = media.originalName ?? "\(media.origin.type.lowercased())-\(media.id).\(ext)"
        await SourcesJoining.join(media.id, address: media.fileUrl, name: name, state: $join, onPick: onPick)
    }
}

/// Un média d'une scène : 9:16 pour une story ou un réel, 4:5 pour une publication.
private struct MeeshySpaceTile: View {
    let media: KernelService.SceneMedia
    let kind: KernelService.SceneKind
    let title: String

    var body: some View {
        AsyncImage(url: MeeshyConfig.resolveMediaURL(media.thumbnailUrl ?? media.fileUrl)) { image in
            image.resizable().scaledToFill()
        } placeholder: { Color(.secondarySystemBackground) }
            .frame(width: 84, height: kind == .post ? 105 : 130)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.xs, style: .continuous))
            .contentShape(Rectangle())
            .accessibilityLabel(title)
            .accessibilityValue(media.origin.mediaCount > 1
                ? String(localized: "meeshySpace.tile.position", defaultValue: "\(media.origin.mediaIndex + 1) sur \(media.origin.mediaCount)", bundle: .main)
                : "")
            .accessibilityAddTraits(.isButton)
    }
}
