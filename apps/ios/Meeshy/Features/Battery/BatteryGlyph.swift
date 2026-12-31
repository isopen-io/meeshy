import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// L'icône d'état de la batterie d'une personne (#14147) — feuille Equatable : elle ne reçoit que la phase et le
/// niveau servis. Pas d'état hors épisode : la vue n'existe alors pas. Le niveau s'écrit DANS l'icône, sans « % »,
/// l'éclair d'abord en charge (spec « Tu as la charge ? » § 3) ; un téléphone éteint garde son symbole.
///
/// Sa taille n'est pas libre (#22622) : elle reçoit la loi des badges projetée sur l'EMPREINTE de l'avatar qui la
/// porte (`AvatarBadgeLayout`), ou son plafond hors d'un avatar (`.legend`). Sous le seuil de la loi, la capsule ne
/// se dessine pas : la batterie reste DITE à VoiceOver.
struct BatteryGlyph: View, Equatable {
    let state: BatteryReaderState
    let layout: AvatarBadgeLayout

    var body: some View {
        Group {
            if !layout.drawsCornerBadge {
                AvatarUndrawnBadge()
            } else if state.phase == .off {
                Image(systemName: BatteryAnnouncementWording.iconName(for: state))
                    .resizable()
                    .scaledToFit()
                    .foregroundStyle(Self.tint(for: state))
                    .avatarBatteryPlate(layout)
            } else {
                AvatarBatteryBadge(level: state.level, charging: state.charging, tint: Self.tint(for: state),
                                   layout: layout).equatable()
            }
        }
        .accessibilityElement()
        .accessibilityLabel(BatteryAnnouncementWording.spoken(state))
    }

    /// La teinte dit la phase ; un niveau joint hors épisode (« Tu as la charge ? ») au-dessus du seuil bas est sain.
    static func tint(for state: BatteryReaderState) -> Color {
        switch state.phase {
        case .charging: return MeeshyColors.success
        case .critical, .off: return MeeshyColors.error
        case .low: return state.level > BatteryContract.lowThreshold ? MeeshyColors.success : MeeshyColors.warning
        }
    }
}

/// L'état d'une personne, vivant : la valeur du cache tout de suite, puis chacun de ses changements.
enum BatteryLiveState {
    /// Hors de tout acteur (#17042) : `.values` demande hors du fil principal ; un maillon isolé au MainActor y
    /// piégerait l'app.
    nonisolated static func stream(
        of userId: String,
        in states: AnyPublisher<[String: BatteryReaderState], Never>
    ) -> AnyPublisher<BatteryReaderState?, Never> {
        states
            .map { @Sendable all in all[userId].flatMap { $0.isExpired(at: Date()) ? nil : $0 } }
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    static func stream(of userId: String) -> AnyPublisher<BatteryReaderState?, Never> {
        stream(of: userId, in: BatteryStateStore.shared.$states.eraseToAnyPublisher())
    }

    /// L'icône de la fiche, à côté du grand avatar (#20178) : le même symbole, la même teinte et la même phrase que
    /// l'icône des lignes.
    static func signal(for state: BatteryReaderState) -> ProfileBatterySignal {
        ProfileBatterySignal(systemImage: BatteryAnnouncementWording.iconName(for: state),
                             tint: BatteryGlyph.tint(for: state),
                             spoken: BatteryAnnouncementWording.spoken(state),
                             level: state.phase == .off ? nil : state.level, charging: state.charging)
    }
}

/// L'icône posée sur un avatar ou dans l'en-tête : rien hors épisode, l'icône dès que le cache la connaît.
struct BatteryLiveGlyph: View {
    let userId: String?
    let avatarSize: CGFloat
    @State private var state: BatteryReaderState?
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    var body: some View {
        Group {
            if let state {
                BatteryGlyph(state: state, layout: AvatarBadgeLayout(footprint: avatarSize)).equatable()
                    .meeshyPopTransition()
            }
        }
        .task(id: userId) {
            state = nil
            guard let userId, !userId.isEmpty else { return }
            var isFirst = true
            for await next in BatteryLiveState.stream(of: userId).values {
                guard !isFirst else { state = next; isFirst = false; continue }
                let reduce = MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
                meeshyWithMotion(.morph, reduceMotion: reduce) { state = next }
            }
        }
    }
}

/// L'icône posée au coin haut, côté début, de l'EMPREINTE d'un avatar — au débord que la loi des badges donne —, en
/// élément à part pour que l'avatar garde son libellé, et sans prendre le toucher.
struct AvatarBatteryOverlay: ViewModifier {
    let userId: String?
    let avatarSize: CGFloat
    /// Ce que le contour de l'avatar peint : le badge se pose au-delà (#20532).
    var outerRadius: CGFloat? = nil

    func body(content: Content) -> some View {
        content.overlay {
            if userId != nil {
                BatteryLiveGlyph(userId: userId, avatarSize: avatarSize)
                    .avatarBadge(in: .topLeading, of: AvatarBadgeLayout(footprint: avatarSize, outerRadius: outerRadius), holding: .battery)
                    .allowsHitTesting(false)
            }
        }
    }
}
