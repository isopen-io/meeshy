import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Themed Action Button
struct ThemedActionButton: View {
    let icon: String
    let color: String
    let label: String
    let hint: String
    var badge: Int = 0
    /// Le point de coin sans chiffre (#18165) : « quelque chose t'attend ici ». Même coin et même blanc que la pastille,
    /// qu'il ne double jamais — une pastille de compte prend la place.
    var showsDot: Bool = false
    /// L'anneau des actes du jour (#25931), autour du disque sans en changer la taille ; VoiceOver le lit en valeur.
    var ring: GameActsRing? = nil
    var size: CGFloat = 46
    /// `false` = glow ET pulse ÉTEINTS. L'échelle de menu (`menuLadder`) reste
    /// MONTÉE menu fermé (opacité 0 via `menuAnimation`, zIndex −1) pour que le
    /// ressort d'ouverture anime depuis un état existant — mais un `onAppear`
    /// inconditionnel y démarrait le glow `repeatForever` (ombre re-rasterisée
    /// à CHAQUE frame) sur six boutons INVISIBLES, en permanence, derrière la
    /// liste de conversations. Le décor ne respire
    /// que quand il est visible.
    var isGlowEnabled: Bool = true
    let action: () -> Void

    @State private var isGlowing = false
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var userForcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: userForcedReduceMotion) }

    private var iconSize: CGFloat { round(size * 0.39) }

    var body: some View {
        Button(action: {
            action()
        }) {
            ZStack {
                Circle()
                    .fill(
                        LinearGradient(
                            colors: [Color(hex: color), Color(hex: color).opacity(0.7)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                    .frame(width: size, height: size)
                    .shadow(color: Color(hex: color).opacity(0.45), radius: MeeshyShadow.medium.radius, y: 4)
                    .overlay {
                        if let ring { MenuActsRingView(ring: ring, diameter: size) }
                    }

                // #21692 — le halo du kit : un anneau qui s'éloigne et s'efface au jeton `pulse`,
                // à la place d'une ombre re-rastérisée à chaque image ; immobile et absent sous réduction.
                Circle()
                    .stroke(Color(hex: color), lineWidth: 2)
                    .frame(width: size, height: size)
                    .scaleEffect(isGlowing ? 1.3 : 1)
                    .opacity(isGlowing ? 0 : (isGlowEnabled && !reduceMotion ? 0.5 : 0))
                    .accessibilityHidden(true)

                Image(systemName: icon)
                    .font(MeeshyFont.relative(iconSize, weight: .semibold))
                    .foregroundStyle(Color.white)

                if showsDot && badge <= 0 {
                    Circle()
                        .fill(Color.white)
                        .frame(width: 10, height: 10)
                        .shadow(color: Color.black.opacity(0.25), radius: 1.5, y: 1)
                        .offset(x: size * 0.33, y: -size * 0.33)
                        .accessibilityHidden(true)
                }

                if badge > 0 {
                    MeeshyBadge(.count(badge), surface: .solid, kind: .err, size: .s18)
                        .offset(x: size * 0.33, y: -size * 0.33)
                        .accessibilityHidden(true)
                }
            }
        }
        // L'appui du kit (#18428) : le barreau s'enfonce dès que le doigt se pose,
        // par `springFast`, et garde son voile sans échelle sous « Réduire les animations ».
        .buttonStyle(PressableButtonStyle())
        .accessibilityLabel(label)
        .accessibilityValue(spokenValue)
        .accessibilityHint(hint)
        .onAppear { syncGlow() }
        // Le menu s'ouvre/se ferme SANS remonter les boutons (l'échelle reste
        // dans la hiérarchie) : c'est ce changement-ci, pas `onAppear`, qui
        // démarre et arrête réellement la respiration.
        .adaptiveOnChange(of: isGlowEnabled) { _, _ in syncGlow() }
        .onDisappear { stopGlow() }
    }

    /// Le compte de la pastille, ou les actes du jour de l'anneau.
    private var spokenValue: String {
        if let count = MeeshyBadgeCount.spoken(badge) { return String(count) }
        return ring.map(Self.spokenActs) ?? ""
    }

    static func spokenActs(_ ring: GameActsRing) -> String {
        String(format: String(localized: "a11y.floating.menu.acts", defaultValue: "Actes du jour : %1$lld sur %2$lld", bundle: .main),
               ring.done, ring.total)
    }

    /// Reduce Motion: keep the static base shadow, no breathing glow.
    private func syncGlow() {
        guard isGlowEnabled, !reduceMotion else {
            stopGlow()
            return
        }
        withAnimation(MeeshyMotion.animation(.pulse, reduce: false)) {
            isGlowing = true
        }
    }

    private func stopGlow() {
        withTransaction(Transaction(animation: nil)) {
            isGlowing = false
        }
    }
}
