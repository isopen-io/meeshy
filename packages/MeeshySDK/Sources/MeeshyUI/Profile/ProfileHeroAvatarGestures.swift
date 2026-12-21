import Foundation

/// Ce que l'avatar du héros de la fiche ouvre (#24679, #24911) : sa photo de profil, ses stories, la conversation.
public nonisolated enum ProfileHeroAvatarGesture: Hashable, Sendable {
    case photo
    case story
    case write

    /// L'entrée story reprend le libellé de l'avatar partout ailleurs : un même geste, un même mot.
    @MainActor public var label: String { label(in: .module) }

    nonisolated func label(in bundle: Bundle) -> String {
        switch self {
        case .photo:
            String(localized: "profile.avatar.menu.view_photo", defaultValue: "Voir la photo de profil", bundle: bundle)
        case .story:
            String(localized: "avatar.menu.view_story", defaultValue: "Voir la story", bundle: bundle)
        case .write:
            String(localized: "profile.relation.action.write", defaultValue: "Écrire", bundle: bundle)
        }
    }

    public var systemImage: String {
        switch self {
        case .photo: "person.crop.circle"
        case .story: "play.circle.fill"
        case .write: AvatarPersonDoor.write.systemImage
        }
    }

    /// Ce que VoiceOver annonce de l'action par défaut de l'avatar.
    @MainActor public var hint: String { hint(in: .module) }

    nonisolated func hint(in bundle: Bundle) -> String {
        switch self {
        case .photo:
            String(localized: "profile.avatar.viewFullscreen.a11y", defaultValue: "Ouvre la photo en plein écran",
                   bundle: bundle)
        case .story: String(localized: "profile.avatar.viewStory.a11y", defaultValue: "Ouvre sa story", bundle: bundle)
        case .write: label(in: bundle)
        }
    }
}

/// **Le toucher et l'appui long de l'avatar du héros, en valeurs** (#24679). Toucher ouvre d'abord ce qui reste à voir
/// de ses stories ; la photo de profil ne s'ouvre au toucher qu'une fois ses stories vues. L'appui long suit la loi de
/// tous les avatars (`AvatarPersonMenuLaw`, #24911) : ses stories, sa photo, écrire — jamais « Voir le profil », on y
/// est déjà, ni « Écrire » depuis la conversation directe avec elle. Identité grisée : rien ne s'ouvre.
public nonisolated struct ProfileHeroAvatarGestures: Equatable, Sendable {
    public let tap: ProfileHeroAvatarGesture?
    public let menu: [ProfileHeroAvatarGesture]

    public static func resolve(hasPhoto: Bool, ring: StoryRingState, hasStoryAction: Bool, isMuted: Bool,
                               canWrite: Bool = false, scene: AvatarPersonScene = .none,
                               userId: String? = nil) -> ProfileHeroAvatarGestures {
        guard !isMuted else { return ProfileHeroAvatarGestures(tap: nil, menu: []) }
        let offersStory = hasStoryAction && ring != .none
        // Sans porte d'écriture (soi, blocage, fiche sans compte), la loi se lit comme pour son propre avatar.
        let context = scene.showingProfile(of: userId ?? "")
            .context(for: userId ?? "", isViewer: !canWrite, hasStories: offersStory, hasPhoto: hasPhoto)
        let menu = AvatarPersonMenuLaw.doors(for: context).compactMap(gesture(for:))
        let tap: ProfileHeroAvatarGesture? = offersStory && ring == .unread ? .story : (hasPhoto ? .photo : nil)
        return ProfileHeroAvatarGestures(tap: tap, menu: menu)
    }

    /// Sur sa fiche, « Voir le profil » n'a pas d'objet : la loi le retire, la fiche n'en a pas de geste.
    private static func gesture(for door: AvatarPersonDoor) -> ProfileHeroAvatarGesture? {
        switch door {
        case .stories: .story
        case .photo: .photo
        case .write: .write
        case .profile: nil
        }
    }
}
