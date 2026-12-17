import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// La position qu'une personne me SERT : un partage en cours (position d'office entre Sangs comprise), sinon la
/// dernière position connue d'un « Tu es où ? ».
enum PersonWhereSpot: Equatable {
    case live(SharedLocationPin)
    case known(LocationKnownPosition)

    var updatedAt: Date {
        switch self {
        case .live(let pin): pin.updatedAt
        case .known(let known): known.at
        }
    }
}

/// « À pied depuis 3 min » et son glyphe : le mode de déplacement tel qu'il m'est servi, prêt à dire.
struct PersonWhereMotionLine: Equatable {
    let text: String
    let systemImage: String
}

/// LA LOI DE LA MINI-CARTE D'UNE PERSONNE (#23520) : rien sans position servie, jamais un état vide ni grisé. Le mode
/// de déplacement ne se dit que s'il est servi — l'accord par personne d'abord (`MotionState`, non expiré), sinon le
/// mouvement porté par la position fraîche, immobile exclu. Rien n'est plus fin que ce que la passerelle sert.
struct PersonWhereContent: Equatable {
    let spot: PersonWhereSpot
    let motion: PersonWhereMotionLine?
    let stamp: ProfileWhereStamp?

    static func resolve(pin: SharedLocationPin?, known: LocationKnownPosition?, motion: MotionState?,
                        now: Date) -> PersonWhereContent? {
        let spot: PersonWhereSpot
        if let pin {
            spot = .live(pin)
        } else if let known {
            spot = .known(known)
        } else {
            return nil
        }
        return PersonWhereContent(spot: spot, motion: accorded(motion, now: now) ?? carried(by: pin, now: now),
                                  stamp: ProfileWhereStamp.of(spot.updatedAt, now: now))
    }

    private static func accorded(_ state: MotionState?, now: Date) -> PersonWhereMotionLine? {
        MotionDisplay.visible(state, at: now).map {
            PersonWhereMotionLine(text: MotionWording.headline($0, now: now), systemImage: MotionWording.iconName(for: $0.mode))
        }
    }

    private static func carried(by pin: SharedLocationPin?, now: Date) -> PersonWhereMotionLine? {
        guard let motion = LocationMotionGlyph.drawn(pin?.shownMotion(now: now)),
              let symbol = LocationMotionGlyph.symbol(for: motion) else { return nil }
        return PersonWhereMotionLine(text: LocationMotionGlyph.label(for: motion), systemImage: symbol)
    }

    /// VoiceOver : « Léo, À pied depuis 3 min, Alfama, dernière position connue · il y a 3 min » — le nom une seule fois
    /// quand aucun lieu n'est nommé.
    static func spokenLabel(name: String?, title: String, caption: String, motion: PersonWhereMotionLine?) -> String {
        [name.flatMap { $0 == title || $0.isEmpty ? nil : $0 }, motion?.text, title, caption]
            .compactMap { $0 }
            .joined(separator: ", ")
    }
}

/// LA MINI-CARTE D'UNE PERSONNE (#23520) : le bloc héros de la fiche (`ProfileWhereHero`) posé sur la position servie
/// — la miniature et son flou pour un partage en cours, l'épingle pointillée pour une dernière position connue —, le
/// lieu, l'âge de la position et, s'il est servi, le mode de déplacement. Un toucher ouvre la carte de la personne.
/// Partagée par « En direct » de la Vitrine et « Notre lien ».
struct PersonWhereMiniMap: View {
    let content: PersonWhereContent
    let displayName: String
    var avatarURL: String?
    let place: String?
    let now: Date
    let onTap: () -> Void

    var body: some View {
        ProfileWhereHero(title: place ?? displayName, stamp: content.stamp, now: now, onTap: onTap,
                         motion: content.motion, spokenName: displayName) {
            switch content.spot {
            case .live(let pin):
                ProfileWhereMiniature(pin: pin, height: ProfileWhereHero<EmptyView>.height)
            case .known(let known):
                FriendPreviewKnownMap(pin: LocationKnownPin(id: known.userId, name: displayName, avatarURL: avatarURL,
                                                            latitude: known.latitude, longitude: known.longitude,
                                                            at: known.at),
                                      me: nil, height: ProfileWhereHero<EmptyView>.height)
            }
        }
    }
}

/// CE QUE LA MINI-CARTE LIT, cache d'abord (#23520) : la position partagée (le magasin des positions), la dernière
/// position connue et le mode de déplacement servis — chacun peint tout de suite depuis son magasin, puis suivi.
@MainActor
final class PersonWhereFeed: ObservableObject {
    @Published private(set) var pin: SharedLocationPin?
    @Published private(set) var known: LocationKnownPosition?
    @Published private(set) var motion: MotionState?

    private let locations = SharedLocationsMapViewModel()
    private var cancellables = Set<AnyCancellable>()

    nonisolated deinit {}

    func content(now: Date) -> PersonWhereContent? {
        PersonWhereContent.resolve(pin: pin, known: known, motion: motion, now: now)
    }

    /// Suit une personne : les magasins se lisent aussitôt, puis le rattrapage des positions fait foi.
    func follow(_ userId: String) async {
        cancellables = []
        locations.$pins
            .map { pins in pins.first { $0.id == userId } }
            .removeDuplicates()
            .sink { [weak self] pin in self?.pin = pin }
            .store(in: &cancellables)
        FriendPreviewKnownMap.known(of: userId)
            .sink { [weak self] known in self?.known = known }
            .store(in: &cancellables)
        MotionLiveState.stream(of: userId)
            .sink { [weak self] motion in self?.motion = motion }
            .store(in: &cancellables)
        await locations.appeared()
    }
}
