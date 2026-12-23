import SwiftUI
import MeeshySDK
import MeeshyUI

/// L'écran d'un Bring qui sonne chez moi (#26023) : la personne occupe l'écran — sa bannière, sa photo, ou un fond
/// signature de l'app — et deux gestes coupent la sonnerie : « Arrêter », et « Je vais bien », qui le lui dit en plus.
/// Il se monte par-dessus toute l'app (`bringRingOverlay()`), comme l'écran de refus d'âge : rien d'autre n'est
/// atteignable tant qu'il sonne, et VoiceOver le lit comme une alerte modale.
struct BringRingView: View {
    let incoming: BringIncoming
    let onStop: () -> Void
    let onImOk: () -> Void
    private let loadImage: @MainActor (String) async -> UIImage?
    private let design: AppearanceDesign?

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    @State private var shown: BringBackdropShown?

    init(incoming: BringIncoming,
         onStop: @escaping () -> Void,
         onImOk: @escaping () -> Void,
         loadImage: @escaping @MainActor (String) async -> UIImage? = BringBackdrop.load) {
        self.incoming = incoming
        self.onStop = onStop
        self.onImOk = onImOk
        self.loadImage = loadImage
        design = BringBackdrop.signature(for: incoming.id)
        _shown = State(initialValue: BringBackdrop.resident(Self.candidates(incoming)))
    }

    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    private var known: KnownPerson? { KnownPeopleCache.shared.person(for: incoming.ring.fromUserId) }

    private var name: String {
        incoming.name ?? known?.name ?? known?.username ?? String(localized: "bring.incoming.someone", defaultValue: "Quelqu’un", bundle: .main)
    }

    private static func candidates(_ incoming: BringIncoming) -> [BringBackdropImage] {
        let known = KnownPeopleCache.shared.person(for: incoming.ring.fromUserId)
        return BringBackdrop.candidates(banner: incoming.bannerURL, photo: incoming.avatarURL ?? known?.avatarURL)
    }

    private var isDark: Bool { colorScheme == .dark }
    /// Sur une image, l'encre est blanche et le voile la porte ; sur le fond signature, l'encre est celle du thème.
    private var ink: Color { shown == nil ? MeeshyColors.textPrimary(isDark: isDark) : MeeshyColors.onMedia }

    var body: some View {
        GeometryReader { geo in
            VStack(spacing: MeeshySpacing.xl) {
                ViewThatFits(in: .vertical) {
                    announcement(avatar: min(geo.size.height * 0.26, 216))
                    announcement(avatar: 104)
                    announcement(avatar: nil)
                    ScrollView { announcement(avatar: nil) }
                }
                .frame(maxHeight: .infinity)
                gestures
            }
            .padding(.horizontal, MeeshySpacing.xxl)
            .padding(.bottom, MeeshySpacing.xl)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background {
            BringBackdropView(design: design, shown: shown, isDark: isDark, isDenseEverywhere: typeSize.isAccessibilitySize)
        }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .task(id: Self.candidates(incoming)) {
            let next = await BringBackdrop.firstLoadable(Self.candidates(incoming), load: loadImage)
            guard !Task.isCancelled, let next else { return }
            meeshyWithMotion(.rise, reduceMotion: reduceMotion) { shown = next }
        }
    }

    // MARK: - Qui sonne

    /// Sans la place du portrait (très grands textes, petit écran), les mots passent d'abord.
    private func announcement(avatar: CGFloat?) -> some View {
        VStack(spacing: MeeshySpacing.lg) {
            Spacer(minLength: MeeshySpacing.lg)
            if let avatar { person(size: avatar).padding(.bottom, MeeshySpacing.xxxl) }
            urgency
            Text(BringRingWording.title(name: name))
                .font(MeeshyFont.relative(42, weight: .heavy, design: .rounded))
                .foregroundStyle(ink)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: MeeshySpacing.lg)
        }
        .frame(maxWidth: .infinity)
    }

    /// Quand la photo de la personne fait le fond, son disque s'efface : elle est déjà là, en grand.
    private func person(size: CGFloat) -> some View {
        let isInTheBackdrop = shown?.kind == .photo
        return MeeshyKnownIdentity(incoming.ring.fromUserId) { ring in
            LivePresence {
                MeeshyAvatar(
                    name: name,
                    context: .custom(size),
                    accentColor: DynamicColorGenerator.colorForName(name),
                    avatarURL: incoming.avatarURL ?? known?.avatarURL,
                    presenceState: PresenceManager.shared.knownPresenceState(for: incoming.ring.fromUserId),
                    ring: ring,
                    isDark: isDark
                )
            }
        }
        .background { BringWaves(diameter: size, reduceMotion: reduceMotion) }
        .opacity(isInTheBackdrop ? 0 : 1)
        .accessibilityHidden(true)
    }

    private var urgency: some View {
        Label(BringRingWording.urgency, systemImage: "bell.and.waves.left.and.right.fill")
            .font(.title3.weight(.bold))
            .foregroundStyle(MeeshyColors.onMedia)
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.vertical, MeeshySpacing.sm)
            .background(Capsule().fill(MeeshyColors.errorInk))
    }

    // MARK: - Deux gestes

    /// Un à chaque bord, de couleur et de signe différents : le pouce n'envoie pas « Je vais bien » en cherchant « Arrêter ».
    private var gestures: some View {
        HStack(alignment: .top, spacing: MeeshySpacing.lg) {
            BringGestureButton(title: BringRingWording.stop, systemImage: "bell.slash.fill", tint: MeeshyColors.errorInk,
                               ink: ink, hint: BringRingWording.stopHint, action: onStop)
                .accessibilityIdentifier("bring.incoming.stop")
            Spacer(minLength: 0)
            BringGestureButton(title: BringRingWording.imOk, systemImage: "checkmark", tint: MeeshyColors.successInk,
                               ink: ink, hint: BringRingWording.imOkHint(name: name), action: onImOk)
                .accessibilityIdentifier("bring.incoming.ok")
        }
    }
}

/// Un grand disque teinté et son nom dessous : le vocabulaire de l'appel entrant, en plus grand.
private struct BringGestureButton: View {
    let title: String
    let systemImage: String
    let tint: Color
    let ink: Color
    let hint: String
    let action: () -> Void

    private static let diameter: CGFloat = 104

    var body: some View {
        Button(action: action) {
            VStack(spacing: MeeshySpacing.md) {
                Image(systemName: systemImage)
                    .font(MeeshyFont.fixedGlyph(42, weight: .bold))
                    .foregroundStyle(MeeshyColors.onMedia)
                    .frame(width: Self.diameter, height: Self.diameter)
                    .background(Circle().fill(tint))
                Text(title)
                    .font(.title3.weight(.bold))
                    .foregroundStyle(ink)
                    .multilineTextAlignment(.center)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .dynamicTypeSize(...DynamicTypeSize.accessibility2)
            }
            .frame(minWidth: Self.diameter + MeeshySpacing.xxxl)
            .contentShape(Rectangle())
        }
        .pressable()
        .accessibilityLabel(title)
        .accessibilityHint(hint)
    }
}

/// Les ondes de la sonnerie : trois anneaux sur la boucle courte du kit, une onde part toutes les 0,73 s (#25880).
/// Sous « Réduire les animations », les anneaux restent, immobiles.
struct BringWaves: View {
    let diameter: CGFloat
    let reduceMotion: Bool
    @State private var running = false

    static let count = MeeshyMotionRecipe.pulseRings(3)
    static let beat = Double(MeeshyMotionRecipe.resolve(token: .pulse).durationMilliseconds) / 1000 / Double(count)
    private static let peakScale: CGFloat = 1.9

    var body: some View {
        ZStack {
            ForEach(0..<Self.count, id: \.self) { index in
                Circle()
                    .strokeBorder(MeeshyColors.error, lineWidth: 5)
                    .frame(width: diameter, height: diameter)
                    .scaleEffect(scale(index))
                    .opacity(opacity(index))
                    .animation(
                        MeeshyMotion.loopAnimation(.pulse, isRunning: running, reduce: reduceMotion)?.delay(Double(index) * Self.beat),
                        value: running
                    )
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .onAppear { running = !reduceMotion }
    }

    private func scale(_ index: Int) -> CGFloat {
        guard reduceMotion else { return running ? Self.peakScale : 1 }
        return 1 + 0.18 * CGFloat(index + 1)
    }

    private func opacity(_ index: Int) -> Double {
        guard reduceMotion else { return running ? 0 : 0.9 }
        return 0.6 - 0.18 * Double(index)
    }
}

/// Les mots de l'écran de sonnerie. Deux gestes, deux mots.
nonisolated enum BringRingWording {
    static func title(name: String) -> String {
        String(format: String(localized: "bring.incoming.title", defaultValue: "%@ te fait sonner", bundle: .main), name)
    }

    static var urgency: String {
        String(localized: "bring.incoming.urgency", defaultValue: "Urgence extrême", bundle: .main)
    }

    static var stop: String {
        String(localized: "bring.incoming.stop", defaultValue: "Arrêter", bundle: .main)
    }

    static var stopHint: String {
        String(localized: "bring.incoming.stop.hint", defaultValue: "Coupe la sonnerie", bundle: .main)
    }

    static var imOk: String {
        String(localized: "bring.incoming.ok", defaultValue: "Je vais bien", bundle: .main)
    }

    static func imOkHint(name: String) -> String {
        String(format: String(localized: "bring.incoming.ok.hint", defaultValue: "Coupe la sonnerie et le dit à %@", bundle: .main), name)
    }

    static func okNotSent(name: String?) -> String {
        guard let name, !name.isEmpty else {
            return String(localized: "bring.reply.notSentUnnamed", defaultValue: "« Je vais bien » n’est pas parti", bundle: .main)
        }
        return String(format: String(localized: "bring.reply.notSent", defaultValue: "%@ ne sait pas encore que tu vas bien", bundle: .main), name)
    }

    static var retry: String {
        String(localized: "bring.reply.retry", defaultValue: "Réessayer", bundle: .main)
    }
}

private struct BringRingOverlay: ViewModifier {
    @ObservedObject var center: BringCenter
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    func body(content: Content) -> some View {
        content.overlay {
            if let incoming = center.incoming {
                BringRingView(incoming: incoming, onStop: { center.stopIncoming() }, onImOk: { center.answerImOk() })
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
