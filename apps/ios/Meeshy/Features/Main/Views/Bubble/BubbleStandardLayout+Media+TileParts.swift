import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

// MARK: - BubbleSoloImageFrame — la case d'une image seule suit son ratio (#18678)

/// **Une image seule s'affiche entière, à ses proportions** (retour porteur,
/// #18678) : portrait, paysage ou carré, bornée en largeur (`maxWidth`) et en
/// hauteur (`maxHeightRatio` × largeur, le plafond de la vidéo seule), jamais
/// recadrée. Un ratio extrême garde un plancher `minSide` sur l'autre côté ;
/// l'image y est posée en `.fit`. Sans dimensions connues, la case historique.
/// La grille à 2, 3 et 4+ pièces reste en remplissage : seule l'image seule
/// change. Partagée par la bulle et le Fil (`FocalMediaGridLayout`).
nonisolated enum BubbleSoloImageFrame {
    static let maxHeightRatio: CGFloat = 1.6
    static let minSide: CGFloat = 80
    static let fallbackHeight: CGFloat = 240

    static func size(width: Int?, height: Int?, maxWidth: CGFloat,
                     maxHeight: CGFloat? = nil, minSide: CGFloat = minSide) -> CGSize {
        guard let width, let height, width > 0, height > 0 else {
            return CGSize(width: maxWidth, height: fallbackHeight)
        }
        let ratio = CGFloat(width) / CGFloat(height)
        let fitted = min(maxWidth / ratio, maxHeight ?? maxWidth * maxHeightRatio)
        let boxWidth = max(min(maxWidth, fitted * ratio), min(minSide, maxWidth))
        return CGSize(width: boxWidth.rounded(), height: max(fitted, minSide).rounded())
    }
}

// MARK: - BubbleGridImageView (extracted so its `some View` is bounded)

struct BubbleGridImageView: View {
    let attachment: MessageAttachment
    /// Largeur en points de la cellule (décidée par `visualMediaGrid`). Sert à
    /// choisir la variante d'image la plus légère suffisante (bande passante 5.2).
    let cellPointWidth: CGFloat
    /// `.fit` pour l'image seule, dont la case suit déjà son ratio
    /// (`BubbleSoloImageFrame`) : elle n'est jamais coupée (#18678).
    var contentMode: ContentMode = .fill
    /// Le plein format affiché est résident — relayé au badge (#10370).
    var onFullImageLoaded: (@MainActor () -> Void)? = nil

    @Environment(\.displayScale) private var displayScale: CGFloat

    /// 5.2 — l'URL que la case AFFICHE (`BubbleImageSourceLaw`) : une forme
    /// déjà sur l'appareil d'abord, sinon la plus petite variante
    /// `>= largeur d'affichage en px`, ou l'original sans variante (image
    /// chiffrée). Site unique : le badge y lit la MÊME URL que celle que la
    /// case charge (#10370).
    static func displayedURL(for attachment: MessageAttachment, cellPointWidth: CGFloat,
                             displayScale: CGFloat,
                             isOnDevice: (String) -> Bool = BubbleImageSourceLaw.isOnDevice) -> String? {
        BubbleImageSourceLaw.displayedURL(
            variants: attachment.imageVariants ?? [],
            originalURL: attachment.fileUrl,
            originalWidth: attachment.width,
            targetWidthPx: Int((cellPointWidth * displayScale).rounded()),
            isOnDevice: isOnDevice
        )
    }

    /// N6 — sous une variante allégée, le thumbHash couvre déjà le remplissage
    /// instantané : pas de vignette, pour ne pas télécharger vignette ET
    /// variante. Sur l'original, elle ne se demande que s'il est lourd (#26656).
    private func waitingThumbnail(for shown: String?) -> String? {
        guard let shown else { return attachment.thumbnailUrl?.isEmpty == false ? attachment.thumbnailUrl : nil }
        guard shown == attachment.fileUrl else { return nil }
        return FeedImageSource.showing(shown, of: attachment,
                                       targetWidthPx: Int((cellPointWidth * displayScale).rounded())).thumbnailURL
    }

    /// L'original posé sur l'appareil par le bouton de la bulle relit la
    /// source affichée et relance le chargement retenu par la politique.
    var body: some View {
        OriginalLandingReload(fileUrl: attachment.fileUrl) { originalLanded in
            image(originalLanded: originalLanded)
        }
    }

    @ViewBuilder
    private func image(originalLanded: Bool) -> some View {
        let selectedFull = Self.displayedURL(for: attachment, cellPointWidth: cellPointWidth,
                                             displayScale: displayScale)
        let thumbnail = waitingThumbnail(for: selectedFull)

        if selectedFull != nil || thumbnail != nil {
            ProgressiveCachedImage(
                thumbHash: attachment.thumbHash,
                thumbnailUrl: thumbnail,
                fullUrl: selectedFull,
                targetSize: CGSize(width: cellPointWidth, height: cellPointWidth),
                onFullImageLoaded: onFullImageLoaded,
                reloadToken: originalLanded,
                byteSize: attachment.fileSize,
                thumbnailStage: .elected
            ) {
                Color(hex: attachment.thumbnailColor).shimmer()
            }
            .aspectRatio(contentMode: contentMode)
            .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)
            .clipped()
        } else {
            Color(hex: attachment.thumbnailColor)
                .overlay(Image(systemName: "photo").foregroundStyle(Color.white.opacity(MeeshyOpacity.strong)))
        }
    }
}

// MARK: - Attachment Blur Overlay (standalone struct to avoid type-checker ambiguity)

struct AttachmentBlurOverlayView: View {
    let isViewOnce: Bool
    let hint: String?
    let onReveal: () -> Void

    var body: some View {
        ZStack {
            MeeshyColors.mediaScrim
                .background(.ultraThinMaterial)

            VStack(spacing: MeeshySpacing.xs) {
                Image(systemName: "eye.slash.fill")
                    .font(MeeshyFont.relative(MeeshyIconSize.md, weight: .medium))
                    .foregroundStyle(.white)

                Text(isViewOnce ? String(localized: "bubble.media.viewOnce", defaultValue: "Voir une fois", bundle: .main) : String(localized: "bubble.media.masked", defaultValue: "Contenu masqué", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
                    .foregroundStyle(.white)

                Text(String(localized: "bubble.media.tapToView", defaultValue: "Toucher pour voir", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.microSize))
                    .foregroundStyle(MeeshyColors.mediaChromeTertiary)
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel(isViewOnce ? String(localized: "bubble.media.a11y.viewOnce", defaultValue: "Média à voir une fois", bundle: .main) : String(localized: "bubble.media.a11y.masked", defaultValue: "Média masqué", bundle: .main))
        .accessibilityHint(hint ?? "")
        .modifier(CardFrankTap(onOpen: onReveal))
    }
}

/// #12333, #25195 — la tuile visuelle se dit en UN élément : son rang, sa
/// description servie, et le toucher qui l'ouvre. Une pièce encore voilée
/// garde l'élément de son voile, qui porte « révéler ».
struct GridTileSpeech: ViewModifier {
    let label: String
    let speaks: Bool

    @ViewBuilder
    func body(content: Content) -> some View {
        if speaks {
            content
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(label))
                .accessibilityAddTraits([.isImage, .isButton])
        } else {
            content
        }
    }
}
