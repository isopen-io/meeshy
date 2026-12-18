import SwiftUI
import MeeshySDK
import MeeshyUI

/// **L'en-tête flottant du détail d'un post** — (x), l'auteur et la langue,
/// (⋯). Extrait de `PostDetailView.swift` (#10956), hors budget : le menu « … »
/// reste chez l'hôte, où ses gardes de libellés le lisent.
///
/// L'auteur et la langue y sont montés pour que le média prenne la hauteur du
/// bloc auteur et de la marque de traduction (#24315) ; ils ne se révèlent
/// plus au défilement, ils sont là d'emblée.
extension PostDetailView {

    func postDetailHeader(_ post: FeedPost) -> some View {
        // Seul ce reader se re-rend au fil du scroll — la racine écrit
        // `headerScrollRelay.offset` sans s'y abonner (P1-1).
        ScrollOffsetReader(relay: headerScrollRelay) { offset in
            let header = CollapsibleHeader(
                title: "",
                scrollOffset: offset,
                showBackButton: true,
                onBack: { HapticFeedback.light(); router.closePostDetail() },
                titleColor: theme.textPrimary,
                backArrowColor: theme.textPrimary,
                backgroundColor: theme.backgroundPrimary,
                trailing: { postMenu }
            )
            header
                .backGlyph(router.postDetailHeaderGlyph)
                .overlay(alignment: .bottom) {
                    headerIdentity(post, collapse: header.progress)
                        .padding(.horizontal, Self.headerIdentityInset)
                        .padding(.bottom, 2)
                }
        }
    }

    /// (x) et (⋯) sont deux cercles de 40 pt posés à 28 pt des bords, suivis
    /// de l'écart titre ↔ actions : le bloc s'arrête avant eux des deux côtés.
    static var headerIdentityInset: CGFloat {
        CollapsibleHeaderMetrics.roundChromeEdgeGutter
            + CollapsibleHeaderMetrics.roundChromeDiameter
            + CollapsibleHeaderMetrics.titleActionsGap
    }

    private func headerIdentity(_ post: FeedPost, collapse: CGFloat) -> some View {
        let isPending = PendingPublicationMarker.isPending(postId: post.id)
        return PostDetailHeaderIdentity(
            author: post.author,
            age: isPending ? nil : PostDetailHeaderAge.label(since: post.timestamp),
            isPending: isPending,
            flags: post.isStory ? ([], 0) : headerLanguages.visibleFlags(limit: 3),
            offersTranslations: !post.isStory && post.originalLanguage != nil,
            collapse: collapse,
            textColor: theme.textPrimary,
            mutedColor: theme.textMuted,
            onAuthor: { selectedProfileUser = .from(feedPost: post) },
            onAge: { selectedProfileUser = .from(feedPost: post) },
            onFlag: { selectDisplayLanguage($0, of: post) },
            onTranslations: { showTranslationSheet = true }
        )
    }
}
