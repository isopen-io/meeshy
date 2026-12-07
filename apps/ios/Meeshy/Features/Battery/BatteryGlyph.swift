import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// L'icône d'état de la batterie d'une personne (#14147) — feuille Equatable : elle ne reçoit que la phase et le
/// niveau servis. Pas d'état hors épisode : la vue n'existe alors pas. Le niveau s'écrit DANS l'icône, sans « % »,
/// l'éclair d'abord en charge (spec « Tu as la charge ? » § 3) ; un téléphone éteint garde son symbole.
struct BatteryGlyph: View, Equatable {
    let state: BatteryReaderState
    let size: CGFloat

    var body: some View {
        Group {
            if state.phase == .off {
                Image(systemName: BatteryAnnouncementWording.iconName(for: state))
                    .resizable()
                    .scaledToFit()
                    .foregroundStyle(Self.tint(for: state))
                    .frame(height: Self.iconHeight(size: size))
            } else {
                MeeshyBatteryLevelIcon(level: state.level, charging: state.charging, tint: Self.tint(for: state),
                                       height: Self.iconHeight(size: size)).equatable()
            }
        }
        .padding(.horizontal, size * 0.12)
        .frame(height: size)
        .background(Capsule().fill(Color.black.opacity(0.55)))
        .accessibilityElement()
        .accessibilityLabel(BatteryAnnouncementWording.spoken(state))
    }

    /// La hauteur de la batterie dessinée dans sa capsule.
    static func iconHeight(size: CGFloat) -> CGFloat { size * 0.74 }

    /// La teinte dit la phase ; un niveau joint hors épisode (« Tu as la charge ? ») au-dessus du seuil bas est sain.
    static func tint(for state: BatteryReaderState) -> Color {
        switch state.phase {
        case .charging: return MeeshyColors.success
        case .critical, .off: return MeeshyColors.error
        case .low: return state.level > BatteryContract.lowThreshold ? MeeshyColors.success : MeeshyColors.warning
        }
    }

    /// La taille de la capsule posée en haut à gauche d'un avatar : assez grande pour que le chiffre se lise.
    static func size(onAvatar avatarSize: CGFloat) -> CGFloat { max(14, avatarSize * 0.36) }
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

    var body: some View {
        Group {
            if let state {
                BatteryGlyph(state: state, size: BatteryGlyph.size(onAvatar: avatarSize)).equatable()
            }
        }
        .task(id: userId) {
            state = nil
            guard let userId, !userId.isEmpty else { return }
            for await next in BatteryLiveState.stream(of: userId).values {
                state = next
            }
        }
    }
}

/// L'icône posée au coin haut d'un avatar, en élément à part pour que l'avatar garde son libellé.
struct AvatarBatteryOverlay: ViewModifier {
    let userId: String?
    let avatarSize: CGFloat

    func body(content: Content) -> some View {
        content.overlay(alignment: .topLeading) {
            if userId != nil {
                BatteryLiveGlyph(userId: userId, avatarSize: avatarSize)
                    .modifier(AvatarBatteryPlacement(avatarSize: avatarSize))
            }
        }
    }
}

/// La place de l'icône sur un avatar : le coin haut de début, débordant un peu du cercle, sans prendre le toucher.
/// Partagée par l'icône qui s'abonne elle-même et par celle d'une ligne qui reçoit l'état en valeur (ligne d'ami).
struct AvatarBatteryPlacement: ViewModifier {
    let avatarSize: CGFloat

    func body(content: Content) -> some View {
        content
            .offset(x: -avatarSize * 0.08, y: -avatarSize * 0.04)
            .allowsHitTesting(false)
    }
}
