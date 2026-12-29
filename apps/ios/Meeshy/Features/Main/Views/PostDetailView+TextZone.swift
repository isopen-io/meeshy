import SwiftUI
import Combine
import PhotosUI
import UniformTypeIdentifiers
import MeeshySDK
import MeeshyUI

extension PostDetailView {
    // MARK: - Text Zone

    func toggleTextExpansion() {
        guard textTruncation.isTruncated else { return }
        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { isTextExpanded.toggle() }
        guard isTextExpanded else { return }
        EngagementTracker.shared.recordAction(.expandedText, surface: .detail)
    }

    @ViewBuilder
    func textZone(_ post: FeedPost) -> some View {
        VStack(alignment: .leading, spacing: 0) {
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
                    .modifier(SpokenLanguage(translatable.flatMap { translation.version(of: $0).language })).tint(Color(hex: accentColor))
                // Le pied du texte (#26425) : « voir plus » puis la marque de
                // traduction, sur une même ligne — la même que sur la carte.
                PostTextFootLine(isFoldable: truncation.isTruncated, showsTranslation: translation.offersMark(for: translatable)) {
                    Text(isTextExpanded
                        ? String(localized: "feed.post.detail.see_less", defaultValue: "voir moins", bundle: .main)
                        : String(localized: "feed.post.detail.see_more", defaultValue: "voir plus", bundle: .main))
                        .font(.callout.weight(.semibold))
                        .foregroundColor(Color(hex: accentColor))
                } mark: {
                    translatable.map { SocialTranslationMark(content: $0, translation: translation, tint: theme.textMuted) }
                        .textSelection(.disabled)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
            .padding(.horizontal, MeeshySpacing.lg)
            .onTapGesture { toggleTextExpansion() }
            .accessibilityAction(named: Text(isTextExpanded
                ? String(localized: "feed.post.detail.see_less", defaultValue: "voir moins", bundle: .main)
                : String(localized: "feed.post.detail.see_more", defaultValue: "voir plus", bundle: .main))) { toggleTextExpansion() }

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
