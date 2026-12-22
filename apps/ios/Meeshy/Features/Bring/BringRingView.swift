import SwiftUI
import MeeshySDK
import MeeshyUI

/// L'écran d'un Bring qui sonne chez moi : qui me fait sonner, pourquoi ce son est forcé, et UN geste pour l'arrêter.
/// Il se monte par-dessus toute l'app (`bringRingOverlay()`), comme l'écran de refus d'âge : rien d'autre n'est
/// atteignable tant qu'il sonne, et VoiceOver le lit comme une alerte modale.
struct BringRingView: View {
    let incoming: BringIncoming
    let onStop: () -> Void

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    @State private var pulsing = false

    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    private var known: KnownPerson? { KnownPeopleCache.shared.person(for: incoming.ring.fromUserId) }

    private var name: String {
        incoming.name ?? known?.name ?? known?.username ?? String(localized: "bring.incoming.someone", defaultValue: "Quelqu’un", bundle: .main)
    }

    private var isDark: Bool { colorScheme == .dark }

    var body: some View {
        VStack(spacing: MeeshySpacing.lg) {
            Spacer(minLength: MeeshySpacing.xl)
            MeeshyKnownIdentity(incoming.ring.fromUserId) { ring in
                LivePresence {
                    MeeshyAvatar(
                        name: name,
                        context: .profileSheet,
                        accentColor: DynamicColorGenerator.colorForName(name),
                        avatarURL: incoming.avatarURL ?? known?.avatarURL,
                        presenceState: PresenceManager.shared.knownPresenceState(for: incoming.ring.fromUserId),
                        ring: ring,
                        isDark: isDark
                    )
                }
            }
            .scaleEffect(pulsing && !reduceMotion ? 1.06 : 1)
            .animation(MeeshyMotion.loopAnimation(.float, isRunning: pulsing, reduce: reduceMotion), value: pulsing)
            .accessibilityHidden(true)
            Text(verbatim: "🔔")
                .font(.largeTitle)
                .accessibilityHidden(true)
            Text(String(format: String(localized: "bring.incoming.title", defaultValue: "%@ vous fait sonner", bundle: .main), name))
                .font(.title2.weight(.bold))
                .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            Text(String(localized: "bring.incoming.body", defaultValue: "Un Bring : un appel pour une urgence extrême.", bundle: .main))
                .font(.body)
                .foregroundStyle(MeeshyColors.textMuted(isDark: isDark))
                .multilineTextAlignment(.center)
            Spacer(minLength: MeeshySpacing.xl)
            MeeshyButton(BringRingWording.stop, kind: .danger, size: .s56, width: .fill, action: onStop)
                .accessibilityIdentifier("bring.incoming.stop")
        }
        .padding(.horizontal, MeeshySpacing.xxl)
        .padding(.bottom, MeeshySpacing.xl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(MeeshyColors.mainBackgroundGradient(isDark: isDark).ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .onAppear {
            guard !reduceMotion else { return }
            pulsing = true
        }
    }
}

/// Les mots de l'écran de sonnerie. Le geste qui la coupe nomme ce qu'il arrête (écran de sécurité).
nonisolated enum BringRingWording {
    static var stop: String {
        String(localized: "bring.incoming.stopRinging", defaultValue: "Arrêter la sonnerie", bundle: .main)
    }
}

private struct BringRingOverlay: ViewModifier {
    @ObservedObject var center: BringCenter
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    func body(content: Content) -> some View {
        content.overlay {
            if let incoming = center.incoming {
                BringRingView(incoming: incoming) { center.stopIncoming() }
                    .transition(.opacity)
                    .id(incoming.id)
            }
        }
        .animation(MeeshyMotion.animation(.rise, reduce: MeeshyMotion.shouldReduce(system: systemReduceMotion,
                                                                                    userForced: forcedReduceMotion)),
                   value: center.incoming?.id)
    }
}

extension View {
    /// Monte l'écran de sonnerie d'un Bring au-dessus de tout le contenu de l'app.
    func bringRingOverlay() -> some View {
        modifier(BringRingOverlay(center: BringCenter.shared))
    }
}
