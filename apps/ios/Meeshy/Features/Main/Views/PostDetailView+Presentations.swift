import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce que le détail d'un post présente par-dessus lui** — traductions,
/// profil, partage système, édition, lieu, galerie, plein écran audio,
/// enregistrement local et porte de citation. Extrait du `body` de `PostDetailView.swift` (#10956).
extension PostDetailView {

    func detailPresentations(_ content: some View) -> some View {
        content
            .modifier(SocialTranslated(content: translatable, translation: translation))
            .profileCover(item: $selectedProfileUser) { user in
                UserProfileSheet(
                    user: user,
                    moodEmoji: statusViewModel.statusForUser(userId: user.userId ?? "")?.moodEmoji,
                    onMoodTap: statusViewModel.moodTapHandler(for: user.userId ?? ""),
                    presenceProvider: { PresenceManager.shared.knownPresenceState(for: $0) },
                    postsContent: { uid in
                        AnyView(ProfileUserPostsList(userId: uid, onOpenPost: { post in
                            selectedProfileUser = nil
                            router.push(.postDetail(post.id, post))
                        }, leavingHost: { selectedProfileUser = nil }))
                    }, dependencies: .live
                )
            }
            .modifier(PostDetailViewersSheet(post: displayPost, isPresented: $showViewersSheet, statusViewModel: statusViewModel) {
                selectedProfileUser = ProfileSheetUser(username: $0.username)
            })
            .postEditCover(post: displayPost, isPresented: $isEditing) { _, draft in
                await viewModel.updatePost(content: draft.content, language: draft.language, type: draft.type, removeMediaIds: draft.removeMediaIds.isEmpty ? nil : draft.removeMediaIds, location: draft.location, visibility: draft.visibility, visibilityUserIds: draft.visibilityUserIds, known: draft.known, storyEffects: draft.storyEffects, additions: draft.additions)
            }
            .modifier(PlaceZoomCover(item: $detailFullscreenPlace, accentColor: accentColor, senderName: displayPost?.author))
            // **Le plein écran du détail passe par son SITE UNIQUE** (#4927).
            //
            // Cette vingtaine de lignes était le dernier des trois exemplaires que
            // `socialMediaGallery` a été écrit pour remplacer — la carte du fil a
            // été raccordée la veille, le détail ne l'était pas. Le brancher n'est
            // pas qu'un nettoyage : c'est ce qui apporte au détail la branche
            // SCÈNE, qui rejoue le canvas au lieu d'ouvrir son fond, et le
            // transport de l'index de scène que la mosaïque vient de câbler.
            //
            // Aucune légende ne change au passage : `Self.captionServings` était
            // déjà `SocialMediaCaption.serving(for:carrier:)`, mot pour mot, et le
            // site unique appelle la même.
            .socialMediaGallery(
                post: displayPost, isPresented: $showFullscreenGallery,
                startMediaId: fullscreenMediaId,
                startSceneIndex: detailSceneIndex,
                accentColor: accentColor,
                preferredContentLanguages: ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .post),
                zoomSourceID: MediaZoomLaw.id(.detail, fullscreenMediaId ?? Self.zoomedScene),
                zoomSurface: .detail
            )
            .commentMediaGallery(topLevel: viewModel.topLevelComments, replies: viewModel.repliesMap, post: displayPost)
            .audioFullscreenCover($audioFullscreen, accentColor: accentColor)
            .mediaSaveFlow(mediaSaveCoordinator, accentColor: accentColor)
            .modifier(MeeshySendSheet(sent: $sentPost, onSave: canSaveMedia ? { requestSaveMedia() } : nil))
            .modifier(QuoteComposerCover(quoted: $quotedPost, host: quoteHost))
    }
}

/// La feuille « Vues » du détail (#26973) : absente tant qu'aucun post n'est là.
private struct PostDetailViewersSheet: ViewModifier {
    let post: FeedPost?
    @Binding var isPresented: Bool
    let statusViewModel: StatusViewModel
    let onOpenProfile: (StoryViewerItem) -> Void

    func body(content: Content) -> some View {
        content.background {
            if let post {
                Color.clear.publicationViewersSheet(isPresented: $isPresented, post: post, moodLookup: {
                    (emoji: statusViewModel.statusForUser(userId: $0)?.moodEmoji, tapHandler: statusViewModel.moodTapHandler(for: $0))
                }, onOpenProfile: onOpenProfile)
            }
        }
    }
}

/// Le menu « … » du détail sur la publication d'un AUTRE : les gestes de la
/// modération quand ils s'offrent, puis « Signaler ».
struct PostDetailOthersMenuItems: View {
    let postId: String
    let post: FeedPost?
    let viewModel: PostDetailViewModel
    let onWithdrawn: () -> Void
    let showViewers: () -> Void

    var body: some View {
        if let post {
            PublicationDestructiveMenuItems(postId: postId, onDelete: nil, onRemove: ContentRemovalOffer.publication(for: post) { [viewModel, onWithdrawn] in
                if await viewModel.withdrawPost($0, $1) { onWithdrawn() }
            } changeAudience: { [viewModel] in
                await viewModel.changeAudience($0, $1)
            }, showViewers: showViewers)
        }
        Divider()
        Button(role: .destructive) {
            Task { await viewModel.reportPost(postId) }
        } label: {
            Label(String(localized: "feed.post.detail.report", defaultValue: "Signaler", bundle: .main), systemImage: "exclamationmark.triangle")
        }
    }
}
