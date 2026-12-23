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
    /// La zone libre du panneau ; `nil` : les phrases prêtes seules.
    private let reply: BringReplyModel?
    private let onChoosing: (Bool) -> Void
    /// L'autre Bring qui sonne pendant qu'on écrit à celui-ci.
    private let announced: BringIncoming?
    private let onStopAnnounced: (String) -> Void
    private let loadImage: @MainActor (String) async -> UIImage?
    private let design: AppearanceDesign?

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    @State private var shown: BringBackdropShown?
    @State private var isChoosing: Bool
    @State private var isWriting: Bool

    /// `isChoosing` fige le panneau ouvert, pour une photo.
    init(incoming: BringIncoming,
         isChoosing: Bool = false,
         isWriting: Bool = false,
         announced: BringIncoming? = nil,
         reply: BringReplyModel? = nil,
         onChoosing: @escaping (Bool) -> Void = { _ in },
         onStopAnnounced: @escaping (String) -> Void = { _ in },
         onStop: @escaping () -> Void,
         onReply: @escaping (BringStopReply) -> Void,
         loadImage: @escaping @MainActor (String) async -> UIImage? = BringBackdrop.load) {
        self.incoming = incoming
        self.onStop = onStop
        self.onReply = onReply
        _isWriting = State(initialValue: isWriting)
        self.reply = reply
        self.onChoosing = onChoosing
        self.announced = announced
        self.onStopAnnounced = onStopAnnounced
        _isChoosing = State(initialValue: isChoosing)
        self.loadImage = loadImage
        design = BringBackdrop.signature(for: incoming.id)
        _shown = State(initialValue: BringBackdrop.resident(Self.candidates(incoming)))
    }

    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    private var known: KnownPerson? { KnownPeopleCache.shared.person(for: incoming.ring.fromUserId) }

    private var name: String { BringRingWording.name(of: incoming) }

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
                if isChoosing {
                    if showsAnnouncement(height: geo.size.height) {
                        announcement(.choosing(height: geo.size.height))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    replies(namesPerson: !showsAnnouncement(height: geo.size.height))
                } else {
                    BringRingFittedAnnouncement(height: geo.size.height, announcement: announcement)
                        .frame(maxHeight: .infinity)
                    BringReplyCarousel(isDark: isDark, width: geo.size.width, onReply: onReply)
                        .padding(.horizontal, -MeeshySpacing.xxl)
                }
                if !isWriting { gestures(height: geo.size.height) }
            }
            .padding(.horizontal, MeeshySpacing.xxl)
            .padding(.bottom, MeeshySpacing.xl)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: isChoosing ? .bottom : .center)
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            if let announced {
                BringAnnouncement(incoming: announced, isDark: isDark) { onStopAnnounced(announced.id) }
                    .id(announced.id)
                    .padding(.horizontal, MeeshySpacing.lg)
                    .padding(.vertical, MeeshySpacing.sm)
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(MeeshyMotion.animation(.rise, reduce: reduceMotion), value: announced?.id)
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

    private func announcement(_ step: BringRingLayout) -> BringRingAnnouncement {
        BringRingAnnouncement(incoming: incoming, step: step, ink: ink, isDark: isDark, showsPerson: shown?.kind != .photo,
                              reduceMotion: reduceMotion)
    }

    // MARK: - Un toucher, ou un appui long

    private func choose(_ opens: Bool) {
        guard isChoosing != opens else { return }
        if opens { HapticFeedback.medium() }
        isWriting = false
        onChoosing(opens)
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { isChoosing = opens }
    }

    /// Sur un petit écran, un autre Bring qui sonne prend la place de l'annonce : le panneau dit alors à qui l'on répond.
    private func showsAnnouncement(height: CGFloat) -> Bool {
        !isWriting && !typeSize.isAccessibilitySize && (announced == nil || height >= 640)
    }

    /// Le panneau prend la place que l'annonce lui laisse ; pendant qu'on écrit, il ne garde que la barre.
    private func replies(namesPerson: Bool) -> some View {
        BringReplyPanel(name: name, isDark: isDark, namesPerson: namesPerson, showsPhrases: !isWriting, onReply: onReply, onClose: { choose(false) }) {
            if let reply {
                BringReplyComposer(model: reply, accentHex: DynamicColorGenerator.colorForName(name), isDark: isDark,
                                   onWriting: { writing in
                                       meeshyWithMotion(.rise, reduceMotion: reduceMotion) { isWriting = writing }
                                   })
            }
        }
        .padding(.horizontal, -MeeshySpacing.sm)
        .transition(.move(edge: .bottom).combined(with: .opacity))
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

/// La plus grande annonce qui tient dans la place laissée. Les candidates se construisent dans le `body` : sous iOS 26,
/// `ViewThatFits` les mesure hors du fil principal (#26135).
struct BringRingFittedAnnouncement: View {
    let height: CGFloat
    let announcement: (BringRingLayout) -> BringRingAnnouncement

    var body: some View {
        ViewThatFits(in: .vertical) {
            ForEach(candidates(BringRingLayout.ladder(height: height)), content: asyncRenderRowContent)
            ForEach(candidates(BringRingLayout.words), content: asyncRenderRowContent)
            ScrollView { announcement(.wordsOnly) }
        }
    }

    private func candidates(_ steps: [BringRingLayout]) -> [AsyncRenderRow<BringRingLayout, BringRingAnnouncement>] {
        steps.map { AsyncRenderRow(id: $0, content: announcement($0)) }
    }
}

/// Ce que l'écran annonce, à une taille donnée : le portrait, la phrase, qui sonne.
struct BringRingAnnouncement: View {
    let incoming: BringIncoming
    let step: BringRingLayout
    let ink: Color
    let isDark: Bool
    let showsPerson: Bool
    let reduceMotion: Bool

    private var known: KnownPerson? { KnownPeopleCache.shared.person(for: incoming.ring.fromUserId) }

    private var name: String { BringRingWording.name(of: incoming) }

    /// Le portrait rétrécit avant de disparaître ; il ne s'efface qu'en très grand texte, où les mots passent d'abord.
    var body: some View {
        VStack(spacing: step.spacing) {
            Spacer(minLength: step.spacing)
            if let avatar = step.avatar { person(size: avatar).padding(.bottom, step.waveRoom) }
            question
            Text(BringRingWording.title(name: name))
                .font(MeeshyFont.relative(step.titleSize, weight: .heavy, design: .rounded))
                .foregroundStyle(ink)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .dynamicTypeSize(...step.titleLimit)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: step.spacing)
        }
        .frame(maxWidth: .infinity)
    }

    /// Quand la photo de la personne fait le fond, son disque s'efface : elle est déjà là, en grand.
    private func person(size: CGFloat) -> some View {
        MeeshyKnownIdentity(incoming.ring.fromUserId) { ring in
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
        .opacity(showsPerson ? 1 : 0)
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
}

/// Les tailles de l'annonce, de la plus ample à la plus serrée : la première qui tient l'emporte.
nonisolated struct BringRingLayout: Hashable {
    let avatar: CGFloat?
    let titleSize: CGFloat
    let spacing: CGFloat
    /// La plus grande taille de texte que le titre suit : `MeeshyFont.relative` range toute taille sous un style, donc un
    /// titre plus petit ne rétrécit presque plus en très grand texte ; sa limite, si.
    var titleLimit: DynamicTypeSize = .accessibility5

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
    static let wordsOnly = BringRingLayout(avatar: nil, titleSize: 42, spacing: 16)

    /// Très grand texte sur petit écran : la phrase rétrécit pour se lire entière, avant de se résoudre à défiler.
    static let words: [BringRingLayout] = [.accessibility5, .accessibility4, .accessibility3, .accessibility2, .accessibility1, .xxxLarge]
        .map { BringRingLayout(avatar: nil, titleSize: 42, spacing: MeeshySpacing.sm, titleLimit: $0) }
        + [BringRingLayout(avatar: nil, titleSize: 24, spacing: MeeshySpacing.xs, titleLimit: .xxxLarge)]

    /// Réponses ouvertes : une seule taille, serrée ; le panneau prend le reste.
    static func choosing(height: CGFloat) -> BringRingLayout {
        if height < 700 { return BringRingLayout(avatar: 44, titleSize: 17, spacing: 2) }
        return height < 800 ? BringRingLayout(avatar: 56, titleSize: 20, spacing: 6) : BringRingLayout(avatar: 72, titleSize: 24, spacing: 8)
    }

    static func ladder(height: CGFloat) -> [BringRingLayout] {
        [(min(height * 0.28, 240), 42, 16), (160, 42, 12), (120, 36, 12), (96, 30, 8), (72, 24, 8), (56, 20, 6)]
            .map { BringRingLayout(avatar: $0.0, titleSize: $0.1, spacing: $0.2) }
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
            ForEach((0..<Self.count).map { AsyncRenderRow(id: $0, content: wave($0)) }, content: asyncRenderRowContent)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .onAppear { running = !reduceMotion }
    }

    private func wave(_ index: Int) -> some View {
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
    /// Le nom servi par le Bring, sinon celui que les caches connaissent, sinon « Quelqu'un ».
    @MainActor static func name(of incoming: BringIncoming) -> String {
        let known = KnownPeopleCache.shared.person(for: incoming.ring.fromUserId)
        return incoming.name ?? known?.name ?? known?.username
            ?? String(localized: "bring.incoming.someone", defaultValue: "Quelqu’un", bundle: .main)
    }

    @MainActor static func avatar(of incoming: BringIncoming) -> String? {
        incoming.avatarURL ?? KnownPeopleCache.shared.person(for: incoming.ring.fromUserId)?.avatarURL
    }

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

    static func notSent(_ text: String) -> String {
        String(format: String(localized: "bring.reply.failed", defaultValue: "« %@ » n’est pas parti", bundle: .main), text)
    }

    static var writeInConversation: String {
        String(localized: "bring.incoming.openConversation", defaultValue: "Écrire dans la conversation", bundle: .main)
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
                BringRingHost(center: center, incoming: incoming)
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
