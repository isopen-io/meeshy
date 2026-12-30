import Combine
import SwiftUI
import MeeshySDK

// MARK: - Les signes de la fiche, sur et à côté du grand avatar (#20178)
//
// Ce que la personne vit en ce moment, en ICÔNES comme la présence : la batterie de son téléphone, posée EN HAUT À
// GAUCHE par-dessus l'avatar comme partout ailleurs (spec « Tu as la charge ? » § 3 : le chiffre dans l'icône, sans
// « % », l'éclair d'abord en charge), et ce qu'elle écoute, à côté. Le type de lien, lui, est la pastille de cercle de
// l'avatar. Chaque signe ne paraît que si l'app le sert ; rien sur ma propre fiche, rien dans la barre repliée.

/// Ce que l'icône de batterie peint : le symbole, sa teinte et la phrase de VoiceOver, composés par l'app depuis l'état
/// servi (le SDK ne lit aucun magasin).
public struct ProfileBatterySignal: Equatable, Sendable {
    public let systemImage: String
    public let tint: Color
    public let spoken: String
    /// Le niveau à écrire DANS l'icône (spec « Tu as la charge ? » § 3) ; `nil` peint le symbole seul (téléphone éteint).
    public let level: Int?
    public let charging: Bool

    public init(systemImage: String, tint: Color, spoken: String, level: Int? = nil, charging: Bool = false) {
        self.systemImage = systemImage
        self.tint = tint
        self.spoken = spoken
        self.level = level
        self.charging = charging
    }
}

/// La batterie d'une personne telle que l'app la sert : l'état courant puis chacun de ses changements, `nil` hors
/// épisode — l'icône n'existe alors pas ; et la façon dont l'app le DIT (symbole, teinte, phrase).
public struct ProfileHeroBattery {
    public let states: @MainActor (_ userId: String) -> AnyPublisher<BatteryReaderState?, Never>
    public let describe: @MainActor (_ state: BatteryReaderState) -> ProfileBatterySignal

    public init(states: @escaping @MainActor (_ userId: String) -> AnyPublisher<BatteryReaderState?, Never>,
                describe: @escaping @MainActor (_ state: BatteryReaderState) -> ProfileBatterySignal) {
        self.states = states
        self.describe = describe
    }
}

private struct ProfileHeroBatteryKey: EnvironmentKey {
    static let defaultValue: ProfileHeroBattery? = nil
}

public extension EnvironmentValues {
    /// L'icône de batterie de la fiche ; `nil` : aucune.
    var profileHeroBattery: ProfileHeroBattery? {
        get { self[ProfileHeroBatteryKey.self] }
        set { self[ProfileHeroBatteryKey.self] = newValue }
    }
}

/// Les signes posés à côté du grand avatar, sur la ligne de son bas — l'écoute ; la batterie se pose SUR l'avatar
/// (`ProfileHeroBatteryBadge`). Ils s'effacent avec lui quand l'en-tête se replie.
struct ProfileHeroSignals: View {
    /// Sous ce diamètre, l'avatar est dans la barre repliée : les signes n'y ont pas leur place.
    static let minimumAvatarSize: CGFloat = 64
    /// La course sur laquelle ils s'effacent pendant le repli.
    static let fadeRange: CGFloat = 24

    let userId: String?
    let avatarSize: CGFloat
    let tint: Color
    @Environment(\.avatarListeningSource) private var listening
    @Environment(\.avatarListeningSuppressed) private var listeningSuppressed

    static func isShown(userId: String?, avatarSize: CGFloat) -> Bool {
        guard let userId, !userId.isEmpty else { return false }
        return avatarSize >= minimumAvatarSize
    }

    /// L'opacité des signes pour un diamètre d'avatar : pleine sur le grand, nulle sous le seuil.
    static func opacity(avatarSize: CGFloat) -> Double {
        let shown = (avatarSize - minimumAvatarSize) / fadeRange
        return Double(min(1, max(0, shown)))
    }

    var body: some View {
        if let userId, Self.isShown(userId: userId, avatarSize: avatarSize) {
            HStack(spacing: MeeshySpacing.sm) {
                if let listening, !listeningSuppressed {
                    ProfileListeningLive(userId: userId, source: listening, tint: tint)
                }
            }
            .fixedSize()
            .offset(x: avatarSize + MeeshySpacing.md, y: -avatarSize * 0.12)
            .opacity(Self.opacity(avatarSize: avatarSize))
        }
    }
}

/// LA BATTERIE POSÉE SUR LE GRAND AVATAR, en haut à gauche, comme sur tous les avatars de l'app : la même capsule, le
/// chiffre écrit dans l'icône, l'éclair d'abord en charge — à la taille et au débord que la loi des badges donne pour
/// l'EMPREINTE de l'avatar (`AvatarBadgeLayout`, #22622), hors de son contour (#20532). Elle s'efface avec les autres
/// signes quand l'en-tête se replie, et n'existe ni sur ma propre fiche ni hors épisode.
struct ProfileHeroBatteryBadge: View {
    let userId: String?
    let avatarSize: CGFloat
    var ring: AvatarRingDesign? = nil
    @Environment(\.profileHeroBattery) private var battery

    var body: some View {
        if let userId, let battery, ProfileHeroSignals.isShown(userId: userId, avatarSize: avatarSize) {
            let layout = AvatarBadgeLayout(
                footprint: avatarSize,
                outerRadius: AvatarBadgeLayout.decoratedOuterRadius(ring: ring, footprint: avatarSize)
            )
            ProfileBatteryLive(userId: userId, battery: battery, layout: layout)
                .avatarBadge(in: .topLeading, of: layout, holding: .battery)
                .opacity(ProfileHeroSignals.opacity(avatarSize: avatarSize))
                .allowsHitTesting(false)
        }
    }
}

/// L'icône de batterie d'UNE personne, abonnée à sa source ; rien tant qu'aucun épisode n'est servi.
private struct ProfileBatteryLive: View {
    let userId: String
    let battery: ProfileHeroBattery
    let layout: AvatarBadgeLayout
    @State private var state: BatteryReaderState?

    var body: some View {
        ZStack {
            if let state {
                glyph(battery.describe(state))
            }
        }
        .task(id: userId) {
            state = nil
            for await value in battery.states(userId).values {
                state = value
            }
        }
    }

    private func glyph(_ signal: ProfileBatterySignal) -> some View {
        Group {
            if let level = signal.level {
                AvatarBatteryBadge(level: level, charging: signal.charging, tint: signal.tint, layout: layout)
                    .equatable()
            } else {
                Image(systemName: signal.systemImage)
                    .resizable()
                    .scaledToFit()
                    .foregroundStyle(signal.tint)
                    .avatarBatteryPlate(layout)
            }
        }
        .accessibilityElement()
        .accessibilityLabel(signal.spoken)
        .accessibilityIdentifier("profile.battery")
    }
}
