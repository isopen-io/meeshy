import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// **Ce que l'app ouvre pour une personne depuis son avatar** (#24679, #24911) : ses stories, sa photo de profil, sa
/// fiche, la conversation directe avec elle. Le menu lui-même est la loi du SDK (`AvatarPersonMenuLaw`) : l'avatar
/// qui connaît sa personne (`personId`) le compose seul, depuis n'importe quelle surface.
///
/// « Écrire » et « Voir le profil » passent par les chemins que la fiche emploie déjà : `sendMessageToUser` ouvre la
/// directe existante ou la crée (`RootView.handleSendMessageToUser`), `openProfileSheet` monte la fiche à la racine.
@MainActor
enum PersonAvatarMenu {
    static let sendMessageNotification = Notification.Name("sendMessageToUser")
    static let openProfileNotification = Notification.Name("openProfileSheet")

    /// Les portes de l'app. `openStories` vient de la racine qui tient le lecteur de stories ; une cellule du fil,
    /// hôte à part, reçoit ses stories de la bulle elle-même.
    static func doors(openStories: (@MainActor (String) -> Void)?, center: NotificationCenter = .default,
                      viewerId: @escaping @MainActor () -> String? = { AuthManager.shared.currentUser?.id }) -> AvatarPersonDoors {
        let isViewer: @MainActor (String) -> Bool = { userId in viewerId() == userId }
        let openProfile: @MainActor (String, String) -> Void = { userId, name in
            center.post(name: openProfileNotification, object: ["userId": userId, "displayName": name])
        }
        let write: @MainActor (String) -> Void = { userId in center.post(name: sendMessageNotification, object: userId) }
        let viewPhoto: @MainActor (String, String, String) -> Void = { url, name, accentHex in
            guard let image = ProfileFullscreenImage.opening(url, fallbackText: name) else { return }
            PersonAvatarPhotoPresenter.present(image, accentHex: accentHex)
        }
        return AvatarPersonDoors(isViewer: isViewer, openStories: openStories, openProfile: openProfile,
                                 write: write, viewPhoto: viewPhoto)
    }

    /// Les portes des hôtes qu'aucune racine ne traverse (cellules du fil) : tout sauf les stories.
    static let withoutStories = doors(openStories: nil)

    /// L'avatar d'une bulle réclame l'appui long dès qu'il offre un menu : une personne connue en a toujours un
    /// (au moins « Écrire » ou « Voir le profil ») ; sans elle, seules les actions de l'hôte comptent.
    static func claimsLongPress(personId: String?, hasProfile: Bool, hasStory: Bool) -> Bool {
        !(personId ?? "").isEmpty || hasProfile || hasStory
    }

    /// Un identifiant de compte servi, vide compris : rien n'est connu de personne sans lui.
    nonisolated static func account(_ userId: String?) -> String? {
        guard let userId, !userId.isEmpty else { return nil }
        return userId
    }

    /// Le lecteur de stories d'une personne, toutes ses stories, déjà vues comprises : il commence à la première
    /// non vue quand il en reste une.
    static func storyRequest(for userId: String) -> StoryViewerRequest {
        StoryViewerRequest(id: userId, startAtFirstUnviewed: true, singleGroup: true)
    }
}

extension MeeshyMessage {
    /// Le compte de l'auteur, pour le menu de la personne ; `nil` : un visiteur sans compte.
    var senderPersonId: String? { senderIsAnonymous || !senderHasAccount ? nil : PersonAvatarMenu.account(senderUserId) }
}

extension PaginatedParticipant {
    /// Le compte d'un membre, pour le menu de la personne ; `nil` : un visiteur sans compte.
    var personId: String? { isAnonymous ? nil : PersonAvatarMenu.account(userId) }
}

extension APIParticipant {
    /// Le compte d'un membre, pour le menu de la personne ; `nil` : un visiteur sans compte ou un robot.
    var personId: String? { type == nil || type == .user ? PersonAvatarMenu.account(userId) : nil }
}

/// Les portes de la racine, créées UNE fois par racine : une classe gardée en `@State`, que les avatars comparent par
/// identité, sans se réévaluer à chaque passe de la racine.
struct PersonAvatarDoorsEnvironment: ViewModifier {
    @State private var doors: AvatarPersonDoors

    init(storyViewer: StoryViewerCoordinator) {
        _doors = State(initialValue: PersonAvatarMenu.doors(openStories: { [weak storyViewer] userId in
            storyViewer?.present(PersonAvatarMenu.storyRequest(for: userId))
        }))
    }

    func body(content: Content) -> some View {
        content.environment(\.avatarPersonDoors, doors)
    }
}

/// Le relais du fil : une cellule `UIHostingConfiguration` ne reçoit pas l'environnement de la racine. Elle reçoit
/// ici les cercles, les portes de l'app, et la conversation directe ouverte, où l'avatar du pair n'offre pas « Écrire ».
struct AvatarPersonRelay: ViewModifier {
    let levels: AvatarCircleLevels
    let conversation: MeeshyConversation?

    func body(content: Content) -> some View {
        content
            .modifier(AvatarCircleRelay(levels: levels))
            .environment(\.avatarPersonDoors, PersonAvatarMenu.withoutStories)
            .avatarPersonIn(conversation: conversation)
    }
}

/// Présente la photo de profil d'une personne par-dessus ce qui est DÉJÀ présenté :
/// le fil vit dans des cellules UIKit, où une présentation SwiftUI posée à la racine
/// ne s'ouvrirait pas sous une feuille.
@MainActor
enum PersonAvatarPhotoPresenter {
    static func present(_ image: ProfileFullscreenImage, accentHex: String) {
        guard let window = DeviceLayout.activeWindow, let root = window.rootViewController else { return }
        let host = sequence(first: root, next: \.presentedViewController).reduce(root) { _, next in next }
        guard !(host is PersonAvatarPhotoHostingController) else { return }
        let viewer = PersonAvatarPhotoHostingController(rootView: viewerView(image, accentHex: accentHex, onClose: nil))
        viewer.rootView = viewerView(image, accentHex: accentHex) { [weak viewer] in
            viewer?.dismiss(animated: !UIAccessibility.isReduceMotionEnabled)
        }
        viewer.overrideUserInterfaceStyle = window.overrideUserInterfaceStyle
        viewer.modalPresentationStyle = .overFullScreen
        viewer.view.backgroundColor = .clear
        host.present(viewer, animated: !UIAccessibility.isReduceMotionEnabled)
    }

    private static func viewerView(_ image: ProfileFullscreenImage, accentHex: String,
                                   onClose: (() -> Void)?) -> FullscreenImageView {
        FullscreenImageView(imageURL: image.url, fallbackText: image.fallbackText, accentColor: accentHex, onClose: onClose)
    }
}

/// L'hôte UIKit de la photo : un type à lui, pour qu'un second appui ne l'empile pas.
final class PersonAvatarPhotoHostingController: UIHostingController<FullscreenImageView> {
    nonisolated deinit {}
}
