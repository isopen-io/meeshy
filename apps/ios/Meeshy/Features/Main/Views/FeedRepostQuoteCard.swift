import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Feed Repost Quote Card

/// Bloc de citation d'une republication POST/STATUS dans la carte du fil.
///
/// Feuille pure : elle ne reçoit que des valeurs et deux fermetures, et ne
/// possède aucun état. `FeedPostCard` garde la propriété de `fullscreenPlace` ;
/// la carte lui remet le lieu par `onTapPlace`.
///
/// Pas d'`Equatable` : `repost` est comparé par la carte hôte (`.equatable()` sur
/// `FeedPostCard`), et les deux fermetures ne s'égalent pas — une égalité qui les
/// ignorerait mentirait sur ce que la vue rend.
struct FeedRepostQuoteCard: View {
    let repost: RepostContent
    /// Reçoit l'identifiant du post ORIGINAL (`repost.id`), jamais celui de la
    /// carte de l'auteur de la republication.
    let onTapOriginal: ((String) -> Void)?
    /// Ouvre le lieu du post source en plein écran ; l'hôte possède l'état.
    let onTapPlace: (BubbleFullscreenPlace) -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    /// Compact preview descriptor for the media carried by a reposted POST/STATUS
    /// (RF1). Holds the first media (rendered as a thumbnail) and the total count
    /// (drives a "+N" badge).
    struct MediaPreview: Equatable {
        let primary: FeedMedia
        let count: Int
        static func == (lhs: MediaPreview, rhs: MediaPreview) -> Bool {
            lhs.primary.id == rhs.primary.id && lhs.count == rhs.count
        }
    }

    /// Resolver for the reposted POST/STATUS quote-block media preview. Returns
    /// `nil` when the repost carries no media — text-only reposts then keep their
    /// byte-identical layout (the preview block is skipped). Otherwise the first
    /// media + total count. Pure; unit-tested.
    static func mediaPreviewModel(for repost: RepostContent) -> MediaPreview? {
        guard let primary = repost.media.first else { return nil }
        return MediaPreview(primary: primary, count: repost.media.count)
    }

    /// Tap target for the reposted quote block (incl. its media preview): ALWAYS
    /// the original reposted post (`repost.id`), never the reposter's outer card
    /// (`post.id`). Routed through the enclosing repost Button. Pure; unit-tested.
    static func tapTargetId(for repost: RepostContent) -> String { repost.id }

    static func bodyText(for repost: RepostContent) -> String { repost.displayContent }

    var body: some View {
        CardBounceButton(action: {
            onTapOriginal?(Self.tapTargetId(for: repost))
        }) {
            VStack(alignment: .leading, spacing: MeeshySpacing.smPlus) {
                authorRow

                // Original content — préfixé du mood emoji pour un STATUS
                // reposté (sinon un mood republié n'afficherait qu'un corps vide).
                HStack(alignment: .firstTextBaseline, spacing: MeeshySpacing.xsPlus) {
                    if let mood = repost.moodEmoji, !mood.isEmpty {
                        Text(mood)
                            .font(.body)
                            .accessibilityHidden(true)
                    }
                    Text(Self.bodyText(for: repost))
                        .modifier(SpokenLanguage(SpokenVersion(repost: repost).language))
                        .font(.footnote)
                        .foregroundStyle(theme.textSecondary)
                        .lineLimit(4)
                }

                // Reposted media (RF1) — a reposted POST/STATUS carrying images or
                // video rendered text-only before this; show a compact thumbnail
                // preview reusing the own-media building blocks. No AVPlayer: the
                // surrounding Button routes the tap to the ORIGINAL reposted post.
                if let mediaModel = Self.mediaPreviewModel(for: repost) {
                    mediaPreview(mediaModel)
                }

                // Lieu du post SOURCE — le sticker (Button) gagne sur le Button
                // englobant du quote block, donc le tap ouvre la carte et non
                // l'original (même règle que le sticker de la card réel).
                if let place = repost.location {
                    FeedPostLocationSticker(place: place) {
                        onTapPlace(BubbleFullscreenPlace(place: place))
                    }
                }

                likesRow
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.smPlus)
            .background(quoteBackground)
        }
        .buttonStyle(.plain)
        .modifier(ElasticPress())
        .accessibilityLabel(String(localized: "feed.post.original.label", defaultValue: "Publication originale de \(repost.author)", bundle: .main))
        .accessibilityHint(String(localized: "feed.post.original.hint", defaultValue: "Ouvre la publication originale", bundle: .main))
    }

    private var authorRow: some View {
        HStack(spacing: MeeshySpacing.sm) {
            LivePresence { MeeshyAvatar(
                name: repost.author,
                context: .postComment,
                accentColor: repost.authorColor,
                avatarURL: repost.authorAvatarURL,
                presenceState: PresenceManager.shared.knownPresenceState(for: repost.authorId),
                ring: repost.authorRing
            ) }

            Text(repost.author)
                .font(.footnote.weight(.semibold))
                .foregroundColor(theme.accentText(repost.authorColor))

            MetaSeparator()
                .foregroundStyle(theme.textMuted)

            Text(RelativeTimeFormatter.shortString(for: repost.timestamp))
                .font(.caption)
                .foregroundStyle(theme.textMuted)
        }
    }

    private var likesRow: some View {
        HStack(spacing: MeeshySpacing.md) {
            HStack(spacing: MeeshySpacing.xs) {
                Image(systemName: "heart.fill")
                    .font(.caption2)
                    .accessibilityHidden(true)
                Text("\(repost.likes)")
                    .font(.caption.weight(.medium))
            }
            .foregroundColor(theme.accentText(repost.authorColor).opacity(0.7))
            .accessibilityElement(children: .combine)
            .accessibilityLabel(String(localized: "feed.post.repost.likes_count", defaultValue: "\(repost.likes) j'aime", bundle: .main))
        }
    }

    private var quoteBackground: some View {
        RoundedRectangle(cornerRadius: MeeshyRadius.md)
            .fill(theme.mode.isDark ? Color.white.opacity(0.05) : Color.black.opacity(0.03))
            .overlay(
                RoundedRectangle(cornerRadius: MeeshyRadius.md)
                    .stroke(theme.accentText(repost.authorColor).opacity(0.2), lineWidth: 1)
            )
    }

    // Compact media preview for a reposted POST/STATUS quote block (RF1). Reuses
    // `FeedMediaTile` (image fill + video play glyph / audio waveform overlay)
    // bounded to a short thumbnail, with a "+N" badge when the repost carries more
    // than one media. No tap gesture and no AVPlayer: the enclosing repost Button
    // already routes the tap to the ORIGINAL reposted post, so the media is hidden
    // from VoiceOver (the Button is the interactive element).
    @ViewBuilder
    private func mediaPreview(_ model: MediaPreview) -> some View {
        ZStack(alignment: .bottomTrailing) {
            FeedMediaTile(media: model.primary)
                .frame(maxWidth: .infinity)
                .frame(height: 160)
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))

            if model.count > 1 {
                Text("+\(model.count - 1)")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, MeeshySpacing.xsPlus)
                    .padding(.vertical, MeeshySpacing.xxs)
                    .background(Capsule().fill(Color.black.opacity(0.6)))
                    .padding(MeeshySpacing.sm)
            }
        }
        .accessibilityHidden(true)
    }
}
