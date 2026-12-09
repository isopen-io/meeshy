import SwiftUI
import MeeshySDK
import MeeshyUI

/// La feuille d'« Envoyer » (#14310) : l'écran de partage Meeshy unique, qui
/// crée le lien de l'utilisateur dès son ouverture. Présentée par la vue qui
/// porte le bouton, à une identité stable.
struct MeeshySendSheet: ViewModifier {
    @Binding var sent: SharedContentWrapper?
    var onOpenConversation: () -> Void = {}
    /// « Enregistrer » la vidéo, le son ou l'image du contenu (#21306) — `nil`
    /// quand le contenu n'a rien à enregistrer : la vue d'envoi ne le propose pas.
    /// Sans action de l'hôte, la publication que la fiche porte
    /// (`SharedContentWrapper.savedPost`) s'enregistre d'elle-même (#22723).
    var onSave: (() -> Void)? = nil
    @Environment(\.routerCommands) private var router
    /// Le flux d'enregistrement d'un fichier brut (réel de médias simple) ; une
    /// œuvre composée passe par l'anneau de `StoryPhotoSaveService`.
    @StateObject private var saver = MediaSaveCoordinator(exitGate: .open)

    func body(content: Content) -> some View {
        content.sheet(item: $sent) { wrapper in
            ShareSheetView(
                subject: wrapper.subject,
                actions: ShareSheetHostActions(onOpenConversation: { conversation in
                    onOpenConversation()
                    router.navigateToConversation(conversation)
                }, onSave: onSave ?? MeeshySendSave.action(for: wrapper, coordinator: saver)),
                onDismiss: { sent = nil }
            )
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
        }
        .mediaSaveFlow(saver)
    }
}

/// **« Enregistrer » dans la fiche Meeshy, partout où c'est possible** (#22723) :
/// la publication portée par la fiche s'enregistre par la MÊME loi que le bouton
/// de la carte (`PostSaveAction`) — une œuvre composée rendue avec son générique
/// de fin, le fichier d'un réel simple tel quel. `nil` quand rien ne s'enregistre :
/// la fiche ne propose alors pas l'action (loi 4).
@MainActor
enum MeeshySendSave {
    static func action(for wrapper: SharedContentWrapper, coordinator: MediaSaveCoordinator,
                       service: StoryPhotoSaveService = .shared) -> (() -> Void)? {
        guard let post = wrapper.savedPost,
              PostSaveAction.route(for: post, coordinator: coordinator) != .unavailable else { return nil }
        return { PostSaveAction.perform(post, coordinator: coordinator, service: service) }
    }
}

extension ShareSubject {
    /// La carte d'un post ou d'un réel du fil : son auteur s'y nomme par son
    /// NOM AFFICHÉ (`FeedPost.author`, repli pseudo), comme la story et
    /// Android (#14324) — le pseudo seul y partait.
    static func publication(_ post: FeedPost, isReel: Bool? = nil) -> ShareSubject {
        .publication(id: post.id, isReel: isReel ?? post.isReel, authorName: post.author, authorId: post.authorId,
                     type: isReel == nil ? PostType(rawValue: (post.type ?? "").uppercased()) : nil)
    }
}
