import SwiftUI
import AVFoundation
import MeeshySDK
import MeeshyUI

/// **« Ce qui part » quand une autre app remet des fichiers** (V1, V9).
///
/// L'aperçu de chaque pièce dans l'ordre d'envoi, numérotée ; la croix retire,
/// « Avancer » et « Reculer » réordonnent sans glisser (actions d'accessibilité).
/// Ce qui dépasse les plafonds communs (D10) est marqué : le bouton Envoyer dit
/// quoi faire, et « Retirer les N derniers » le fait d'un geste.
///
/// Une pièce qui se copie a déjà sa tuile, son aperçu dès que l'app hôte en
/// donne un, et l'anneau de ce qui est fait (#26812).
///
/// Les vignettes sont décodées RÉDUITES (ImageIO, 160 px) depuis le fichier
/// copié : l'extension de partage vit sous un plafond mémoire, et une photo de
/// 48 Mpx décodée entière le crèverait à elle seule.
struct ShareIncomingStrip: View {
    let media: [ShareIncomingMedia]
    let loads: ShareIncomingLoads
    /// Les pièces au-delà de ce rang dépassent les plafonds.
    let fittingCount: Int
    let accentColor: String
    let isDark: Bool
    let onRemove: (String) -> Void
    let onMove: (String, Int) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            // Paresseuse : un partage porte jusqu'à 100 pièces (#12974), et
            // seules les vignettes visibles se décodent dans la mémoire bornée
            // de l'extension.
            LazyHStack(spacing: MeeshySpacing.sm) {
                ForEach(Array(media.enumerated()), id: \.element.id) { index, piece in
                    ShareIncomingTile(
                        piece: piece, rank: index + 1, isOver: index >= fittingCount,
                        isRemovable: media.count > 1, loads: loads, accentColor: accentColor,
                        onRemove: { onRemove(piece.id) }, onMove: { onMove(piece.id, $0) }
                    )
                }
            }
            .padding(.vertical, MeeshySpacing.xs)
        }
    }

    static func kindLabel(_ kind: AttachmentKind) -> String {
        switch kind {
        case .image: return String(localized: "forward.preview.image", defaultValue: "Photo", bundle: .meeshyShare)
        case .video: return String(localized: "forward.preview.video", defaultValue: "Vidéo", bundle: .meeshyShare)
        case .audio: return String(localized: "forward.preview.audio", defaultValue: "Audio", bundle: .meeshyShare)
        default: return String(localized: "forward.preview.file", defaultValue: "Fichier", bundle: .meeshyShare)
        }
    }
}

/// Une pièce : sa vignette, son rang, sa croix, et l'anneau tant qu'elle se copie.
/// Elle seule suit l'avancée des copies : la feuille ne se redessine pas à chaque
/// pour cent.
private struct ShareIncomingTile: View {
    let piece: ShareIncomingMedia
    let rank: Int
    let isOver: Bool
    let isRemovable: Bool
    @ObservedObject var loads: ShareIncomingLoads
    let accentColor: String
    let onRemove: () -> Void
    let onMove: (Int) -> Void

    var body: some View {
        ZStack(alignment: .topTrailing) {
            ShareIncomingThumbnail(piece: piece, preview: loads.previews[piece.id], accentColor: accentColor)
                .overlay { loadingRing }
                .frame(width: 72, height: 72)
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
                .overlay(
                    RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                        .stroke(isOver ? MeeshyColors.error : Color.clear, lineWidth: 2)
                )
                .overlay(alignment: .bottomLeading) {
                    Text("\(rank)")
                        .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
                        .foregroundStyle(Color.white)
                        .padding(.horizontal, MeeshySpacing.xs)
                        .background(Capsule().fill(Color.black.opacity(0.55)))
                        .padding(MeeshySpacing.xxs)
                        .accessibilityHidden(true)
                }
                .opacity(isOver ? 0.6 : 1)
            if isRemovable {
                // Disque de verre du kit, posé sur la vignette (ton `.deep`, sur média) ; sa cible s'étend à 44.
                // Masqué à VoiceOver : la tuile porte déjà l'action « Retirer ».
                MeeshyGlassButton(systemImage: "xmark", label: ShareSheetCopy.remove, size: .s32, tone: .deep,
                                  action: onRemove)
                    .offset(x: MeeshySpacing.xs, y: -MeeshySpacing.xs)
                    .accessibilityHidden(true)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spokenLabel)
        .accessibilityValue(piece.isReady ? "" : ShareSheetCopy.copying(loads.fractions[piece.id]))
        .accessibilityAddTraits(piece.isReady ? [] : .updatesFrequently)
        .accessibilityAction(named: Text(ShareSheetCopy.moveForward)) { onMove(-1) }
        .accessibilityAction(named: Text(ShareSheetCopy.moveBackward)) { onMove(1) }
        .accessibilityAction(named: Text(ShareSheetCopy.remove), onRemove)
    }

    /// Même anneau que la pièce jointe d'une conversation (`AttachmentLoadingTile`).
    @ViewBuilder
    private var loadingRing: some View {
        if !piece.isReady {
            MeeshyProgressRing(progress: loads.fractions[piece.id], label: nil,
                               diameter: MeeshyControlSize.tapTarget, scrim: true)
        }
    }

    private var spokenLabel: String {
        var parts = [ShareSheetCopy.pieceNumber(rank), ShareIncomingStrip.kindLabel(piece.kind)]
        if isOver { parts.append(ShareSheetCopy.overLimit) }
        return parts.joined(separator: ", ")
    }
}

/// La vignette d'une pièce : réduite pour une image ou une vidéo, un glyphe sinon.
/// Avant la copie, l'aperçu de l'app hôte tient la place.
struct ShareIncomingThumbnail: View {
    let piece: ShareIncomingMedia
    var preview: UIImage?
    let accentColor: String

    /// Deux décodages à la fois, les tuiles visibles d'abord : cent pièces
    /// prêtes ensemble ne se décodent pas ensemble (#26812).
    private static let decodes = LatestFirstGate(limit: 2)

    @State private var image: UIImage?

    var body: some View {
        ZStack {
            Color(hex: accentColor).opacity(MeeshyOpacity.light)
            if let image = image ?? preview {
                Image(uiImage: image).resizable().aspectRatio(contentMode: .fill)
            } else {
                Image(systemName: Self.symbol(for: piece.kind))
                    .font(.title2)
                    .foregroundStyle(Color(hex: accentColor))
            }
        }
        .task(id: piece.fileURL) { image = await Self.decoded(piece) ?? image }
    }

    private static func decoded(_ piece: ShareIncomingMedia) async -> UIImage? {
        guard let url = piece.fileURL, piece.kind == .image || piece.kind == .video,
              await decodes.enter() else { return nil }
        let image = piece.kind == .image
            ? await downsampled(url, maxPixel: 160)
            : await videoPoster(url, maxPixel: 160)
        await decodes.leave()
        return image
    }

    static func symbol(for kind: AttachmentKind) -> String {
        switch kind {
        case .image: return "photo"
        case .video: return "video.fill"
        case .audio: return "waveform"
        default: return "doc.fill"
        }
    }

    /// ImageIO réduit SANS décoder l'image entière — c'est ce qui tient le
    /// plafond mémoire de l'extension.
    nonisolated static func downsampled(_ url: URL, maxPixel: Int) async -> UIImage? {
        await Task.detached(priority: .userInitiated) {
            ImageDownsampler.thumbnail(fileURL: url, maxPixelSize: CGFloat(maxPixel), decodeImmediately: true)
                .map { UIImage(cgImage: $0) }
        }.value
    }

    /// Le décodeur sort l'image DÉJÀ réduite (`maximumSize`) depuis l'image clé
    /// la plus proche : ni les octets du fichier ni une image pleine résolution
    /// ne passent en mémoire. Un fichier non décodable rend `nil` et la tuile
    /// garde son glyphe.
    nonisolated static func videoPoster(_ url: URL, maxPixel: Int) async -> UIImage? {
        await VideoThumbnailGenerator.shared.image(for: VideoThumbnailRequest(
            url: url, instants: .start(atMost: 0.1), maximumSize: CGSize(width: maxPixel, height: maxPixel)))
    }
}
