import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le visage d'une personne sur la carte unifiée, en valeurs : de quoi peindre son avatar COMPLET et le dire.
struct UnifiedMapPersonFace: Equatable {
    let name: String
    var avatarURL: String? = nil
    var storyState: StoryRingState = .none
    /// Le décor de profil servi avec la personne (l'annuaire des cercles) ; `nil` : aucun.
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

    /// Les visages des amis dont je ne connais que la dernière position (#24949) : VoiceOver dit depuis quand.
    static func known(_ pins: [LocationKnownPin], now: Date) -> [String: UnifiedMapPersonFace] {
        Dictionary(pins.map { pin in
            (pin.id, UnifiedMapPersonFace(
                name: pin.name, avatarURL: pin.avatarURL, ring: pin.ring,
                spoken: LocationKnownWording.spoken(name: pin.name, age: LocationKnownAge.text(since: pin.at, now: now))))
        }, uniquingKeysWith: { first, _ in first })
    }

    /// Le contour de story d'une personne (#21406) : celui que l'hôte sert quand il en sert un, sinon celui du rail de
    /// stories de l'application. Aucune porte n'a à le connaître pour qu'il paraisse.
    static func storyState(given: @escaping (String) -> StoryRingState,
                           tray: ((String) -> StoryRingState)?) -> (String) -> StoryRingState {
        { id in
            let served = given(id)
            guard served == .none, let tray else { return served }
            return tray(id)
        }
    }

    /// Le décor servi avec chaque épingle, tel que l'annuaire l'a relayé (#21406).
    /// Mon visage sur toute carte (#24950) : ma photo, mon nom et le décor que je porte.
    static func mine(_ user: MeeshyUser?, storyState: StoryRingState = .none) -> UnifiedMapPersonFace? {
        guard let user else { return nil }
        return UnifiedMapPersonFace(name: user.displayName ?? user.username, avatarURL: user.avatar,
                                    storyState: storyState, ring: user.profileDecor?.avatarRing)
    }

    static func servedRing(of pins: [SharedLocationPin]) -> (String) -> ServedProfileDecorItem? {
        let rings = Dictionary(pins.compactMap { pin in pin.ring.map { (pin.id, $0) } },
                               uniquingKeysWith: { first, _ in first })
        return { rings[$0] }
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
            .modifier(PeerLiveOverlays(userId: showsLife ? userId : nil, avatarSize: size, ring: face.ring))
    }
}
