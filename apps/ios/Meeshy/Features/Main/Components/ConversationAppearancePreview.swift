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

    static func resolve(
        _ resolution: ConversationBackgroundResolution,
        veilDraft: Double,
        blurDraft: Double
    ) -> ConversationAppearancePreviewBackground {
        switch resolution {
        case .signature: return .signature
        case .design(let design): return .design(design)
        case .solid(let hex): return .solid(hex: hex)
        // Une vidéo se montre ici par son image fixe : l'aperçu ne monte aucun lecteur.
        case .photo(let attachmentId, _, _), .video(let attachmentId, _, _):
            let veil = min(max(veilDraft, 0), ConversationBackground.photoVeilMax)
            let blur = min(max(Int(blurDraft.rounded()), 0), ConversationBackground.photoBlurMax)
            return .photo(attachmentId: attachmentId, veil: veil, blur: blur)
        }
    }
}

struct ConversationAppearancePreview: View {
    let background: ConversationAppearancePreviewBackground
    let photo: ConversationBackgroundPhoto?
    let signature: ConversationBackgroundConfig
    let accentColor: String
    let readingMode: ConversationReadingMode
    let isDark: Bool

    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    static let height: CGFloat = 176

    var body: some View {
        ZStack(alignment: .bottom) {
            backgroundLayer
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

    @ViewBuilder private var backgroundLayer: some View {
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
        case .photo(_, let veil, let blur):
            ZStack {
                MeeshyColors.backgroundPrimary(isDark: isDark)
                if let photo {
                    Color.clear
                        .overlay {
                            ProgressiveCachedImage(
                                thumbHash: photo.thumbHash,
                                thumbnailUrl: photo.thumbnailUrl,
                                fullUrl: photo.fullUrl,
                                autoLoad: true
                            ) {
                                Color.clear
                            }
                            .scaledToFill()
                            .blur(radius: CGFloat(blur))
                        }
                        .clipped()
                }
                MeeshyColors.backgroundPrimary(isDark: isDark)
                    .opacity(ConversationBackgroundResolution.effectiveVeil(veil, reduceTransparency: reduceTransparency))
            }
        }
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
