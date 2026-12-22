import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le détail d'un post, présenté en FEUILLE par la racine iPhone (#16676).
///
/// `Router.push(.postDetail)` pose `presentedPost` au lieu d'empiler un écran :
/// le fil, la liste ou le réel restent dessous, et la feuille se referme par
/// son ✕ ou d'un glissé vers le bas (détentes système, progressives et
/// annulables). Une feuille crée un environnement neuf : les objets que lit le
/// détail y sont réinjectés, comme pour l'aperçu de conversation.
struct PostDetailSheetHost: ViewModifier {
    @ObservedObject var router: Router
    let storyViewModel: StoryViewModel
    let statusViewModel: StatusViewModel
    let conversationViewModel: ConversationListViewModel
    let storyViewerCoordinator: StoryViewerCoordinator
    /// L'espace de noms des cartes du fil (#25934) : cet hôte est posé hors de l'environnement qui le porte.
    var zoomNamespace: Namespace.ID? = nil

    @StateObject private var zoom = MediaZoomFocusBox()
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    /// La cible de la feuille pendant son départ : `presentedPost` est déjà nul, et la feuille qui descend
    /// garde son contenu au lieu de se vider.
    @State private var leavingPost: PostDetailSheetTarget?

    /// La feuille ne dépend que de sa PRÉSENCE : une autre cible remplace son contenu sur place (#24213),
    /// au lieu que `sheet(item:)` la referme puis la rouvre.
    private var isPresented: Binding<Bool> {
        Binding(get: { router.presentedPost != nil }, set: { if !$0 { router.presentedPost = nil } })
    }

    func body(content: Content) -> some View {
        content
            .adaptiveOnChange(of: router.presentedPost) { _, post in
                if let post {
                    leavingPost = post
                    zoom.focus.show(post.postId)
                }
            }
            .sheet(isPresented: isPresented, onDismiss: settle) {
                // Le `Group` garde son identité quand un autre post prend la place : la feuille reste.
                Group {
                    if let post = router.presentedPost ?? leavingPost {
                        sheetContent(post)
                    }
                }
                .modifier(ZoomArrival(opening: cardOfOpening, target: nil, namespace: zoomNamespace,
                                      focus: zoom.focus, fades: false, isLeaving: false))
            }
            .onAppear(perform: aimAtCards)
    }

    private func settle() {
        leavingPost = nil
        aimAtCards()
    }

    /// Le post montré se referme sur SA carte ; un autre post, sur aucune.
    private func aimAtCards() {
        zoom.focus.begin(surface: .publication, in: zoomNamespace, sharesLot: { _ in false })
    }

    /// La carte d'où la feuille grandit, si elle est à l'écran.
    private var cardOfOpening: String? {
        MediaZoomLaw.opening(
            from: router.presentedPost.map { MediaZoomLaw.id(.publication, $0.postId) },
            isOnScreen: { MediaZoomAnchors.shared.isOnScreen($0, in: zoomNamespace) },
            reduceMotion: MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
        )
    }

    private func sheetContent(_ post: PostDetailSheetTarget) -> some View {
        PostDetailView(
            postId: post.postId,
            initialPost: post.initialPost,
            showComments: post.showComments,
            targetCommentId: post.commentId,
            targetParentCommentId: post.parentCommentId
        )
        .id(post.id)
        .modifier(MeeshyRouterInjection(router: router))
        .environmentObject(storyViewModel)
        .environmentObject(statusViewModel)
        .meeshyConversationList(conversationViewModel)
        .environmentObject(storyViewerCoordinator)
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
    }
}
