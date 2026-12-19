import Foundation

/// Ce que l'avatar du héros de la fiche ouvre (#24679) : sa photo de profil, ou ses stories.
public nonisolated enum ProfileHeroAvatarGesture: Hashable, Sendable {
    case photo
    case story

    /// L'entrée story reprend le libellé de l'avatar partout ailleurs : un même geste, un même mot.
    @MainActor public var label: String { label(in: .module) }

    nonisolated func label(in bundle: Bundle) -> String {
        switch self {
        case .photo:
            String(localized: "profile.avatar.menu.view_photo", defaultValue: "Voir la photo de profil", bundle: bundle)
        case .story:
            String(localized: "avatar.menu.view_story", defaultValue: "Voir la story", bundle: bundle)
        }
    }

    public var systemImage: String {
        switch self {
        case .photo: "person.crop.circle"
        case .story: "play.circle.fill"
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
        }
    }
}

/// **Le toucher et l'appui long de l'avatar du héros, en valeurs** (#24679). Toucher ouvre d'abord ce qui reste à voir
/// de ses stories ; la photo de profil ne s'ouvre au toucher qu'une fois ses stories vues. L'appui long offre la photo
/// puis ses stories, jamais « Voir le profil » : on y est déjà. Identité grisée : rien ne s'ouvre.
public nonisolated struct ProfileHeroAvatarGestures: Equatable, Sendable {
    public let tap: ProfileHeroAvatarGesture?
    public let menu: [ProfileHeroAvatarGesture]

    public static func resolve(hasPhoto: Bool, ring: StoryRingState, hasStoryAction: Bool,
                               isMuted: Bool) -> ProfileHeroAvatarGestures {
        guard !isMuted else { return ProfileHeroAvatarGestures(tap: nil, menu: []) }
        let offersStory = hasStoryAction && ring != .none
        let photo: ProfileHeroAvatarGesture? = hasPhoto ? .photo : nil
        let story: ProfileHeroAvatarGesture? = offersStory ? .story : nil
        let tap = offersStory && ring == .unread ? story : photo
        return ProfileHeroAvatarGestures(tap: tap, menu: [photo, story].compactMap { $0 })
    }
}
