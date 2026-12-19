import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// **Ce que l'appui long sur l'avatar d'une personne offre** (#24679) : sa photo
/// de profil, ses stories, son profil, dans cet ordre, et rien de ce qui ne
/// s'ouvrirait pas. Une porte remise à `nil` est absente, jamais grisée : la
/// photo sans image servie, la story sans story, le profil quand on y est déjà.
///
/// Les libellés de la story et du profil sont ceux des entrées que `MeeshyAvatar`
/// pose lui-même quand l'hôte lui remet `onViewStory` ou `onViewProfile` : il
/// déduplique par libellé rendu, une entrée ne paraît donc jamais deux fois.
enum PersonAvatarMenu {
    static let viewPhotoKey = "avatar.menu.viewPhoto"

    static var viewPhotoLabel: String {
        String(localized: "avatar.menu.viewPhoto", defaultValue: "Voir la photo de profil", bundle: .main)
    }

    static var viewStoryLabel: String {
        String(localized: "bubble.avatar.viewStory", defaultValue: "Voir la story", bundle: .main)
    }

    static var viewProfileLabel: String {
        String(localized: "bubble.avatar.viewProfile", defaultValue: "Voir le profil", bundle: .main)
    }

    static func items(viewPhoto: (() -> Void)?, viewStory: (() -> Void)?,
                      viewProfile: (() -> Void)?) -> [AvatarContextMenuItem] {
        let doors: [(String, String, (() -> Void)?)] = [
            (viewPhotoLabel, "photo.fill", viewPhoto),
            (viewStoryLabel, "play.circle.fill", viewStory),
            (viewProfileLabel, "person.circle", viewProfile),
        ]
        return doors.compactMap { label, icon, action in
            action.map { AvatarContextMenuItem(label: label, icon: icon, action: $0) }
        }
    }

    /// Ouvre la photo de profil en plein écran, `nil` quand aucune image n'est servie :
    /// un plein écran d'initiales n'est pas une photo.
    static func photoOpener(url: String?, name: String, accentHex: String) -> (() -> Void)? {
        guard let image = ProfileFullscreenImage.opening(url, fallbackText: name) else { return nil }
        return { PersonAvatarPhotoPresenter.present(image, accentHex: accentHex) }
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
