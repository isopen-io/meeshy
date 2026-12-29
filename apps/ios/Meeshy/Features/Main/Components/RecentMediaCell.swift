import SwiftUI
import Photos
import AVFoundation
import UIKit
import MeeshySDK
import MeeshyUI

// ============================================================================
// MARK: - RecentMediaBadge
// ============================================================================

/// **Le cercle d'une tuile de la grille** (vue cible `Tiroir.png`) : toujours
/// là. Vide, il invite à choisir ; plein, il porte le rang de la pièce DANS LA
/// ZONE — une sélection en cours se numérote après les pièces déjà jointes,
/// là où « Ajouter » la posera. Le numéro est celui du panneau d'ajout (K56,
/// `MeeshyAddPanelSelection`) : une loi pour tout onglet qui choisit.
nonisolated enum RecentMediaBadge: Equatable {
    case open
    case numbered(Int)

    static func of(_ assetId: String, attached: [String], selection: [String]) -> RecentMediaBadge {
        let number = MeeshyAddPanelSelection(committed: attached, picked: selection).number(of: assetId)
        return number.map(RecentMediaBadge.numbered) ?? .open
    }

    var number: Int? {
        if case .numbered(let number) = self { number } else { nil }
    }
}

// ============================================================================
// MARK: - RecentMediaCell
// ============================================================================

struct RecentMediaCell: View {
    let asset: PHAsset
    /// Son rang dans la pellicule et la densité de la grille : la fenêtre de vignettes préparées se lit en rangs (#25155).
    let rank: Int
    let columns: Int
    let model: RecentMediaStripModel
    let cell: CGFloat
    let accentColor: String
    let isResolving: Bool
    let isAttached: Bool
    let badge: RecentMediaBadge
    let canEdit: Bool
    let onTap: () -> Void
    let onAdd: () -> Void
    let onToggleSelect: () -> Void
    let onEditTap: () -> Void
    /// G5 (#22800) : « Ajouter au Kernel » sous la rangée compacte ; `nil` ⇒ absent.
    var onKeepInKernel: (() -> Void)? = nil
    /// G5 (#22961) : la photothèque s'écrit ; sinon ni « Favori » ni « Supprimer de Photos ».
    var editsLibrary = false
    var onDeleteFromPhotos: () -> Void = {}
    /// Le cercle (o) SÉLECTIONNE sans joindre (#25154) ; `nil`, il n'est qu'un repère.
    var onCircle: (() -> Void)? = nil
    /// À une image par rangée, la vidéo se joue dans sa tuile (#25156) ; `nil`, pas de contrôles.
    var inline: RecentMediaInlinePlayer? = nil

    @State private var thumbnail: UIImage?
    @State private var favorite = RecentMediaFavorite()
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        CardBounceButton(action: onTap) {
            ZStack {
                if let thumbnail {
                    Image(uiImage: thumbnail)
                        .resizable()
                        .scaledToFill()
                        .frame(width: cell, height: cell)
                        .clipped()
                } else {
                    RoundedRectangle(cornerRadius: MeeshyRadius.smPlus)
                        .fill(Color.gray.opacity(0.18))
                        .frame(width: cell, height: cell)
                        .overlay(ProgressView().scaleEffect(0.7))
                }

                if asset.mediaType == .video {
                    VStack {
                        Spacer()
                        HStack {
                            Image(systemName: "video.fill")
                                .font(.caption2)
                            Text(MediaFormat.duration(asset.duration))
                                .font(.caption2.weight(.semibold))
                                .lineLimit(1)
                                .minimumScaleFactor(0.6)
                            Spacer()
                        }
                        .modifier(DiscGlyphScale())
                        .foregroundStyle(Color.white)
                        .padding(.horizontal, MeeshySpacing.xs)
                        .padding(.vertical, MeeshySpacing.xxs)
                        .background(LinearGradient(colors: [.black.opacity(0.5), .clear], startPoint: .bottom, endPoint: .top))
                    }
                }

                selectionBadge

                if isResolving {
                    RoundedRectangle(cornerRadius: MeeshyRadius.smPlus)
                        .fill(Color.black.opacity(0.35))
                    MeeshyProgressRing(progress: nil, label: nil,
                                       diameter: min(cell * 0.6, MeeshyControlSize.tapTarget), tone: .deep)
                }
            }
            .frame(width: cell, height: cell)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
            .overlay(
                RoundedRectangle(cornerRadius: MeeshyRadius.smPlus)
                    .stroke(Color(hex: accentColor), lineWidth: badge.number != nil ? 2 : 0)
            )
        }
        .buttonStyle(.plain)
        .accessibilityLabel(asset.mediaType == .video
            ? String(localized: "composer.a11y.recentVideo", defaultValue: "Vidéo récente", bundle: .main)
            : String(localized: "composer.a11y.recentPhoto", defaultValue: "Photo récente", bundle: .main))
        .accessibilityValue(accessibilityState)
        .contextMenu { contextMenuItems } preview: {
            RecentMediaPreview(asset: asset, model: model)
        }
        // La tâche est annulée quand la cellule quitte l'écran : le flux se
        // termine et annule sa requête PhotoKit (#9683).
        .task(id: asset.localIdentifier) {
            let px = cell * displayScale
            for await box in model.thumbnails(for: asset, size: CGSize(width: px, height: px)) {
                thumbnail = box.image
            }
        }
        .overlay {
            if let inline {
                RecentMediaInlineVideo(asset: asset, model: model, player: inline)
                    .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
            }
        }
        .overlay(alignment: .topTrailing) { circleButton }
        .adaptiveOnChange(of: asset.isFavorite) { _, _ in favorite.forget() }
        .modifier(ElasticPress())
        .onAppear { model.cacheThumbnails(aroundRank: rank, columns: columns, pixelSide: cell * displayScale) }
    }

    /// La cible du cercle : 44 pt dès que la tuile le permet, posée sur le cercle dessiné.
    @ViewBuilder private var circleButton: some View {
        if let onCircle, !isAttached {
            let side = RecentMediaDensity.circleTarget(cell: cell)
            CardBounceButton(action: onCircle) {
                Color.clear
                    .frame(width: side, height: side)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(badge.number != nil
                ? String(localized: "composer.gallery.deselect", defaultValue: "Désélectionner", bundle: .main)
                : String(localized: "composer.recent.select", defaultValue: "Sélectionner", bundle: .main))
            .accessibilityIdentifier("composer.gallery.circle")
        }
    }

    private var accessibilityState: String {
        if isResolving { return AttachmentPreparationStage.loading.spokenLabel }
        if isAttached {
            return String(localized: "composer.recent.alreadyAttached", defaultValue: "Déjà dans les pièces jointes", bundle: .main)
        }
        return badge.number != nil
            ? String(localized: "composer.a11y.selectedState", defaultValue: "Sélectionné", bundle: .main)
            : ""
    }

    /// `.compactMenu` (iOS 16.4+) renders the three actions as the system
    /// horizontal medium-size row (the Messages/Photos pattern); 16.0–16.3
    /// falls back to a plain ControlGroup (stacked items). « Ajouter au Kernel »
    /// se range dessous (G5).
    @ViewBuilder private var contextMenuItems: some View {
        if #available(iOS 16.4, *) {
            ControlGroup { contextActionButtons }
                .controlGroupStyle(.compactMenu)
        } else {
            ControlGroup { contextActionButtons }
        }
        if let onKeepInKernel {
            Button(action: onKeepInKernel) {
                Label(MessageActionVerb.keepInKernel.label, systemImage: MessageActionVerb.keepInKernel.symbol)
            }
        }
        if editsLibrary { libraryActions }
    }

    /// Le favori de la photothèque, puis la suppression, que le système fait confirmer.
    @ViewBuilder private var libraryActions: some View {
        Toggle(isOn: Binding(get: { favorite.shown(asset.isFavorite) }, set: { toggleFavorite($0) })) {
            Label(RecentMediaLibraryCopy.favorite, systemImage: "heart")
        }
        Button(role: .destructive, action: onDeleteFromPhotos) {
            Label(RecentMediaLibraryCopy.delete, systemImage: "trash")
        }
    }

    private func toggleFavorite(_ isFavorite: Bool) {
        favorite.choose(isFavorite)
        let assetId = asset.localIdentifier
        Task {
            do { try await RecentMediaLibrary.setFavorite(isFavorite, assetId: assetId) } catch { favorite.forget() }
        }
    }

    /// The three context-menu actions: Ajouter / Sélectionner / Éditer.
    /// Éditer only appears when the host wired an editor flow.
    @ViewBuilder private var contextActionButtons: some View {
        Button(action: onAdd) {
            Label(
                String(localized: "composer.recent.add", defaultValue: "Ajouter", bundle: .main),
                systemImage: "plus.circle"
            )
        }
        .disabled(isAttached)
        Button(action: onToggleSelect) {
            Label(
                String(localized: "composer.recent.select", defaultValue: "Sélectionner", bundle: .main),
                systemImage: badge.number != nil ? "checkmark.circle.fill" : "checkmark.circle"
            )
        }
        .disabled(isAttached)
        if canEdit {
            Button(action: onEditTap) {
                Label(
                    String(localized: "composer.recent.edit", defaultValue: "Éditer", bundle: .main),
                    systemImage: "pencil"
                )
            }
        }
    }

    /// Le cercle, en haut à droite : vide, ou plein à l'accent avec son rang.
    private var selectionBadge: some View {
        ComposerSelectionCircle(number: badge.number, tint: Color(hex: accentColor))
    }
}

/// **Le cercle de sélection d'une tuile du panneau d'ajout**, en haut à droite :
/// vide, il invite à choisir ; plein, il porte le rang de la pièce dans la zone.
/// Récents et l'onglet Meeshy le partagent (#22448).
struct ComposerSelectionCircle: View {
    let number: Int?
    let tint: Color

    var body: some View {
        VStack {
            HStack {
                Spacer()
                ComposerSelectionBadge(number: number, tint: tint)
                    .padding(MeeshySpacing.xs)
            }
            Spacer()
        }
        .accessibilityHidden(true)
    }
}

/// Le cercle seul, pour une ligne de liste.
struct ComposerSelectionBadge: View {
    let number: Int?
    let tint: Color

    var body: some View {
        ZStack {
            Circle()
                .fill(number != nil ? tint : Color.black.opacity(0.25))
                .overlay(Circle().stroke(Color.white, lineWidth: MeeshyBorder.emphasis))
                .frame(width: 22, height: 22)
            if let number {
                Text("\(number)")
                    .font(.caption2.weight(.bold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .foregroundStyle(Color.white)
                    .frame(maxWidth: 18)
                    .modifier(DiscGlyphScale())
            }
        }
        .accessibilityHidden(true)
    }
}

/// Le strip, et la feuille du Kernel qu'il monte, sont-ils encore là quand la
/// résolution d'« Ajouter au Kernel » aboutit ? Un type valeur en `@State` :
/// rien ne s'alloue au rendu, aucun corps ne le lit (la tâche le relit, la
/// feuille l'écrit par sa liaison), donc il ne réévalue aucune vue.
nonisolated struct RecentMediaKernelKeepPresence: Equatable {
    var isShown = false
    var portIsShown = false
}

/// Des médias résolus, et le compte qui les a choisis.
nonisolated struct RecentMediaKernelPick {
    let owner: String?
    let assets: [RecentMediaAsset]
}

/// **La feuille « Ajouter au Kernel » de la Galerie** (G5, #22800) : le
/// coordinateur vit ici, jamais dans le strip, qui ne tient aucun objet observé.
/// Le strip ne la monte que si le Kernel est offert ; refermée avant d'avoir
/// pris des médias résolus, elle efface leurs copies vidéo.
struct RecentMediaKernelKeepPort: View {
    @Binding var pending: RecentMediaKernelPick?
    @Binding var presence: RecentMediaKernelKeepPresence
    @StateObject private var coordinator = MediaSaveCoordinator(exitGate: .open)

    var body: some View {
        Color.clear
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .mediaSaveFlow(coordinator)
            .adaptiveOnChange(of: pending?.assets.map(\.assetId)) { _, ids in
                guard ids != nil, let pick = pending else { return }
                pending = nil
                Task { await coordinator.keepInKernel(galleryAssets: pick.assets, for: pick.owner) }
            }
            .onAppear { presence.portIsShown = true }
            .onDisappear {
                presence.portIsShown = false
                guard let assets = pending?.assets else { return }
                pending = nil
                RecentMediaAsset.discardTemporaryCopies(assets)
            }
    }
}
