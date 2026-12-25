import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - L'aperçu vivant du fond et de l'affichage (#24154)
//
// Épinglé en tête de la feuille de fond : il peint le fond CHOISI avec le voile
// et le flou du curseur PENDANT le glisser (les brouillons, pas la valeur
// enregistrée au lâcher), et deux messages témoins dans le mode d'affichage
// courant — bulles, ou rangées plates de Script et Focal. Rien ne se valide
// pour voir : ce qu'on règle se voit à l'instant.

/// Ce que l'aperçu peint : la résolution du fond, avec le voile et le flou
/// des curseurs à la place des valeurs enregistrées. Pure, testable sans vue.
enum ConversationAppearancePreviewBackground: Equatable {
    case signature
    case design(AppearanceDesign)
    case solid(hex: String)
    case photo(attachmentId: String, veil: Double, blur: Int)

    /// Le fond tel qu'il est enregistré. Une vidéo s'y montre par son image fixe : ni l'aperçu ni une vignette ne
    /// montent de lecteur.
    init(_ resolution: ConversationBackgroundResolution) {
        switch resolution {
        case .signature: self = .signature
        case .design(let design): self = .design(design)
        case .solid(let hex): self = .solid(hex: hex)
        case .photo(let attachmentId, let veil, let blur), .video(let attachmentId, let veil, let blur):
            self = .photo(attachmentId: attachmentId, veil: veil, blur: blur)
        }
    }

    /// Les curseurs règlent MON fichier : le fond de tous garde le voile et le flou qu'il porte (#26356).
    static func resolve(
        _ resolution: ConversationBackgroundResolution,
        mine: ConversationBackground,
        veilDraft: Double,
        blurDraft: Double
    ) -> ConversationAppearancePreviewBackground {
        let saved = ConversationAppearancePreviewBackground(resolution)
        guard case .photo(let attachmentId, _, _) = saved, mine.file?.attachmentId == attachmentId else { return saved }
        return .photo(
            attachmentId: attachmentId,
            veil: min(max(veilDraft, 0), ConversationBackground.photoVeilMax),
            blur: min(max(Int(blurDraft.rounded()), 0), ConversationBackground.photoBlurMax)
        )
    }
}

/// Un fond peint dans le cadre qu'on lui donne : l'aperçu, ou une vignette.
struct ConversationAppearanceBackdrop: View {
    let background: ConversationAppearancePreviewBackground
    /// Le fichier du fond est une vidéo : c'est sa vignette qui se peint.
    let isVideo: Bool
    let signature: ConversationBackgroundConfig
    let accentColor: String
    let isDark: Bool
    /// La taille d'une vignette ; sans elle, l'image se décode pour l'écran, comme celle du fil.
    var size: CGSize?
    let knownAttachment: (String) -> MeeshyMessageAttachment?

    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    var body: some View {
        switch background {
        case .signature:
            ConversationAnimatedBackground(config: signature)
                .equatable()
        case .design(let design):
            AppearanceDesignView(design: design, isDark: isDark, accentHex: accentColor)
                .equatable()
                .overlay {
                    if let lottie = design.lottie {
                        PackLottieLayer(ref: lottie, contentMode: .fill)
                    }
                }
                .clipped()
        case .solid(let hex):
            Color(hex: hex)
        case .photo(let attachmentId, let veil, let blur):
            ConversationBackgroundPieceLayer(
                attachmentId: attachmentId,
                isVideo: isVideo,
                veil: ConversationBackgroundResolution.effectiveVeil(veil, reduceTransparency: reduceTransparency),
                blur: scaledBlur(blur),
                isDark: isDark,
                isStill: true,
                size: size,
                knownAttachment: knownAttachment,
                onUnreadable: {}
            )
            .id(attachmentId)
        }
    }

    /// Le flou suit l'échelle : le rayon du fil effacerait une vignette.
    private func scaledBlur(_ blur: Int) -> Int {
        guard let size else { return blur }
        return Int((CGFloat(blur) * size.width / max(DeviceLayout.windowSize.width, 1)).rounded())
    }
}

struct ConversationAppearancePreview: View {
    let background: ConversationAppearancePreviewBackground
    let isVideo: Bool
    let signature: ConversationBackgroundConfig
    let accentColor: String
    let readingMode: ConversationReadingMode
    let isDark: Bool
    let knownAttachment: (String) -> MeeshyMessageAttachment?

    static let height: CGFloat = 176

    var body: some View {
        ZStack(alignment: .bottom) {
            ConversationAppearanceBackdrop(
                background: background,
                isVideo: isVideo,
                signature: signature,
                accentColor: accentColor,
                isDark: isDark,
                knownAttachment: knownAttachment
            )
            sampleMessages
                .padding(MeeshySpacing.md)
        }
        .frame(maxWidth: .infinity)
        .frame(height: Self.height)
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg))
        .overlay(
            RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                .strokeBorder(Color(hex: accentColor).opacity(0.35), lineWidth: 1)
        )
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(String(localized: "conversation.appearance.preview.a11y", defaultValue: "Aperçu de la conversation", bundle: .main))
    }

    private var sampleMessages: some View {
        VStack(spacing: MeeshySpacing.sm) {
            sample(
                text: String(localized: "conversation.appearance.preview.incoming", defaultValue: "Salut ! Tu as vu le nouveau fond ?", bundle: .main),
                isMe: false
            )
            sample(
                text: String(localized: "conversation.appearance.preview.outgoing", defaultValue: "Oui, il est parfait 😍", bundle: .main),
                isMe: true
            )
        }
    }

    @ViewBuilder
    private func sample(text: String, isMe: Bool) -> some View {
        if readingMode.usesFlatRow {
            HStack(alignment: .top, spacing: MeeshySpacing.sm) {
                Capsule()
                    .fill(isMe ? Color(hex: accentColor) : MeeshyColors.textMuted(isDark: isDark))
                    .frame(width: 3, height: 18)
                Text(text)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                    .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
        } else {
            HStack {
                if isMe { Spacer(minLength: MeeshySpacing.xxl) }
                Text(text)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                    .foregroundStyle(isMe ? Color.white : MeeshyColors.textPrimary(isDark: isDark))
                    .lineLimit(1)
                    .padding(.horizontal, MeeshySpacing.md)
                    .padding(.vertical, MeeshySpacing.sm)
                    .background(
                        RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                            .fill(isMe ? Color(hex: accentColor) : MeeshyColors.backgroundSecondary(isDark: isDark).opacity(0.92))
                    )
                if !isMe { Spacer(minLength: MeeshySpacing.xxl) }
            }
        }
    }
}
