import SwiftUI
import MeeshySDK

// MARK: - Les entrées

/// Une entrée de l'appui long sur l'avatar d'une personne (#24911), dans l'ordre où le menu les offre.
public nonisolated enum AvatarPersonDoor: Hashable, Sendable, CaseIterable {
    case stories
    case photo
    case profile
    case write

    /// Chaque entrée reprend le mot que l'avatar et la fiche emploient déjà : un même geste, un même mot.
    nonisolated var labelKey: String {
        switch self {
        case .stories: "avatar.menu.view_story"
        case .photo: "profile.avatar.menu.view_photo"
        case .profile: "avatar.menu.view_profile"
        case .write: "profile.relation.action.write"
        }
    }

    @MainActor public var label: String {
        switch self {
        case .stories: String(localized: "avatar.menu.view_story", defaultValue: "Voir la story", bundle: .module)
        case .photo:
            String(localized: "profile.avatar.menu.view_photo", defaultValue: "Voir la photo de profil", bundle: .module)
        case .profile: String(localized: "avatar.menu.view_profile", defaultValue: "Voir le profil", bundle: .module)
        case .write: String(localized: "profile.relation.action.write", defaultValue: "Écrire", bundle: .module)
        }
    }

    public var systemImage: String {
        switch self {
        case .stories: "play.circle.fill"
        case .photo: "person.crop.circle"
        case .profile: "person.fill"
        case .write: "bubble.left.fill"
        }
    }
}

// MARK: - La loi

/// Ce que l'on sait de la personne et de l'écran au moment de l'appui long.
public nonisolated struct AvatarPersonContext: Equatable, Sendable {
    public let isDirectConversationWithThem: Bool
    public let isTheirProfileShown: Bool
    public let isViewer: Bool
    public let hasStories: Bool
    public let hasPhoto: Bool

    public init(isDirectConversationWithThem: Bool, isTheirProfileShown: Bool, isViewer: Bool,
                hasStories: Bool, hasPhoto: Bool) {
        self.isDirectConversationWithThem = isDirectConversationWithThem
        self.isTheirProfileShown = isTheirProfileShown
        self.isViewer = isViewer
        self.hasStories = hasStories
        self.hasPhoto = hasPhoto
    }
}

/// **Le menu et le toucher de l'avatar d'une personne, en valeurs** (#24911). Une entrée sans objet est absente,
/// jamais grisée : pas de story, pas de photo. « Écrire » se tait dans la conversation directe avec elle, et pour
/// soi ; « Voir le profil » se tait quand sa fiche est déjà à l'écran.
public nonisolated enum AvatarPersonMenuLaw {
    public static func doors(for context: AvatarPersonContext) -> [AvatarPersonDoor] {
        AvatarPersonDoor.allCases.filter { offers($0, in: context) }
    }

    /// Le toucher ouvre ses stories tant qu'une reste à voir ; sinon il garde ce que l'hôte lui a confié.
    public static func tapDoor(ring: StoryRingState) -> AvatarPersonDoor? {
        ring == .unread ? .stories : nil
    }

    private static func offers(_ door: AvatarPersonDoor, in context: AvatarPersonContext) -> Bool {
        switch door {
        case .stories: context.hasStories
        case .photo: context.hasPhoto
        case .profile: !context.isTheirProfileShown
        case .write: !context.isDirectConversationWithThem && !context.isViewer
        }
    }
}

// MARK: - Le contexte de l'écran

/// Ce que l'écran montre déjà d'une personne : la conversation directe ouverte avec elle, sa fiche affichée. Il
/// voyage par l'environnement : une conversation ou une fiche le déclare une fois, et tous les avatars en dessous,
/// feuilles comprises, le lisent.
public nonisolated struct AvatarPersonScene: Equatable, Sendable {
    public private(set) var directConversationPartnerId: String?
    public private(set) var displayedProfileUserId: String?

    public static let none = AvatarPersonScene()

    public func inDirectConversation(with userId: String?) -> AvatarPersonScene {
        var scene = self
        scene.directConversationPartnerId = Self.meaningful(userId)
        return scene
    }

    public func showingProfile(of userId: String?) -> AvatarPersonScene {
        var scene = self
        scene.displayedProfileUserId = Self.meaningful(userId)
        return scene
    }

    public func context(for personId: String, isViewer: Bool, hasStories: Bool, hasPhoto: Bool) -> AvatarPersonContext {
        let person = Self.meaningful(personId)
        return AvatarPersonContext(
            isDirectConversationWithThem: person != nil && person == directConversationPartnerId,
            isTheirProfileShown: person != nil && person == displayedProfileUserId,
            isViewer: isViewer, hasStories: hasStories, hasPhoto: hasPhoto
        )
    }

    /// Le pair d'une conversation, seulement si elle est directe : dans un groupe, écrire à quelqu'un ouvre une autre
    /// conversation.
    public static func partner(type: MeeshyConversation.ConversationType?, participantUserId: String?) -> String? {
        type == .direct ? meaningful(participantUserId) : nil
    }

    private static func meaningful(_ id: String?) -> String? {
        guard let id, !id.isEmpty else { return nil }
        return id
    }
}

private struct AvatarPersonSceneKey: EnvironmentKey {
    static let defaultValue = AvatarPersonScene.none
}

public extension EnvironmentValues {
    /// Ce que l'écran montre déjà ; vide par défaut : toutes les entrées s'offrent.
    var avatarPersonScene: AvatarPersonScene {
        get { self[AvatarPersonSceneKey.self] }
        set { self[AvatarPersonSceneKey.self] = newValue }
    }
}

public extension View {
    /// La conversation directe ouverte avec cette personne : ses avatars n'offrent plus « Écrire ».
    func avatarPersonInDirectConversation(with userId: String?) -> some View {
        transformEnvironment(\.avatarPersonScene) { $0 = $0.inDirectConversation(with: userId) }
    }

    /// La conversation ouverte : directe, son pair n'offre plus « Écrire » ; à plusieurs, rien ne change.
    func avatarPersonIn(conversation: MeeshyConversation?) -> some View {
        avatarPersonInDirectConversation(with: AvatarPersonScene.partner(type: conversation?.type,
                                                                         participantUserId: conversation?.participantUserId))
    }

    /// La fiche de cette personne est à l'écran : ses avatars n'offrent plus « Voir le profil ».
    func avatarPersonShowingProfile(of userId: String?) -> some View {
        transformEnvironment(\.avatarPersonScene) { $0 = $0.showingProfile(of: userId) }
    }
}

// MARK: - Les portes de l'app

/// Ce que l'app sait ouvrir pour une personne. Le SDK ne sait ni présenter une story, ni une fiche, ni une
/// conversation : l'app remet ses portes par l'environnement, et une porte absente retire son entrée. Une classe :
/// l'app la crée une fois par racine, et tous les avatars qui la lisent ne se réévaluent pas à chaque passe de la
/// racine.
public final class AvatarPersonDoors {
    public let isViewer: @MainActor (_ userId: String) -> Bool
    public let openStories: (@MainActor (_ userId: String) -> Void)?
    public let openProfile: (@MainActor (_ userId: String, _ name: String) -> Void)?
    public let write: (@MainActor (_ userId: String) -> Void)?
    public let viewPhoto: (@MainActor (_ url: String, _ name: String, _ accentHex: String) -> Void)?

    public init(isViewer: @escaping @MainActor (_ userId: String) -> Bool,
                openStories: (@MainActor (_ userId: String) -> Void)?,
                openProfile: (@MainActor (_ userId: String, _ name: String) -> Void)?,
                write: (@MainActor (_ userId: String) -> Void)?,
                viewPhoto: (@MainActor (_ url: String, _ name: String, _ accentHex: String) -> Void)?) {
        self.isViewer = isViewer
        self.openStories = openStories
        self.openProfile = openProfile
        self.write = write
        self.viewPhoto = viewPhoto
    }

    nonisolated deinit {}
}

private struct AvatarPersonDoorsKey: EnvironmentKey {
    static let defaultValue: AvatarPersonDoors? = nil
}

public extension EnvironmentValues {
    /// Les portes de l'app ; `nil` par défaut : l'avatar n'offre que ce que son hôte lui confie.
    var avatarPersonDoors: AvatarPersonDoors? {
        get { self[AvatarPersonDoorsKey.self] }
        set { self[AvatarPersonDoorsKey.self] = newValue }
    }
}

// MARK: - Ce qu'un avatar en fait

/// Le toucher et le menu d'un avatar qui connaît sa personne, composés depuis la loi, l'écran et les portes. Une
/// action que l'hôte confie l'emporte sur la porte de l'app : l'hôte sait mieux où il est.
struct AvatarPersonGestures {
    let personId: String?
    let name: String
    let accentHex: String
    let avatarURL: String?
    let storyState: StoryRingState
    let drawnRing: StoryRingState
    let scene: AvatarPersonScene
    let doors: AvatarPersonDoors?
    let onViewStory: (() -> Void)?
    let onViewProfile: (() -> Void)?

    private var person: String? {
        guard let personId, !personId.isEmpty else { return nil }
        return personId
    }

    var knowsPerson: Bool { person != nil }

    var storyOpener: (() -> Void)? {
        if let onViewStory { return onViewStory }
        guard let person, let open = doors?.openStories else { return nil }
        return { open(person) }
    }

    /// Le toucher : la story non vue d'abord, partout où l'anneau est dessiné.
    var tapStory: (() -> Void)? {
        if storyState == .unread, let onViewStory { return onViewStory }
        guard AvatarPersonMenuLaw.tapDoor(ring: drawnRing) == .stories else { return nil }
        return storyOpener
    }

    /// Le menu de la loi ; vide quand l'avatar ne sait pas qui il montre.
    var menuItems: [AvatarContextMenuItem] {
        guard let person else { return [] }
        let context = scene.context(for: person, isViewer: doors?.isViewer(person) ?? false,
                                    hasStories: storyState != .none && storyOpener != nil,
                                    hasPhoto: action(for: .photo) != nil)
        return AvatarPersonMenuLaw.doors(for: context).compactMap { door in
            action(for: door).map { AvatarContextMenuItem(label: door.label, icon: door.systemImage, action: $0) }
        }
    }

    func action(for door: AvatarPersonDoor) -> (() -> Void)? {
        switch door {
        case .stories: return storyOpener
        case .photo: return photoOpener
        case .profile: return onViewProfile ?? person.flatMap { id in doors?.openProfile.map { open in { open(id, name) } } }
        case .write: return person.flatMap { id in doors?.write.map { write in { write(id) } } }
        }
    }

    private var photoOpener: (() -> Void)? {
        guard let url = avatarURL?.trimmingCharacters(in: .whitespacesAndNewlines), !url.isEmpty,
              let view = doors?.viewPhoto else { return nil }
        let name = name
        let accentHex = accentHex
        return { view(url, name, accentHex) }
    }
}

// MARK: - Un hôte qui compose son menu lui-même

/// Remet le contexte de l'écran à un hôte qui compose son propre menu d'avatar — le héros de la fiche, qui ouvre sa
/// photo et ses stories par la fiche elle-même — pour qu'il suive la même loi.
public struct AvatarPersonSceneReader<Content: View>: View {
    @Environment(\.avatarPersonScene) private var scene
    private let content: (AvatarPersonScene) -> Content

    public init(@ViewBuilder content: @escaping (AvatarPersonScene) -> Content) {
        self.content = content
    }

    public var body: some View {
        content(scene)
    }
}
