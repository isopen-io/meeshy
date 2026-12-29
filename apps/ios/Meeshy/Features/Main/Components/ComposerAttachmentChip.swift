import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Une pièce dans la bande de la barre de composition
//
// Extraite de `UniversalComposerBar` (#21921) : la puce ne sait pas d'où vient la pièce. La barre lui dit quoi faire
// au retrait — ses propres pièces se retirent chez elle, celles d'un hôte (`externalAttachments`) se rendent à l'hôte.

struct ComposerAttachmentChip: View {
    let attachment: ComposerAttachment
    let isDarkStyle: Bool
    let onRemove: () -> Void

    @State private var preview: UIImage?

    static let previewSide: CGFloat = 28

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            picture
                .overlay { preparationRing }
                .accessibilityHidden(true)

            Text(attachment.name)
                .font(.caption.weight(.medium))
                .lineLimit(1)
                .frame(maxWidth: 120)
                .accessibilityValue(attachment.preparation?.stage.spokenLabel ?? "")
                .modifier(KernelPieceKeepVoice(file: attachment.kernelFile))

            if let size = attachment.size {
                Text(MediaFormat.bytes(Int64(size)))
                    .font(.caption2)
                    .opacity(0.6)
            }

            removeButton
        }
        .padding(.horizontal, MeeshySpacing.smPlus)
        .padding(.vertical, MeeshySpacing.xsPlus)
        .background(
            Capsule()
                .fill(isDarkStyle ? Color.white.opacity(0.12) : theme.inputBackground)
                .overlay(
                    Capsule()
                        .stroke(isDarkStyle ? Color.white.opacity(0.15) : theme.textMuted.opacity(0.2), lineWidth: 0.5)
                )
        )
        .foregroundColor(isDarkStyle ? .white : theme.textPrimary)
        .modifier(KernelPieceKeepMenu(file: attachment.kernelFile))
        .task(id: attachment.url) {
            guard attachment.type == .image || attachment.type == .video, let url = attachment.url, url.isFileURL else { return }
            preview = await ComposerSceneIntakePreview.thumbnail(at: url, maxPixel: Self.previewSide * 3)
        }
    }

    private var pieceTint: Color { Color(hex: attachment.thumbnailColor) }

    /// La vignette d'une photo ou d'une vidéo, celle de la source tant que le fichier n'est pas là ; le glyphe de sa
    /// nature sinon.
    @ViewBuilder
    private var picture: some View {
        if let preview = preview ?? attachment.preview {
            Image(uiImage: preview)
                .resizable()
                .scaledToFill()
                .frame(width: Self.previewSide, height: Self.previewSide)
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.xs, style: .continuous))
        } else if attachment.preparation != nil {
            RoundedRectangle(cornerRadius: MeeshyRadius.xs, style: .continuous)
                .fill(pieceTint.opacity(MeeshyOpacity.medium))
                .frame(width: Self.previewSide, height: Self.previewSide)
        } else {
            Image(systemName: attachment.type.glyph)
                .font(.caption)
                .foregroundStyle(pieceTint)
        }
    }

    @ViewBuilder
    private var preparationRing: some View {
        if let preparation = attachment.preparation {
            MeeshyProgressRing(progress: preparation.fraction, label: nil, diameter: MeeshyIconSize.xl, scrim: true)
        }
    }

    private var removeButton: some View {
        Button {
            onRemove()
        } label: {
            Image(systemName: "xmark")
                .font(.caption2.weight(.bold))
                .foregroundColor(isDarkStyle ? .white.opacity(0.5) : theme.textMuted)
                .frame(width: 18, height: 18)
                .background(Circle().fill(isDarkStyle ? Color.white.opacity(0.15) : theme.textMuted.opacity(0.15)))
                .contentShape(Rectangle().inset(by: -13))
        }
        .accessibilityLabel(String(localized: "composer.a11y.removeAttachment", defaultValue: "Retirer la pièce jointe",
                                   bundle: .main))
    }
}
