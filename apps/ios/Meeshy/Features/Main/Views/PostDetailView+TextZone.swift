import SwiftUI
import Combine
import PhotosUI
import UniformTypeIdentifiers
import MeeshySDK
import MeeshyUI

extension PostDetailView {
    // MARK: - Author Reach Line

    /// `@pseudo` suivi, pour l'auteur uniquement, des compteurs de portée
    /// (vues puis impressions) — la barre d'actions du bas n'affiche donc plus
    /// l'œil. Même grammaire visuelle que le feed/réel (`FeedPostCard`,
    /// `ReelFeedCard`) : analytics privées, réservées à l'auteur.
    @ViewBuilder
    func authorReachLine(_ post: FeedPost) -> some View {
        let username = post.authorUsername ?? ""
        let hasUsername = !username.isEmpty
        if hasUsername || isPostAuthor {
            HStack(spacing: MeeshySpacing.xs) {
                if hasUsername {
                    Text("@\(username)")
                        .font(.caption)
                        .foregroundStyle(theme.textSecondary)
                }
                if isPostAuthor {
                    if hasUsername {
                        MetaSeparator().font(.caption2).foregroundStyle(theme.textMuted)
                    }
                    HStack(spacing: MeeshySpacing.xxs) {
                        ReachMetricLabel(
                            icon: "eye.fill",
                            count: post.viewCount,
                            label: String(localized: "feed.reel.views", defaultValue: "Vues", bundle: .main),
                            tint: theme.textMuted
                        )
                        MetaSeparator().font(.caption2).foregroundStyle(theme.textMuted)
                        ReachMetricLabel(
                            icon: "chart.bar.fill",
                            count: post.impressionCount,
                            label: String(localized: "feed.reel.impressions", defaultValue: "Impressions", bundle: .main),
                            tint: theme.textMuted
                        )
                    }
                }
            }
        }
    }

    // MARK: - Text Zone

    func toggleTextExpansion() {
        guard textTruncation.isTruncated else { return }
        withAnimation(.easeInOut(duration: 0.25)) {
            isTextExpanded.toggle()
        }
        guard isTextExpanded else { return }
        EngagementTracker.shared.recordAction(.expandedText, surface: .detail)
    }

    @ViewBuilder
    func textZone(_ post: FeedPost) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            // Author header
            HStack(spacing: MeeshySpacing.md) {
                LivePresence { MeeshyAvatar(
                    name: post.author,
                    context: .postAuthor,
                    accentColor: post.authorColor,
                    avatarURL: post.authorAvatarURL,
                    moodEmoji: statusViewModel.statusForUser(userId: post.authorId)?.moodEmoji,
                    presenceState: PresenceManager.shared.knownPresenceState(for: post.authorId),
                    ring: post.authorRing,
                    onViewProfile: { selectedProfileUser = .from(feedPost: post) },
                    onMoodTap: statusViewModel.moodTapHandler(for: post.authorId),
                    contextMenuItems: [
                        AvatarContextMenuItem(label: String(localized: "feed.post.detail.view_profile", defaultValue: "Voir le profil", bundle: .main), icon: "person.fill") {
                            selectedProfileUser = .from(feedPost: post)
                        }
                    ]
                ) }
                .accessibilityHidden(true)

                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    Text(post.author)
                        .font(.subheadline.weight(.bold))
                        .foregroundColor(theme.textPrimary)
                        .onTapGesture {
                            selectedProfileUser = .from(feedPost: post)
                        }
                        .accessibilityAddTraits(.isButton)
                        .accessibilityLabel(String(format: String(localized: "a11y.post.author_profile", defaultValue: "Profil de %@", bundle: .main), post.author))
                        .accessibilityHint(String(localized: "a11y.post.author_profile.hint", defaultValue: "Ouvre le profil de l'auteur", bundle: .main))
                        .accessibilityAction { selectedProfileUser = .from(feedPost: post) }

                    // @pseudo + portée (vues · impressions) — sous le nom, l'œil
                    // ne vit plus dans la barre d'actions du bas.
                    authorReachLine(post)

                    HStack(spacing: MeeshySpacing.xs) {
                        PostDateWithPoints(postId: post.id, seed: post.viewerPoints, color: theme.textMuted) { Text(post.timestamp, style: .relative) }

                        let flags = buildAvailableFlags()
                        if !flags.isEmpty || post.translations?.isEmpty == false {
                            MetaSeparator().font(.caption).foregroundStyle(theme.textMuted)

                            ForEach(flags, id: \.self) { code in
                                LanguageFlagChip(code: code, isActive: code == secondaryLangCode) {
                                    handleFlagTap(code)
                                }
                            }

                            if post.translations?.isEmpty == false {
                                TranslationsBadge { showTranslationSheet = true }
                            }
                        }
                    }
                }

                Spacer()
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.vertical, MeeshySpacing.smPlus)

            // Story caption lives inside the canvas overlays → suppress the plain
            // body (caption + secondary translation + embed) for stories to avoid
            // showing the same text twice.
            if !post.isStory {
            // Content with truncation — le corps passe par `MessageTextRenderer`
            // pour rendre les URLs cliquables + trackées (`/l/<token>`). Le lien
            // a priorité sur le tap d'expansion (défaut SwiftUI pour `.link`).
            let truncation = textTruncation
            let bodyText = (truncation.isTruncated && !isTextExpanded)
                ? truncation.text + "..."
                : effectiveContent
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                MessageTextRenderer.render(bodyText, fontSize: 16, color: theme.textPrimary, mentionColor: MeeshyColors.mentionColor(isDark: theme.mode.isDark), hashtagColor: MeeshyColors.hashtagColor(isDark: theme.mode.isDark), accentColor: Color(hex: accentColor), trackedLinks: postTrackedLinks, validUsernames: post.validMentionUsernames)
                    .tint(Color(hex: accentColor))
                if truncation.isTruncated {
                    Text(isTextExpanded
                        ? String(localized: "feed.post.detail.see_less", defaultValue: "voir moins", bundle: .main)
                        : String(localized: "feed.post.detail.see_more", defaultValue: "voir plus", bundle: .main))
                        .font(.callout.weight(.semibold))
                        .foregroundColor(Color(hex: accentColor))
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
            .padding(.horizontal, MeeshySpacing.lg)
            .onTapGesture { toggleTextExpansion() }
            .accessibilityAction(named: Text(isTextExpanded
                ? String(localized: "feed.post.detail.see_less", defaultValue: "voir moins", bundle: .main)
                : String(localized: "feed.post.detail.see_more", defaultValue: "voir plus", bundle: .main))) { toggleTextExpansion() }

            PostDetailTranslationLines(post: post, tint: Color(hex: accentColor), override: $activeDisplayLangCode,
                                       secondaryCode: $secondaryLangCode, secondaryContent: secondaryContent)

            // Embed vidéo (YouTube), sinon carte vivante du contenu Meeshy
            // cité (#19332) — la même ligne que dans le fil.
            FeedPostEmbedRow(content: effectiveContent, accentHex: accentColor, trackedLinks: post.trackedLinkMap, postId: post.id)
                .equatable()
                .padding(.horizontal, MeeshySpacing.lg)
            } // if !post.isStory

            // « Avec … » + marqueur personnel — indépendant de `isStory` : NOTE
            // et SILENT n'ont pas de représentation sur le canevas, donc une
            // story référencée a besoin de la même rangée qu'un post plat.
            ReferenceNoteRow(
                references: post.mentions ?? [],
                currentUserId: AuthManager.shared.currentUser?.id,
                accentColor: Color(hex: accentColor),
                onTapReference: { selectedProfileUser = .from(reference: $0) }
            )
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.top, MeeshySpacing.xsPlus)
        }
    }
}
