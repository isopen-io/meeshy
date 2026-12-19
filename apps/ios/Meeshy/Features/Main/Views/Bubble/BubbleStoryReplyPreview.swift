import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Story reply preview

/// Was: ThemedMessageBubble.storyReplyPreview(_:previewColor:) (lines 1034-1086).
///
/// `previewColor` est derive du contexte parent (white.opacity(0.65) si
/// `parentIsMe`, sinon `theme.textMuted`) — il n'est pas reductible a un
/// hex de la couleur de contact, donc on garde `Color` directement.
/// SwiftUI.Color est Hashable depuis iOS 13+ (synthese Equatable OK).
struct BubbleStoryReplyPreview: View, Equatable {
    let reply: ReplyReference
    let previewColor: Color

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.previewColor == rhs.previewColor &&
        Self.previewSlice(lhs.reply) == Self.previewSlice(rhs.reply)
    }

    private static func previewSlice(_ reply: ReplyReference) -> PreviewSlice {
        PreviewSlice(
            isUnavailable: reply.isUnavailableStory,
            storyPublishedAt: reply.storyPublishedAt,
            storyReactionCount: reply.storyReactionCount,
            storyCommentCount: reply.storyCommentCount,
            storyShareCount: reply.storyShareCount
        )
    }

    fileprivate struct PreviewSlice: Equatable {
        let isUnavailable: Bool
        let storyPublishedAt: Date?
        let storyReactionCount: Int?
        let storyCommentCount: Int?
        let storyShareCount: Int?
    }

    @ViewBuilder
    var body: some View {
        HStack(spacing: MeeshySpacing.xs) {
            Image(systemName: "camera.fill")
                .font(.caption2.weight(.medium))
                .foregroundStyle(previewColor)
                // Decorative glyph — the adjacent "Story" label conveys the
                // reply kind, so hide the symbol from VoiceOver.
                .accessibilityHidden(true)
            Text(QuotedStoryLabel.text(for: reply))
                .font(.caption.weight(.medium))
                .foregroundStyle(previewColor)

            if let date = reply.storyPublishedAt {
                Text("\u{2022}")
                    .font(.caption2)
                    .foregroundStyle(previewColor.opacity(0.6))
                Text(date, style: .relative)
                    .font(.caption2)
                    .foregroundStyle(previewColor.opacity(MeeshyOpacity.intense))
            }

            let reactions = reply.storyReactionCount ?? 0
            let comments = reply.storyCommentCount ?? 0
            let shares = reply.storyShareCount ?? 0
            if reactions > 0 || comments > 0 || shares > 0 {
                Text("(")
                    .font(.caption2)
                    .foregroundStyle(previewColor.opacity(0.6))
                if reactions > 0 {
                    storyMetric(icon: "heart.fill", value: reactions)
                }
                if reactions > 0 && (comments > 0 || shares > 0) {
                    storyMetricSeparator
                }
                if comments > 0 {
                    storyMetric(icon: "bubble.right.fill", value: comments)
                }
                if comments > 0 && shares > 0 {
                    storyMetricSeparator
                }
                if shares > 0 {
                    storyMetric(icon: "arrowshape.turn.up.right.fill", value: shares)
                }
                Text(")")
                    .font(.caption2)
                    .foregroundStyle(previewColor.opacity(0.6))
            }
        }
    }

    private func storyMetric(icon: String, value: Int) -> some View {
        HStack(spacing: 2) {
            Image(systemName: icon)
                .font(.caption2)
            Text("\(value)")
                .font(.caption2.weight(.medium))
        }
        .foregroundColor(previewColor.opacity(MeeshyOpacity.intense))
    }

    private var storyMetricSeparator: some View {
        Text("\u{2022}")
            .font(.caption2)
            .foregroundStyle(previewColor.opacity(MeeshyOpacity.strong))
    }
}
