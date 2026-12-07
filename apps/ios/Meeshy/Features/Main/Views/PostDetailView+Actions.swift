import SwiftUI
import Combine
import PhotosUI
import UniformTypeIdentifiers
import MeeshySDK
import MeeshyUI

extension PostDetailView {
    // MARK: - Actions Bar

    @ViewBuilder
    func actionsBar(_ post: FeedPost,
                            renderedItem: StoryItem,
                            scrollProxy: ScrollViewProxy) -> some View {
        HStack(spacing: 0) {
            // Heart button — socket-driven (joins post room on appear, leaves on disappear)
            Button {
                guard !postHeartInFlightIds.contains(postId) else { return }
                toggleDetailPostHeart()
                HapticFeedback.light()
                withAnimation(.spring(response: 0.3, dampingFraction: 0.5)) {
                    likeScale = 1.3
                }
                delayed.run(after: .milliseconds(150)) { withAnimation(.spring(response: 0.3, dampingFraction: 0.6)) { likeScale = 1.0 } }
            } label: {
                HStack(spacing: MeeshySpacing.xs) {
                    let heartColor: Color = detailIsLiked ? MeeshyColors.error : (detailLikeCount > 0 ? Color(hex: accentColor) : theme.textSecondary)
EngagementGlyph(
                        outline: "heart",
                        filled: "heart.fill",
                        participated: detailIsLiked,
                        accentHex: accentColor,
                        activeTint: MeeshyColors.error,
                        // Cœur PLEIN dès qu'il existe des likes, contour accent
                        // seulement quand ils sont les miens.
                        inactiveTint: heartColor,
                        filledWhenInactive: detailLikeCount > 0,
                        size: 18
                    )
                    .scaleEffect(likeScale)
                        .opacity(postHeartInFlightIds.contains(postId) ? 0.5 : 1.0)
                    Text("\(detailLikeCount)")
                        .font(.caption.weight(.medium))
                        .foregroundColor(detailIsLiked ? MeeshyColors.error : (detailLikeCount > 0 ? Color(hex: accentColor) : theme.textMuted))
                        .contentTransition(.numericText())
                }
            }
            .engagementHitArea()
            .disabled(postHeartInFlightIds.contains(postId))
            .accessibilityElement(children: .ignore)
            .accessibilityAddTraits(.isButton)
            .accessibilityLabel(detailIsLiked
                ? String(localized: "a11y.post.unlike", defaultValue: "Je n'aime plus", bundle: .main)
                : String(localized: "a11y.post.like", defaultValue: "J'aime", bundle: .main))
            .accessibilityValue(LocalizedNumber.exact(detailLikeCount))
            .accessibilityHint(String(localized: "a11y.post.like.hint", defaultValue: "Aimer cette publication", bundle: .main))
            // Le GESTE vit sur le bouton, la PALETTE sur la barre entière : un
            // overlay ancré à un bouton de 28 pt s'y trouve comprimé, et la
            // rangée d'émojis n'a pas la place de se dessiner — mesuré au
            // simulateur, elle s'ouvrait en pilule vide. La cible du geste et
            // le cadre du contenu ne sont pas le même objet.
            .reactionPaletteTrigger(isPresented: $showsReactionPalette)

            Spacer()

            Button {
                HapticFeedback.light()
                withAnimation { scrollProxy.scrollTo("commentsSection", anchor: .top) }
            } label: {
                HStack(spacing: MeeshySpacing.xs) {
                    let n = displayPost?.commentCount ?? 0
                    EngagementGlyph(
                        outline: "bubble.right",
                        filled: "bubble.right.fill",
                        participated: false,
                        accentHex: accentColor,
                        activeTint: Color(hex: accentColor),
                        inactiveTint: n > 0 ? Color(hex: accentColor) : theme.textSecondary,
                        filledWhenInactive: n > 0,
                        size: 18
                    )
                    if n > 0 {
                        Text("\(n)")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(Color(hex: accentColor))
                            .contentTransition(.numericText())
                    }
                }
            }
            .engagementHitArea()
            .accessibilityElement(children: .ignore)
            .accessibilityAddTraits(.isButton)
            .accessibilityLabel(String(localized: "a11y.post.comments",
                                       defaultValue: "Commentaires", bundle: .main))
            .accessibilityValue(LocalizedNumber.exact(displayPost?.commentCount ?? 0))
            .accessibilityHint(String(localized: "a11y.post.comments.hint",
                                      defaultValue: "Aller aux commentaires", bundle: .main))

            Spacer()

            // Repost
            Button {
                showRepostOptions = true
                HapticFeedback.light()
            } label: {
                EngagementGlyph(
                    // Les flèches nues dans les deux états, comme le fil et le
                    // réel : `arrow.2.squarepath.circle(.fill)` n'existe pas au
                    // catalogue SF Symbols, l'état reposté se peignait vide
                    // (#8939). Le reposté se lit à sa teinte et à son contour
                    // d'accent.
                    outline: "arrow.2.squarepath",
                    filled: "arrow.2.squarepath",
                    participated: isPostReposted,
                    accentHex: accentColor,
                    activeTint: MeeshyColors.success,
                    inactiveTint: theme.textSecondary,
                    size: 18
                )
                .scaleEffect(isRepostInFlight ? 0.85 : 1.0)
                    .animation(.spring(response: 0.35, dampingFraction: 0.55), value: isPostReposted)
                    .animation(.spring(response: 0.3, dampingFraction: 0.6), value: isRepostInFlight)
            }
            .engagementHitArea()
            .disabled(isRepostInFlight)
            .accessibilityLabel(String(localized: "a11y.post.repost", defaultValue: "Republier", bundle: .main))
            .accessibilityValue(isPostReposted ? String(localized: "a11y.post.reposted", defaultValue: "Republié", bundle: .main) : "")
            .accessibilityHint(String(localized: "a11y.post.repost.hint", defaultValue: "Republier ou citer cette publication", bundle: .main))
            .modifier(RepostChoiceDialog(
                isPresented: $showRepostOptions,
                onRepost: { toggleDetailRepost() },
                onQuote: quoteHost == nil || displayPost == nil ? nil : { quotedPost = displayPost }
            ))

            Spacer()

            // Bookmark
            Button {
                toggleDetailBookmark()
                HapticFeedback.light()
            } label: {
                EngagementGlyph(
                    outline: "bookmark",
                    filled: "bookmark.fill",
                    participated: isPostBookmarked,
                    accentHex: accentColor,
                    activeTint: MeeshyColors.warning,
                    inactiveTint: theme.textSecondary,
                    size: 18
                )
                .scaleEffect(isBookmarkInFlight ? 0.85 : 1.0)
                    .animation(.spring(response: 0.35, dampingFraction: 0.55), value: isPostBookmarked)
                    .animation(.spring(response: 0.3, dampingFraction: 0.6), value: isBookmarkInFlight)
            }
            .engagementHitArea()
            .disabled(isBookmarkInFlight)
            .accessibilityLabel(isPostBookmarked
                ? String(localized: "a11y.post.bookmark_remove", defaultValue: "Retirer des favoris", bundle: .main)
                : String(localized: "a11y.post.bookmark_add", defaultValue: "Ajouter aux favoris", bundle: .main))
            .accessibilityHint(String(localized: "a11y.post.bookmark.hint", defaultValue: "Enregistrer cette publication", bundle: .main))

            detailImagerButton
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .padding(.vertical, MeeshySpacing.smPlus)
        // Le CADRE de la palette est ici, sur la barre ENTIÈRE : elle a la
        // largeur qu'une rangée de six émojis demande. Le geste, lui, reste
        // sur le bouton — cible petite et précise, cadre large et libre.
        .reactionPaletteFrame(isPresented: $showsReactionPalette,
                              isDark: theme.mode.isDark,
                              anchor: .bottomLeading,
                              offsetY: -46) { sendDetailReaction($0) }
    }

    @ViewBuilder
    var detailImagerButton: some View {
        if let post = displayPost, let action = PostSaveAction.imagerAction(for: post, coordinator: mediaSaveCoordinator) {
            Spacer()
            ImagerWandButton(
                hint: String(localized: "feed.post.imager.hint", defaultValue: "Fait de cette publication une carte image.", bundle: .main),
                glyphSize: 18,
                tint: theme.textSecondary,
                action: action,
                quick: MessageCardExportMenu.hasDefaultFormat
                    ? PostSaveAction.imagerAction(for: post, coordinator: mediaSaveCoordinator, quick: true) : nil
            )
        }
    }

    // MARK: - Comments Header

    var commentsHeader: some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            Text(String(localized: "feed.post.detail.comments", defaultValue: "Commentaires", bundle: .main))
                .font(.subheadline.weight(.bold))
                .foregroundStyle(theme.textPrimary)

            Text("(\(displayPost?.commentCount ?? 0))")
                .font(.subheadline.weight(.bold))
                .foregroundStyle(theme.textMuted)

            Spacer()
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.sm)
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isHeader)
        .accessibilityLabel(String(localized: "a11y.comment.section_header", defaultValue: "Commentaires", bundle: .main))
        .accessibilityValue(LocalizedNumber.exact(displayPost?.commentCount ?? 0))
    }
}
