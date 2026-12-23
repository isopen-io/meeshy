import SwiftUI
import MeeshySDK
import MeeshyUI

/// L'écran d'un Bring qui sonne chez moi (#26023) : la personne occupe l'écran — sa bannière, sa photo, ou un fond
/// signature de l'app. Toucher « Arrêter » coupe la sonnerie sans rien répondre ; le maintenir ouvre sept réponses
/// prêtes, et en choisir une coupe la sonnerie et l'envoie (#26042).
/// Il se monte par-dessus toute l'app (`bringRingOverlay()`), comme l'écran de refus d'âge : rien d'autre n'est
/// atteignable tant qu'il sonne, et VoiceOver le lit comme une alerte modale.
struct BringRingView: View {
    let incoming: BringIncoming
    let onStop: () -> Void
    let onReply: (BringStopReply) -> Void
    private let loadImage: @MainActor (String) async -> UIImage?
    private let design: AppearanceDesign?

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    @State private var shown: BringBackdropShown?
    @State private var isChoosing: Bool

    /// `isChoosing` fige le panneau ouvert, pour une photo.
    init(incoming: BringIncoming,
         isChoosing: Bool = false,
         onStop: @escaping () -> Void,
         onReply: @escaping (BringStopReply) -> Void,
         loadImage: @escaping @MainActor (String) async -> UIImage? = BringBackdrop.load) {
        self.incoming = incoming
        self.onStop = onStop
        self.onReply = onReply
        _isChoosing = State(initialValue: isChoosing)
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
            VStack(spacing: isChoosing ? MeeshySpacing.md : MeeshySpacing.lg) {
                if !(isChoosing && typeSize.isAccessibilitySize) {
                    ViewThatFits(in: .vertical) {
                        ForEach(BringRingLayout.ladder(isChoosing: isChoosing, height: geo.size.height), id: \.self) { step in
                            announcement(step)
                        }
                        ScrollView { announcement(.wordsOnly(isChoosing: isChoosing)) }
                    }
                    .frame(maxHeight: .infinity)
                }
                if isChoosing {
                    BringReplyPanel(name: name, isDark: isDark,
                                    onReply: onReply, onClose: { choose(false) })
                        .padding(.horizontal, -MeeshySpacing.sm)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
                if !isChoosing {
                    BringReplyCarousel(isDark: isDark, width: geo.size.width, onReply: onReply)
                        .padding(.horizontal, -MeeshySpacing.xxl)
                }
                gestures(height: geo.size.height)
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

    /// Le portrait rétrécit avant de disparaître ; il ne s'efface qu'en très grand texte, où les mots passent d'abord.
    private func announcement(_ step: BringRingLayout) -> some View {
        VStack(spacing: step.spacing) {
            Spacer(minLength: step.spacing)
            if let avatar = step.avatar { person(size: avatar).padding(.bottom, step.waveRoom) }
            question
            Text(BringRingWording.title(name: name))
                .font(MeeshyFont.relative(step.titleSize, weight: .heavy, design: .rounded))
                .foregroundStyle(ink)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: step.spacing)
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

    /// Ce que la personne dit en faisant sonner ; sans message, « Comment ça va ? ».
    private var words: String { incoming.ring.message.map { BringPhrases.text($0) } ?? BringRingWording.question }

    private var question: some View {
        Label(words, systemImage: "bell.and.waves.left.and.right.fill")
            .font((incoming.ring.message == nil ? Font.title3 : .title2).weight(.bold))
            .foregroundStyle(MeeshyColors.onMedia)
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.vertical, MeeshySpacing.sm)
            .background(Capsule().fill(MeeshyColors.errorInk))
    }

    // MARK: - Un toucher, ou un appui long

    private func choose(_ opens: Bool) {
        guard isChoosing != opens else { return }
        if opens { HapticFeedback.medium() }
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { isChoosing = opens }
    }

    /// L'appui long remplace le bouton par un autre, à la même place : le doigt qui se relève ne l'a pas touché, donc il
    /// n'arrête rien.
    private func gestures(height: CGFloat) -> some View {
        VStack(spacing: MeeshySpacing.xs) {
            BringStopControl(diameter: BringRingLayout.stopDiameter(isChoosing: isChoosing, height: height), ink: ink,
                             reduceMotion: reduceMotion, onStop: onStop, onHold: { choose(true) })
                .keyboardShortcut(.defaultAction)
                .id(isChoosing)
                .transition(.identity)
            if !isChoosing {
                MeeshyButton(BringRingWording.holdToReply, kind: .text, size: .s36, width: .fill, tint: ink) { choose(true) }
                    .dynamicTypeSize(...DynamicTypeSize.accessibility1)
                    .keyboardShortcut(.downArrow, modifiers: [])
                    .accessibilityHidden(true)
                    .accessibilityIdentifier("bring.incoming.reply")
            }
        }
    }
}

/// Les tailles de l'annonce, de la plus ample à la plus serrée : la première qui tient l'emporte.
nonisolated struct BringRingLayout: Hashable {
    let avatar: CGFloat?
    let titleSize: CGFloat
    let spacing: CGFloat

    /// La place des ondes sous le portrait : elles débordent d'autant plus qu'il est grand.
    var waveRoom: CGFloat {
        switch avatar ?? 0 {
        case 180...: MeeshySpacing.xxxl
        case 140...: MeeshySpacing.xxl
        case 110...: MeeshySpacing.xl
        case 90...: MeeshySpacing.lg
        case 70...: MeeshySpacing.md
        case 50...: MeeshySpacing.sm
        default: MeeshySpacing.xsPlus
        }
    }

    /// Le repli sans portrait, qui défile : très grand texte seulement.
    static func wordsOnly(isChoosing: Bool) -> BringRingLayout {
        BringRingLayout(avatar: nil, titleSize: isChoosing ? 17 : 42, spacing: isChoosing ? 4 : 16)
    }

    static func ladder(isChoosing: Bool, height: CGFloat) -> [BringRingLayout] {
        let steps: [(CGFloat, CGFloat, CGFloat)] = isChoosing
            ? [(96, 28, 12), (72, 24, 8), (56, 20, 6), (44, 17, 4), (44, 17, 2)]
            : [(min(height * 0.28, 240), 42, 16), (160, 42, 12), (120, 36, 12), (96, 30, 8), (72, 24, 8), (56, 20, 6)]
        return steps.map { BringRingLayout(avatar: $0.0, titleSize: $0.1, spacing: $0.2) }
    }

    /// 120 points ; 96 sur un petit écran ; moins quand les sept réponses sont ouvertes.
    static func stopDiameter(isChoosing: Bool, height: CGFloat) -> CGFloat {
        guard !isChoosing else { return 56 }
        return height < 700 ? 96 : 120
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

/// Les mots de l'écran de sonnerie.
nonisolated enum BringRingWording {
    static func title(name: String) -> String {
        String(format: String(localized: "bring.incoming.title", defaultValue: "%@ te fait sonner", bundle: .main), name)
    }

    static var question: String {
        String(localized: "bring.incoming.question", defaultValue: "Comment ça va ?", bundle: .main)
    }

    /// Le même mot sur l'écran, sur l'action de la bannière et sur l'alarme système.
    static var stop: String { stop(bundle: .main) }

    static func stop(bundle: Bundle) -> String {
        String(localized: "bring.alarm.stop", defaultValue: "Arrêter", bundle: bundle)
    }

    static var stopHint: String {
        String(localized: "bring.a11y.stopHint", defaultValue: "Coupe la sonnerie sans répondre", bundle: .main)
    }

    static var holdToReply: String {
        String(localized: "bring.incoming.hold", defaultValue: "Maintiens pour plus de réponses", bundle: .main)
    }

    static var reply: String {
        String(localized: "bring.incoming.reply", defaultValue: "Répondre", bundle: .main)
    }

    static func replyTitle(name: String) -> String {
        String(format: String(localized: "bring.incoming.replyTitle", defaultValue: "Répondre à %@", bundle: .main), name)
    }

    static var yourReply: String {
        String(localized: "bring.incoming.yourReply", defaultValue: "Ta réponse", bundle: .main)
    }

    static var closeReplies: String {
        String(localized: "common.close", defaultValue: "Fermer", bundle: .main)
    }

    static func notSent(_ reply: BringStopReply) -> String {
        String(format: String(localized: "bring.reply.failed", defaultValue: "« %@ » n’est pas parti", bundle: .main), BringPhrases.text(reply))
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
                BringRingView(incoming: incoming, onStop: { center.stop(bringId: incoming.id) },
                              onReply: { center.answer($0, to: incoming.id) })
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
