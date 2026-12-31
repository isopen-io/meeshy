import SwiftUI
import MeeshySDK
import MeeshyUI

/// Bandeau au-dessus du composer pendant une édition — sortie possible
/// par la croix (le composer revient en mode création, texte effacé).
struct CommentEditingBanner: View {
    let accentColor: String
    let onCancel: () -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: "pencil")
                .font(MeeshyFont.relative(MeeshyIconSize.xs))
                .foregroundStyle(Color(hex: accentColor))
            Text(String(localized: "feed.comments.editing", defaultValue: "Modification du commentaire", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .medium))
                .foregroundStyle(theme.textSecondary)
            Spacer()
            Button {
                onCancel()
            } label: {
                Image(systemName: "xmark.circle.fill")
                    .font(MeeshyFont.relative(MeeshyIconSize.sm))
                    .foregroundStyle(theme.textMuted)
            }
            .accessibilityLabel(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main))
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.xsPlus)
        .background(theme.inputBackground.opacity(0.6))
        .transition(.move(edge: .bottom).combined(with: .opacity))
    }
}

/// **La citation au-dessus d'une saisie de commentaire ou de story** (#25588) : une seule bannière pour la story à
/// laquelle on répond en privé, pour un commentaire de story et pour un commentaire de publication. Seuls changent le
/// glyphe, le titre, l'aperçu, l'accent et le FOND ; son ✕ est le bouton de verre du kit, dont la zone de toucher
/// dépasse le disque.
struct QuoteBanner: View {
    /// Ce sur quoi la bannière se pose : le média du lecteur de stories, ou la feuille claire ou sombre d'un fil.
    nonisolated enum Ground: Equatable {
        case media(showsBottomRule: Bool)
        case sheet(tint: String)

        var closeTone: MeeshyGlassTone { if case .media = self { return .deep } else { return .theme } }
    }

    let systemImage: String
    let title: String
    let preview: Text
    let accentColor: String
    let ground: Ground
    let onCancel: () -> Void

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            RoundedRectangle(cornerRadius: 2)
                .fill(Color(hex: accentColor))
                .frame(width: 3, height: 30)
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: MeeshySpacing.xs) {
                    Image(systemName: systemImage)
                        .font(MeeshyFont.relative(MeeshyFont.microSize, weight: .semibold))
                        .accessibilityHidden(true)
                    Text(title)
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                        .lineLimit(1)
                }
                .foregroundStyle(Color(hex: accentColor))
                preview
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                    .foregroundStyle(MeeshyColors.mediaChromeTertiary)
                    .tint(Color(hex: accentColor))
                    .lineLimit(1)
            }
            .accessibilityElement(children: .combine)
            Spacer()
            MeeshyGlassButton(systemImage: "xmark",
                              label: String(localized: "story.viewer.reply.cancel", defaultValue: "Annuler la réponse", bundle: .main),
                              size: .s32,
                              tone: ground.closeTone,
                              action: onCancel)
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.sm)
        .modifier(QuoteBannerGround(ground: ground, accentColor: accentColor))
    }
}

private struct QuoteBannerGround: ViewModifier {
    let ground: QuoteBanner.Ground
    let accentColor: String

    private var theme: ThemeManager { ThemeManager.shared }

    func body(content: Content) -> some View {
        switch ground {
        case .media(let showsBottomRule):
            content
                .background(Color(hex: accentColor).opacity(0.18))
                .overlay(alignment: .bottom) {
                    if showsBottomRule {
                        Rectangle()
                            .fill(Color(hex: accentColor).opacity(0.35))
                            .frame(height: MeeshyBorder.hairline)
                    }
                }
        case .sheet(let tint):
            content.background(
                RoundedRectangle(cornerRadius: MeeshyRadius.md)
                    .fill(theme.surfaceGradient(tint: tint))
                    .overlay(
                        RoundedRectangle(cornerRadius: MeeshyRadius.md)
                            .stroke(theme.border(tint: tint, intensity: 0.3), lineWidth: 1)
                    )
            )
        }
    }
}

/// Le commentaire auquel on répond, au-dessus de la saisie : la même citation dans un fil, le détail d'une publication
/// et le lecteur de stories. Un commentaire voilé n'y montre que son voile (`CommentVeilRules.quoted`).
struct CommentReplyBanner: View {
    let reply: FeedComment
    let ground: QuoteBanner.Ground
    let onCancel: () -> Void

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        QuoteBanner(systemImage: "arrowshape.turn.up.left.fill",
                    title: String(localized: "story.viewer.replyTo", defaultValue: "R\u{00E9}ponse \u{00E0} \(reply.author)", bundle: .main),
                    preview: preview,
                    accentColor: reply.authorColor,
                    ground: ground,
                    onCancel: onCancel)
            .accessibilityIdentifier("comment.reply.banner")
    }

    private var preview: Text {
        guard case .sheet = ground else { return Text(CommentVeilRules.quoted(reply)) }
        let isDark = colorScheme == .dark
        return MessageTextRenderer.render(
            CommentVeilRules.quoted(reply),
            fontSize: MeeshyFont.footnoteSize,
            color: ThemeManager.shared.textSecondary,
            mentionColor: MeeshyColors.mentionColor(isDark: isDark),
            hashtagColor: MeeshyColors.hashtagColor(isDark: isDark),
            accentColor: Color(hex: reply.authorColor),
            usesRelativeFont: true, trackedLinks: reply.trackedLinkMap
        )
    }
}
