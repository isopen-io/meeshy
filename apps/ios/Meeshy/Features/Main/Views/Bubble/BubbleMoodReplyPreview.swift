import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Mood reply preview

/// Citation d'une réponse à un mood/statut : emoji + contenu entier + date.
/// Le contenu du mood vit dans `reply.previewText`, l'emoji dans
/// `reply.moodEmoji`, la date dans `reply.storyPublishedAt`.
struct BubbleMoodReplyPreview: View, Equatable {
    let reply: ReplyReference
    let previewColor: Color

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.previewColor == rhs.previewColor &&
        lhs.reply.moodEmoji == rhs.reply.moodEmoji &&
        lhs.reply.previewText == rhs.reply.previewText &&
        lhs.reply.storyPublishedAt == rhs.reply.storyPublishedAt
    }

    var body: some View {
        // La date est rendue par la ligne de titre de `BubbleQuotedReply` : ici
        // elle consommait la largeur du contenu, qui se coupait à mi-phrase.
        HStack(alignment: .top, spacing: MeeshySpacing.xs) {
            if let emoji = reply.moodEmoji {
                Text(emoji)
                    .font(.footnote)
            }

            if !reply.previewText.isEmpty {
                Text(reply.previewText)
                    .font(.caption)
                    .foregroundStyle(previewColor)
                    .lineLimit(QuotedReplyPresentation.previewLineLimit(for: .bubble))
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}
