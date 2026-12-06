import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le visage d'une personne sur la carte unifiée, en valeurs : de quoi peindre son avatar COMPLET et le dire.
struct UnifiedMapPersonFace: Equatable {
    let name: String
    var avatarURL: String? = nil
    var storyState: StoryRingState = .none
    /// Le décor de profil servi avec la personne ; `nil` tant qu'aucune source ne le sert pour elle.
    var ring: ServedProfileDecorItem? = nil
    var presence: PresenceState? = nil
    /// Ce que VoiceOver dit d'elle : la phrase de sa fiche, ou son nom.
    var spoken: String = ""

    /// Les visages des personnes localisées et de celles dont le partage vient de finir. Le contour de story et le
    /// décor viennent de l'hôte, qui sait où ils sont servis.
    static func faces(pins: [SharedLocationPin], ended: [SharedLocationEndedPin], spoken: [String: String],
                      storyState: (String) -> StoryRingState,
                      ring: (String) -> ServedProfileDecorItem?) -> [String: UnifiedMapPersonFace] {
        let finished = ended.map { person in
            (person.id, UnifiedMapPersonFace(name: person.name, avatarURL: person.avatarURL,
                                             spoken: UnifiedMapPeopleCopy.railEnded(name: person.name)))
        }
        let located = pins.map { pin in
            (pin.id, UnifiedMapPersonFace(name: pin.name, avatarURL: pin.avatarURL, storyState: storyState(pin.id),
                                          ring: ring(pin.id), presence: pin.presence, spoken: spoken[pin.id] ?? pin.name))
        }
        return Dictionary(finished + located, uniquingKeysWith: { _, sharing in sharing })
    }

    /// Les visages des personnes qui me voient : celui de la carte quand elle y est, sinon celui de l'annuaire de mes
    /// cercles — son décor servi, sa présence connue, son contour de story (#21560).
    static func viewerFaces(ids: [String], directory: [String: CirclePerson], onMap: [String: UnifiedMapPersonFace],
                            storyState: (String) -> StoryRingState,
                            presence: (String) -> PresenceState?) -> [String: UnifiedMapPersonFace] {
        Dictionary(ids.compactMap { id -> (String, UnifiedMapPersonFace)? in
            if let face = onMap[id] { return (id, face) }
            guard let person = directory[id] else { return nil }
            return (id, UnifiedMapPersonFace(name: person.name, avatarURL: person.avatarURL, storyState: storyState(id),
                                             ring: person.ring, presence: presence(id), spoken: person.name))
        }, uniquingKeysWith: { first, _ in first })
    }
}

/// L'AVATAR COMPLET D'UNE PERSONNE (#21325, loi 4 de la planche) : `MeeshyAvatar` et rien d'autre — contour de story,
/// décor servi, présence, pastille de cercle — puis ce qu'elle vit (`PeerLiveOverlays`). Il n'ouvre la story que là où
/// l'hôte le demande (la fiche) : dans le rail, le toucher choisit la personne.
struct UnifiedMapPersonAvatar: View {
    let userId: String
    let face: UnifiedMapPersonFace
    let size: CGFloat
    var showsLife = false
    var onViewStory: (() -> Void)? = nil

    @Environment(\.meeshyMoodEmojiResolver) private var mood

    var body: some View {
        MeeshyAvatar(name: face.name, context: .custom(size),
                     accentColor: DynamicColorGenerator.colorForName(face.name), avatarURL: face.avatarURL,
                     storyState: face.storyState, moodEmoji: mood?(userId), presenceState: face.presence,
                     ring: face.ring,
                     circleUserId: userId, onTap: face.storyState == .none ? nil : onViewStory)
            .modifier(PeerLiveOverlays(userId: showsLife ? userId : nil, avatarSize: size))
    }
}
