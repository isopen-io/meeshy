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
                guard !reactionPalette.hold.consumesTap(), !postHeartInFlightIds.contains(postId) else { return }
                toggleDetailPostHeart()
                withAnimation(MeeshyMotion.animation(named: .celebrate, reduce: reduceMotion)) { likeScale = FeedHeartBurst.scale(bursting: true, liked: false, reduce: reduceMotion) }
                delayed.run(after: .milliseconds(150)) { meeshyWithMotion(.morph, reduceMotion: reduceMotion) { likeScale = 1.0 } }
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
            .reactionPaletteTrigger($reactionPalette)

            Spacer()

            Button {
                meeshyWithMotion(.travel, reduceMotion: reduceMotion) { scrollProxy.scrollTo("commentsSection", anchor: .top) }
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
            // Les flèches nues dans les deux états, comme le fil et le réel :
            // `arrow.2.squarepath.circle(.fill)` n'existe pas au catalogue SF
            // Symbols, l'état reposté se peignait vide (#8939).
            PostDetailToggleButton(
                symbol: "arrow.2.squarepath", filledSymbol: "arrow.2.squarepath",
                participated: isPostReposted, inFlight: isRepostInFlight, count: detailRepostCount,
                accentHex: accentColor, activeTint: MeeshyColors.success
            ) { showRepostOptions = true }
            .accessibilityLabel(String(localized: "a11y.post.repost", defaultValue: "Republier", bundle: .main))
            .accessibilityValue(isPostReposted
                ? String(localized: "a11y.post.reposted", defaultValue: "Republié", bundle: .main)
                : LocalizedNumber.exact(detailRepostCount))
            .accessibilityHint(String(localized: "a11y.post.repost.hint", defaultValue: "Republier ou citer cette publication", bundle: .main))
            .modifier(RepostChoiceDialog(
                isPresented: $showRepostOptions,
                onRepost: { toggleDetailRepost() },
                onQuote: quoteHost == nil || displayPost == nil ? nil : { quotedPost = displayPost }
            ))

            Spacer()

            // Bookmark
            PostDetailToggleButton(
                symbol: "bookmark", filledSymbol: "bookmark.fill",
                participated: isPostBookmarked, inFlight: isBookmarkInFlight, count: detailBookmarkCount,
                accentHex: accentColor, activeTint: MeeshyColors.warning
            ) { toggleDetailBookmark() }
            .accessibilityLabel(isPostBookmarked
                ? String(localized: "a11y.post.bookmark_remove", defaultValue: "Retirer des favoris", bundle: .main)
                : String(localized: "a11y.post.bookmark_add", defaultValue: "Ajouter aux favoris", bundle: .main))
            .accessibilityValue(LocalizedNumber.exact(detailBookmarkCount))
            .accessibilityHint(String(localized: "a11y.post.bookmark.hint", defaultValue: "Enregistrer cette publication", bundle: .main))

            Spacer()

            if let post = displayPost {
                PostDetailSendButton(post: post, sent: $sentPost)
            }

            detailImagerButton
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .padding(.vertical, MeeshySpacing.smPlus)
        // Le CADRE de la palette est ici, sur la barre ENTIÈRE : elle a la
        // largeur qu'une rangée de six émojis demande. Le geste, lui, reste
        // sur le bouton — cible petite et précise, cadre large et libre.
        .reactionPaletteFrame(isPresented: $reactionPalette.isPresented,
                              isDark: theme.mode.isDark,
                              anchor: .bottomLeading,
                              offsetY: -46) { sendDetailReaction($0) }
    }

    var detailRepostCount: Int {
        guard let post = displayPost else { return 0 }
        return PostEngagementCount.displayed(
            served: post.repostCount, servedParticipation: post.isRepostedByMe, localParticipation: isPostReposted
        )
    }

    var detailBookmarkCount: Int {
        guard let post = displayPost else { return 0 }
        return PostEngagementCount.displayed(
            served: post.bookmarkCount, servedParticipation: post.isBookmarkedByMe, localParticipation: isPostBookmarked
        )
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

/// Le compteur d'une action qu'on peut faire soi-même (repartager, enregistrer),
/// tel qu'il s'affiche pendant la bascule optimiste : le nombre servi, corrigé
/// de ma participation locale quand elle diffère de celle que le serveur a déjà
/// comptée. Le détail compte comme le fil (#21859).
enum PostEngagementCount {
    static func displayed(served: Int, servedParticipation: Bool, localParticipation: Bool) -> Int {
        let correction = (localParticipation ? 1 : 0) - (servedParticipation ? 1 : 0)
        return max(0, served + correction)
    }
}

/// Un bouton à bascule de la barre du détail (republier, enregistrer) : son
/// glyphe, son compte comme au fil, et le rebond discret de K26 (#21859).
struct PostDetailToggleButton: View {
    let symbol: String
    let filledSymbol: String
    let participated: Bool
    let inFlight: Bool
    let count: Int
    let accentHex: String
    let activeTint: Color
    let action: () -> Void
    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        Button(action: action) {
            HStack(spacing: MeeshySpacing.xs) {
                EngagementGlyph(
                    outline: symbol, filled: filledSymbol, participated: participated, accentHex: accentHex,
                    activeTint: activeTint, inactiveTint: theme.textSecondary, size: 18
                )
                .scaleEffect(inFlight ? 0.85 : 1.0)
                if count > 0 {
                    Text("\(count)")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(participated ? activeTint : theme.textMuted)
                        .contentTransition(.numericText())
                }
            }
        }
        .meeshyMotion(.morph, value: participated)
        .meeshyMotion(.morph, value: inFlight)
        .engagementHitArea()
        .disabled(inFlight)
    }
}

/// « Envoyer » a la même place qu'au fil, entre le marque-page et la baguette
/// (#21859) : il ne vit plus dans le ⋯.
struct PostDetailSendButton: View {
    let post: FeedPost
    @Binding var sent: SharedContentWrapper?
    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        Button {
            sent = SharedContentWrapper.publication(post)
        } label: {
            Image(systemName: "paperplane")
                .font(MeeshyFont.relative(18))
                .foregroundStyle(theme.textSecondary)
        }
        .engagementHitArea()
        .accessibilityLabel(String(localized: "feed.post.send", defaultValue: "Envoyer", bundle: .main))
        .accessibilityHint(String(localized: "a11y.feed.post.send.hint", defaultValue: "Envoie cette publication dans une conversation Meeshy", bundle: .main))
    }
}
