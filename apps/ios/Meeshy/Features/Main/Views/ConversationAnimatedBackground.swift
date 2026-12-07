//
//  ConversationAnimatedBackground.swift
//  Meeshy
//
//  Migrated from v1 to v2 design system.
//  Composable animated background for conversations:
//  - Base animation from conversation type (direct, group, community, global)
//  - Encryption overlay (server-side or E2EE)
//  - Multilingual overlay (orbiting flags)
//  - Floating particles + wave overlay
//

import SwiftUI
import MeeshySDK
import MeeshyUI
import os

// MARK: - Mesure (#22107)

/// Ce que le fond coûte à l'ouverture du fil, lisible dans Instruments (Points of Interest) :
/// un événement par évaluation du décor, un intervalle de la création de l'écran à son apparition.
nonisolated enum ConversationBackgroundSignposts {
    static let signposter = OSSignposter(subsystem: "me.meeshy.app", category: .pointsOfInterest)
    static let body: StaticString = "ConversationBackground.body"
    static let firstRender: StaticString = "Conversation.firstRender"
}

/// Qui entend chaque évaluation du décor : le signpost en production, un compteur sous test.
/// Une CLASSE : l'environnement la compare par identité, une fermeture nue y paraîtrait neuve
/// à chaque rendu et réévaluerait le décor qu'elle observe.
final class ConversationDecorEvaluationProbe {
    let record: () -> Void

    init(record: @escaping () -> Void) {
        self.record = record
    }

    nonisolated deinit {}

    static let signpost = ConversationDecorEvaluationProbe {
        ConversationBackgroundSignposts.signposter.emitEvent(ConversationBackgroundSignposts.body)
        Logger.ui.debug("perf:ios.background.decor")
    }
}

private struct ConversationDecorEvaluationProbeKey: EnvironmentKey {
    static let defaultValue = ConversationDecorEvaluationProbe.signpost
}

extension EnvironmentValues {
    var conversationDecorProbe: ConversationDecorEvaluationProbe {
        get { self[ConversationDecorEvaluationProbeKey.self] }
        set { self[ConversationDecorEvaluationProbeKey.self] = newValue }
    }
}

/// L'intervalle `Conversation.firstRender` : ouvert à la première évaluation du fond, fermé à son
/// apparition, une seule fois par écran.
@MainActor
final class ConversationFirstRenderMark {
    private var interval: OSSignpostIntervalState?
    private var startedAt: CFTimeInterval = 0
    private var settled = false

    nonisolated deinit {}

    func begin() {
        guard interval == nil, !settled else { return }
        startedAt = CACurrentMediaTime()
        interval = ConversationBackgroundSignposts.signposter.beginInterval(ConversationBackgroundSignposts.firstRender)
    }

    func end() {
        guard let interval else { return }
        ConversationBackgroundSignposts.signposter.endInterval(ConversationBackgroundSignposts.firstRender, interval)
        let ms = Int(((CACurrentMediaTime() - startedAt) * 1000).rounded())
        Logger.ui.info("perf:ios.conversation.firstRender durationMs=\(ms, privacy: .public)")
        self.interval = nil
        settled = true
    }
}

// MARK: - Configuration

struct ConversationBackgroundConfig: nonisolated Equatable {
    let conversationType: Conversation.ConversationType
    let isEncrypted: Bool
    let isE2EEncrypted: Bool
    let memberCount: Int
    let topLanguages: [String]
    let accentHex: String
    let secondaryHex: String
    let isDarkMode: Bool
    let groupEndHex: String
    let groupColorFadeDuration: Double

    var accentColor: Color { Color(hex: accentHex) }
    var secondaryColor: Color { Color(hex: secondaryHex) }
    var groupStartColor: Color { Color(hex: accentHex) }
    var groupEndColor: Color { Color(hex: groupEndHex) }

    init(
        conversationType: Conversation.ConversationType = .direct,
        isEncrypted: Bool = false,
        isE2EEncrypted: Bool = false,
        memberCount: Int = 2,
        topLanguages: [String] = [],
        accentHex: String = MeeshyColors.brandPrimaryHex,
        secondaryHex: String = MeeshyColors.indigo400Hex,
        isDarkMode: Bool = ThemeManager.shared.mode.isDark,
        groupEndHex: String? = nil,
        groupColorFadeDuration: Double = 10.0
    ) {
        self.conversationType = conversationType
        self.isEncrypted = isEncrypted
        self.isE2EEncrypted = isE2EEncrypted
        self.memberCount = memberCount
        self.topLanguages = topLanguages
        self.accentHex = accentHex
        self.secondaryHex = secondaryHex
        self.isDarkMode = isDarkMode
        self.groupEndHex = groupEndHex ?? "9933CC"
        self.groupColorFadeDuration = groupColorFadeDuration
    }

    /// Create config from a v2 Conversation model
    init(from conversation: Conversation, isDarkMode: Bool = ThemeManager.shared.mode.isDark, topLanguages: [String] = []) {
        self.conversationType = conversation.type
        self.isEncrypted = conversation.encryptionMode != nil
        self.isE2EEncrypted = conversation.encryptionMode == "e2ee"
        self.memberCount = conversation.memberCount
        self.topLanguages = topLanguages
        let palette = conversation.displayPalette(isDark: isDarkMode)
        self.accentHex = palette.primary
        self.secondaryHex = palette.secondary
        self.isDarkMode = isDarkMode
        self.groupEndHex = palette.accent
        self.groupColorFadeDuration = 10.0
    }

    // MARK: - Computed

    var baseAnimationStyle: BaseAnimationStyle {
        switch conversationType {
        case .direct:
            return .intimate
        case .group:
            return .group
        case .community:
            return .community
        case .public, .global, .channel, .broadcast:
            return .global
        case .bot:
            return .intimate
        }
    }

    var showEncryptionOverlay: Bool {
        isEncrypted || isE2EEncrypted
    }

    var showMultilingualOverlay: Bool {
        topLanguages.count >= 3
    }

    enum BaseAnimationStyle {
        case intimate
        case group
        case community
        case global
    }

    /// Master switch for the conversation background's continuous animations.
    /// Disabled by product decision (battery): the parent's four `repeatForever`
    /// animations PLUS each decorative sub-component's own pulse/orbit
    /// re-evaluated SwiftUI bodies at up to 120 Hz (ProMotion) the entire time a
    /// conversation was open — pegging the main thread and heating the device
    /// (`ConversationAnimatedBackground.body` was the
    /// hottest app symbol). When `false`, every animation kickoff early-returns
    /// and the background renders its STATIC resting composition (gradient +
    /// overlays at phase 0). Flip to `true` — or drive it from a scroll/typing
    /// signal — to re-arm motion.
    static let animationsEnabled = false
}

// MARK: - Main View

struct ConversationAnimatedBackground: View, nonisolated Equatable {
    @State private var delayed = DelayedActions()
    let config: ConversationBackgroundConfig

    @State private var animate = false
    @State private var wavePhase: CGFloat = 0
    @State private var orbitPhase: CGFloat = 0
    @State private var groupColorPhase: Bool = false
    @State private var restingSize: CGSize = .zero

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var userForcedReduceMotion
    @Environment(\.conversationDecorProbe) private var decorProbe
    /// Honour both the OS Reduce Motion switch and the in-app override, exactly
    /// as `SkeletonView` does. When set, the four continuous `repeatForever`
    /// background animations never start — the conversation keeps a calm static
    /// gradient, saving GPU/CPU/battery the whole time it is on screen.
    private var reduceMotion: Bool { systemReduceMotion || userForcedReduceMotion }

    /// L'hôte le monte `.equatable()` : un écran qui se redessine sans changer la configuration
    /// ne réévalue même pas le lecteur de géométrie (#22107).
    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.config == rhs.config
    }

    /// Le décor se peint par `ConversationBackgroundDecor`, comparé par clé (#22107) : un écran
    /// qui se redessine pour autre chose (en-tête, messages, clavier) ne réévalue pas ses calques
    /// tant que la configuration, la taille au point près et les phases n'ont pas changé.
    ///
    /// La taille se LIT par `onGeometryChange` et se garde en état, jamais dans un
    /// `GeometryReader` : la closure d'un lecteur de géométrie se rejoue à chaque rendu de
    /// l'hôte, et SwiftUI y réévaluait le décor sans consulter son `==` (mesuré sur iOS 27,
    /// #22107). Le plancher opaque tient la place tant que la taille n'est pas lue.
    var body: some View {
        MeeshyColors.backgroundPrimary(isDark: config.isDarkMode)
            .onGeometryChange(for: CGSize.self) { ConversationBackgroundDecor.restingSize($0.size) } action: { restingSize = $0 }
            .overlay {
                if restingSize != .zero {
                    ConversationBackgroundDecor(
                        config: config,
                        size: restingSize,
                        animate: animate,
                        wavePhase: wavePhase,
                        orbitPhase: orbitPhase,
                        groupColorPhase: groupColorPhase,
                        probe: decorProbe
                    )
                    .equatable()
                }
            }
            .ignoresSafeArea()
            .accessibilityHidden(true)
            .onAppear { startAnimations() }
            .onDisappear { stopAnimations() }
    }

    // MARK: - Animation Control

    private func startAnimations() {
        // Background animation disabled by product decision (battery) OR Reduce
        // Motion (OS / in-app): never kick off the four continuous repeatForever
        // animations — leave the static gradient/overlays at their resting state.
        guard ConversationBackgroundConfig.animationsEnabled, !reduceMotion else { return }
        animate = false
        wavePhase = 0
        orbitPhase = 0
        groupColorPhase = false

        delayed.run(after: .milliseconds(100)) {
            withAnimation(.easeInOut(duration: 2.5).repeatForever(autoreverses: true)) {
                animate = true
            }
            withAnimation(.linear(duration: 6).repeatForever(autoreverses: false)) {
                wavePhase = .pi * 2
            }
            withAnimation(.linear(duration: 20).repeatForever(autoreverses: false)) {
                orbitPhase = .pi * 2
            }
            withAnimation(.easeInOut(duration: config.groupColorFadeDuration).repeatForever(autoreverses: true)) {
                groupColorPhase = true
            }
        }
    }

    private func stopAnimations() {
        var t = Transaction()
        t.disablesAnimations = true
        withTransaction(t) {
            animate = false
            wavePhase = 0
            orbitPhase = 0
            groupColorPhase = false
        }
    }
}

// MARK: - Decor

/// Les calques du fond, figés à des phases données. `Equatable` par clé — configuration, taille
/// arrondie au point, phases — pour que SwiftUI ne réévalue pas la quarantaine de calques à chaque
/// rendu de l'écran qui les porte (#22107). La conformité est `nonisolated` : isolée au fil principal
/// (l'isolement par défaut du module), SwiftUI ne s'en servait pas, et le décor repassait 24 à 28 fois
/// sur une même clé à l'ouverture d'une conversation, mesuré au simulateur. La sonde arrive en valeur
/// et n'entre pas dans la clé.
struct ConversationBackgroundDecor: View, nonisolated Equatable {
    let config: ConversationBackgroundConfig
    let size: CGSize
    let animate: Bool
    let wavePhase: CGFloat
    let orbitPhase: CGFloat
    let groupColorPhase: Bool
    let probe: ConversationDecorEvaluationProbe

    nonisolated static func restingSize(_ size: CGSize) -> CGSize {
        CGSize(width: size.width.rounded(), height: size.height.rounded())
    }

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.config == rhs.config
            && lhs.size == rhs.size
            && lhs.animate == rhs.animate
            && lhs.wavePhase == rhs.wavePhase
            && lhs.orbitPhase == rhs.orbitPhase
            && lhs.groupColorPhase == rhs.groupColorPhase
    }

    private var currentGroupColor: Color {
        groupColorPhase ? config.groupEndColor : config.groupStartColor
    }

    // Décor animé de la conversation (rendu à 0.12 d'opacité derrière le contenu).
    // Doctrine : tous les glyphes de ce fichier (cœurs, `person.fill`, globe,
    // cadenas/boucliers/enveloppes, emojis drapeaux…) sont **purement décoratifs** et
    // gardent des tailles `.system(size:)` **fixes on purpose** (ils composent des
    // animations en couches à positions absolues ; les faire scaler avec le Dynamic Type
    // déformerait le décor). Tout le fond est `.accessibilityHidden(true)` pour que
    // VoiceOver ne lise jamais les symboles/drapeaux ambiants.
    var body: some View {
        let _ = probe.record()
        ZStack {
            // Plancher opaque, sous le dégradé lui-même : les cinq calques
            // de décor empilés au-dessus sont tous en `opacity(0.12)`, et
            // il suffirait qu'un futur calque de BASE reprenne un alpha
            // pour re-trouer le fond. Cette couche rend la translucidité
            // impossible par construction, quel que soit ce qu'on empile.
            MeeshyColors.backgroundPrimary(isDark: config.isDarkMode)

            baseGradient

            baseAnimation(in: size)
                .opacity(0.12)

            if config.showEncryptionOverlay {
                encryptionOverlay(in: size)
                    .opacity(0.12)
            }

            if config.showMultilingualOverlay {
                multilingualOverlay(in: size)
                    .opacity(0.12)
            }

            floatingParticles(in: size)
                .opacity(0.12)

            wavesOverlay(in: size)
                .opacity(0.12)
        }
        .drawingGroup()
    }

    // MARK: - Base Gradient

    /// Substrat OPAQUE du fil — foncé en sombre, clair en clair.
    ///
    /// Le dégradé teintait l'accent par ALPHA (`accent.opacity(0.08)`,
    /// `Color.white.opacity(0.92)`) : en clair, huit pour cent du fond de la vue
    /// parente traversaient le fil, et la même teinte alpha trouait le milieu du
    /// dégradé sombre. Un fond de conversation doit être un fond — les bulles s'y
    /// posent, les médias s'y découpent, et rien de ce qui vit derrière l'écran ne
    /// doit s'y deviner.
    ///
    /// Les mêmes teintes sont donc COMPOSÉES en amont, à poids égal, sur la
    /// couleur de base : la lecture visuelle est inchangée, l'alpha disparaît.
    /// `DynamicColorGenerator.blendTwo` est le mélangeur du dépôt — n'en écrire
    /// aucun autre.
    private static func tinted(_ base: String, with accentHex: String, amount: Double) -> Color {
        Color(hex: DynamicColorGenerator.blendTwo(
            accentHex, weight1: amount,
            base, weight2: 1 - amount
        ))
    }

    private var baseGradient: some View {
        let accent = config.accentHex
        return LinearGradient(
            colors: config.isDarkMode ? [
                Color(hex: "0F0C29"),
                Self.tinted("0F0C29", with: accent, amount: 0.12),
                Color(hex: "24243E")
            ] : [
                Self.tinted("FFFFFF", with: accent, amount: 0.08),
                Color(hex: "FFFFFF"),
                Self.tinted("FFFFFF", with: accent, amount: 0.05)
            ],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }

    // MARK: - Base Animation (Layer 1)

    @ViewBuilder
    private func baseAnimation(in size: CGSize) -> some View {
        switch config.baseAnimationStyle {
        case .intimate:
            intimateAnimation(in: size)
        case .group:
            groupAnimation(in: size)
        case .community:
            communityAnimation(in: size)
        case .global:
            globalAnimation(in: size)
        }
    }

    // MARK: - Intimate Animation (1:1 Direct)

    private func intimateAnimation(in size: CGSize) -> some View {
        let centerY = size.height * 0.4
        let centerX = size.width * 0.5
        let circleSize: CGFloat = 100
        let circleSpacing: CGFloat = animate ? -15 : -5

        let leftColor = config.accentColor
        let rightColor = config.secondaryColor

        return ZStack {
            // Connection lines to viewport edges
            Rectangle()
                .fill(
                    LinearGradient(
                        colors: [
                            leftColor.opacity(0.05),
                            leftColor.opacity(animate ? 0.18 : 0.10)
                        ],
                        startPoint: .leading,
                        endPoint: .trailing
                    )
                )
                .frame(width: centerX - circleSize / 2 + 20, height: animate ? 6 : 4)
                .position(x: (centerX - circleSize / 2 + 20) / 2, y: centerY)

            Rectangle()
                .fill(
                    LinearGradient(
                        colors: [
                            rightColor.opacity(animate ? 0.18 : 0.10),
                            rightColor.opacity(0.05)
                        ],
                        startPoint: .leading,
                        endPoint: .trailing
                    )
                )
                .frame(width: size.width - centerX - circleSize / 2 + 20, height: animate ? 6 : 4)
                .position(x: centerX + circleSize / 2 - 20 + (size.width - centerX - circleSize / 2 + 20) / 2, y: centerY)

            // Outer glow rings
            HStack(spacing: circleSpacing + 40) {
                Circle()
                    .fill(
                        RadialGradient(
                            colors: [leftColor.opacity(0.18), leftColor.opacity(0.08), Color.clear],
                            center: .center, startRadius: 35, endRadius: 80
                        )
                    )
                    .frame(width: 160, height: 160)
                    .scaleEffect(animate ? 1.12 : 0.95)

                Circle()
                    .fill(
                        RadialGradient(
                            colors: [rightColor.opacity(0.18), rightColor.opacity(0.08), Color.clear],
                            center: .center, startRadius: 35, endRadius: 80
                        )
                    )
                    .frame(width: 160, height: 160)
                    .scaleEffect(animate ? 0.95 : 1.12)
            }
            .position(x: centerX, y: centerY)

            intimatePair(circleSize: circleSize, spacing: circleSpacing)
                .position(x: centerX, y: centerY)
        }
        .animation(.easeInOut(duration: 3).repeatForever(autoreverses: true), value: animate)
    }

    /// Les deux cercles, leur point d'union, les cœurs et les silhouettes, centrés sur l'origine du couple.
    private func intimatePair(circleSize: CGFloat, spacing circleSpacing: CGFloat) -> some View {
        let leftColor = config.accentColor
        let rightColor = config.secondaryColor

        return ZStack {
            // Two circles close together
            HStack(spacing: circleSpacing) {
                Circle()
                    .fill(leftColor.opacity(0.20))
                    .frame(width: circleSize, height: circleSize)
                    .overlay(Circle().stroke(leftColor.opacity(0.30), lineWidth: 3))
                    .scaleEffect(animate ? 1.10 : 0.94)

                Circle()
                    .fill(rightColor.opacity(0.20))
                    .frame(width: circleSize, height: circleSize)
                    .overlay(Circle().stroke(rightColor.opacity(0.30), lineWidth: 3))
                    .scaleEffect(animate ? 0.94 : 1.10)
            }

            // Connection energy at union point
            Circle()
                .fill(
                    RadialGradient(
                        colors: [
                            Color.white.opacity(animate ? 0.25 : 0.12),
                            leftColor.opacity(0.15),
                            rightColor.opacity(0.15),
                            Color.clear
                        ],
                        center: .center, startRadius: 5, endRadius: animate ? 40 : 25
                    )
                )
                .frame(width: 80, height: 80)

            // Floating hearts
            ForEach(0..<6, id: \.self) { i in
                Image(systemName: "heart.fill")
                    .font(.system(size: 12 + CGFloat(i % 3) * 4))
                    .foregroundColor(
                        i % 2 == 0 ? leftColor.opacity(0.20) : rightColor.opacity(0.20)
                    )
                    .offset(
                        x: cos(CGFloat(i) * .pi * 2 / 6 + (animate ? 0.5 : 0)) * (60 + CGFloat(i % 2) * 30),
                        y: sin(CGFloat(i) * .pi * 2 / 6 + (animate ? 0.5 : 0)) * (40 + CGFloat(i % 2) * 20)
                    )
            }

            // User icons inside circles
            HStack(spacing: circleSpacing) {
                Image(systemName: "person.fill")
                    .font(.system(size: 36))
                    .foregroundColor(leftColor.opacity(0.35))

                Image(systemName: "person.fill")
                    .font(.system(size: 36))
                    .foregroundColor(rightColor.opacity(0.35))
            }
        }
    }

    // MARK: - Group Animation

    private func groupAnimation(in size: CGSize) -> some View {
        ZStack {
            // Pulse rings from center
            ForEach(0..<3, id: \.self) { i in
                ConvBgPulseRing(index: i, color: currentGroupColor)
            }
            .offset(x: animate ? 8 : -8, y: animate ? 5 : -5)
            .animation(.easeInOut(duration: 3.5).repeatForever(autoreverses: true), value: animate)

            // Central pulsing circle
            groupCentralCircle
                .offset(x: animate ? 8 : -8, y: animate ? 5 : -5)
                .animation(.easeInOut(duration: 3.5).repeatForever(autoreverses: true), value: animate)

            // Fixed placeholder avatars in orbit
            groupFixedAvatars

            // Members badge
            groupMembersBadge
        }
        .position(x: size.width / 2, y: size.height * 0.4)
    }

    private var groupCentralCircle: some View {
        ZStack {
            Circle()
                .fill(
                    RadialGradient(
                        colors: [
                            currentGroupColor.opacity(animate ? 0.20 : 0.10),
                            currentGroupColor.opacity(animate ? 0.08 : 0.03),
                            Color.clear
                        ],
                        center: .center, startRadius: 25, endRadius: animate ? 80 : 65
                    )
                )
                .frame(width: 160, height: 160)
                .animation(.easeInOut(duration: 2.5).repeatForever(autoreverses: true), value: animate)

            Circle()
                .stroke(currentGroupColor.opacity(animate ? 0.35 : 0.20), lineWidth: 3)
                .frame(width: 75, height: 75)
                .scaleEffect(animate ? 1.12 : 0.92)
                .animation(.easeInOut(duration: 2.0).repeatForever(autoreverses: true), value: animate)

            Circle()
                .fill(currentGroupColor.opacity(animate ? 0.12 : 0.06))
                .frame(width: 65, height: 65)
                .scaleEffect(animate ? 1.08 : 0.94)
                .animation(.easeInOut(duration: 2.2).repeatForever(autoreverses: true), value: animate)

            Image(systemName: "person.3.fill")
                .font(.system(size: 24))
                .foregroundStyle(currentGroupColor.opacity(0.40))
        }
    }

    private var groupFixedAvatars: some View {
        let avatarCount = min(max(2, Int(Double(config.memberCount) * 0.5)), 8)
        return ZStack {
            ForEach(0..<avatarCount, id: \.self) { i in
                ConvBgFixedAvatar(
                    index: i,
                    totalCount: avatarCount,
                    color: currentGroupColor
                )
            }
        }
    }

    private var groupMembersBadge: some View {
        let avatarCount = min(max(2, Int(Double(config.memberCount) * 0.5)), 8)
        return Group {
            if config.memberCount > avatarCount {
                Text("+\(config.memberCount - avatarCount)")
                    .font(.system(size: MeeshyFont.labelSize, weight: .bold))
                    .foregroundStyle(currentGroupColor.opacity(0.50))
                    .padding(.horizontal, MeeshySpacing.smPlus)
                    .padding(.vertical, 5)
                    .background(Capsule().fill(currentGroupColor.opacity(0.12)))
                    .offset(y: 60)
            }
        }
    }

    // MARK: - Community Animation

    private func communityAnimation(in size: CGSize) -> some View {
        ZStack {
            ForEach(0..<4, id: \.self) { i in
                Circle()
                    .stroke(config.accentColor.opacity(0.20 - Double(i) * 0.03), lineWidth: MeeshyBorder.strong)
                    .frame(width: 70 + CGFloat(i) * 50, height: 70 + CGFloat(i) * 50)
                    .scaleEffect(animate ? 1.15 : 0.9)
                    .animation(
                        .easeOut(duration: 2.5)
                        .repeatForever(autoreverses: false)
                        .delay(Double(i) * 0.25),
                        value: animate
                    )
            }

            Image(systemName: "person.3.fill")
                .font(.system(size: 35))
                .foregroundColor(config.accentColor.opacity(0.25))
                .scaleEffect(animate ? 1.1 : 0.9)
        }
        .position(x: size.width * 0.5, y: size.height * 0.35)
    }

    // MARK: - Global Animation

    private func globalAnimation(in size: CGSize) -> some View {
        ZStack {
            ForEach(0..<4, id: \.self) { i in
                ConvBgGlobePulseRing(index: i, color: config.accentColor)
            }

            globeCore

            ForEach(0..<3, id: \.self) { i in
                ConvBgSatellite(index: i, color: config.accentColor)
            }
        }
        .position(x: size.width / 2, y: size.height * 0.4)
    }

    private var globeCore: some View {
        ZStack {
            Circle()
                .fill(
                    RadialGradient(
                        colors: [
                            config.accentColor.opacity(animate ? 0.18 : 0.08),
                            config.accentColor.opacity(animate ? 0.06 : 0.02),
                            Color.clear
                        ],
                        center: .center, startRadius: 35, endRadius: animate ? 90 : 75
                    )
                )
                .frame(width: 180, height: 180)
                .animation(.easeInOut(duration: 2.5).repeatForever(autoreverses: true), value: animate)

            Circle()
                .stroke(config.accentColor.opacity(animate ? 0.22 : 0.12), lineWidth: MeeshyBorder.strong)
                .frame(width: 110, height: 110)
                .scaleEffect(animate ? 1.05 : 0.95)
                .animation(.easeInOut(duration: 2).repeatForever(autoreverses: true), value: animate)

            Image(systemName: "globe.europe.africa.fill")
                .font(.system(size: 90))
                .foregroundColor(config.accentColor.opacity(0.30))
                .rotationEffect(.degrees(animate ? 5 : -5))
                .animation(.easeInOut(duration: 4).repeatForever(autoreverses: true), value: animate)
        }
    }

    // MARK: - Encryption Overlay (Layer 2)

    private func encryptionOverlay(in size: CGSize) -> some View {
        let isE2EE = config.isE2EEncrypted

        return ZStack {
            ForEach(0..<6, id: \.self) { i in
                Image(systemName: isE2EE ? "lock.shield.fill" : "lock.fill")
                    .font(.system(size: MeeshyIconSize.sm))
                    .foregroundColor(config.accentColor.opacity(0.35))
                    .offset(
                        x: cos(CGFloat(i) * .pi / 3 + orbitPhase * 0.2) * (animate ? 110 : 90),
                        y: sin(CGFloat(i) * .pi / 3 + orbitPhase * 0.2) * (animate ? 80 : 65)
                    )
            }

            if isE2EE {
                VStack {
                    HStack {
                        Spacer()
                        Image(systemName: "shield.checkered")
                            .font(.system(size: 40))
                            .foregroundColor(config.accentColor.opacity(0.18))
                            .scaleEffect(animate ? 1.1 : 0.95)
                    }
                    Spacer()
                }
                .padding(40)
            }

            if !isE2EE {
                ForEach(0..<4, id: \.self) { i in
                    ZStack {
                        Image(systemName: "envelope.fill")
                            .font(.system(size: MeeshyIconSize.md))
                            .foregroundColor(config.accentColor.opacity(0.20))
                        Circle()
                            .fill(config.accentColor.opacity(0.30))
                            .frame(width: 6, height: 6)
                            .offset(y: 5)
                    }
                    .offset(
                        x: CGFloat([-100, 80, -60, 110][i]),
                        y: animate ? CGFloat([30, -50, 80, -30][i]) : CGFloat([50, -30, 100, -10][i])
                    )
                    .rotationEffect(.degrees(Double([-8, 12, -5, 15][i])))
                }
            }
        }
        .position(x: size.width * 0.5, y: size.height * 0.35)
        .animation(.easeInOut(duration: 3.5).repeatForever(autoreverses: true), value: animate)
    }

    // MARK: - Multilingual Overlay (Layer 4)

    private func multilingualOverlay(in size: CGSize) -> some View {
        let flags = config.topLanguages.prefix(10).map { languageToFlag($0) }
        let flagCount = flags.count

        return ZStack {
            ForEach(0..<flagCount, id: \.self) { i in
                Text(flags[i])
                    .font(MeeshyFont.emoji(24))
                    .shadow(color: .black.opacity(0.15), radius: 2)
                    .offset(
                        x: cos(CGFloat(i) * .pi * 2 / CGFloat(flagCount) + orbitPhase) * (size.width * 0.35),
                        y: sin(CGFloat(i) * .pi * 2 / CGFloat(flagCount) + orbitPhase) * (size.height * 0.25)
                    )
                    .opacity(0.75)
            }

            VStack {
                Spacer()
                HStack {
                    Spacer()
                    Image(systemName: "character.bubble")
                        .font(.system(size: 25))
                        .foregroundColor(config.accentColor.opacity(0.25))
                        .scaleEffect(animate ? 1.1 : 0.9)
                }
            }
            .padding(30)
        }
        .position(x: size.width * 0.5, y: size.height * 0.5)
        .animation(.easeInOut(duration: 3).repeatForever(autoreverses: true), value: animate)
    }

    // MARK: - Floating Particles (Layer 5)

    private func floatingParticles(in size: CGSize) -> some View {
        ZStack {
            ForEach(0..<10, id: \.self) { i in
                Circle()
                    .fill(config.accentColor.opacity(0.08))
                    .frame(width: 15 + CGFloat(i % 4) * 12)
                    .blur(radius: 8)
                    .offset(
                        x: CGFloat(i % 4) * size.width / 4 - size.width / 2 + 60,
                        y: animate
                            ? CGFloat(i / 4) * size.height / 3 - 25
                            : CGFloat(i / 4) * size.height / 3 + 25
                    )
                    .animation(
                        .easeInOut(duration: 4 + Double(i % 3))
                        .repeatForever(autoreverses: true)
                        .delay(Double(i) * 0.1),
                        value: animate
                    )
            }
        }
    }

    // MARK: - Waves Overlay (Layer 6)

    private func wavesOverlay(in size: CGSize) -> some View {
        VStack {
            Spacer()
            ZStack {
                ConvBgWaveShape(phase: wavePhase, amplitude: 10, frequency: 1.5)
                    .fill(config.accentColor.opacity(0.08))
                    .frame(height: 60)

                ConvBgWaveShape(phase: wavePhase + .pi, amplitude: 7, frequency: 2)
                    .fill(config.accentColor.opacity(0.05))
                    .frame(height: 45)
                    .offset(y: 10)
            }
        }
    }

    // MARK: - Helpers

    private func languageToFlag(_ code: String) -> String {
        let flagMap: [String: String] = [
            "fr": "\u{1F1EB}\u{1F1F7}", "en": "\u{1F1EC}\u{1F1E7}", "es": "\u{1F1EA}\u{1F1F8}", "de": "\u{1F1E9}\u{1F1EA}",
            "pt": "\u{1F1F5}\u{1F1F9}", "it": "\u{1F1EE}\u{1F1F9}", "zh": "\u{1F1E8}\u{1F1F3}", "ja": "\u{1F1EF}\u{1F1F5}",
            "ko": "\u{1F1F0}\u{1F1F7}", "ar": "\u{1F1F8}\u{1F1E6}", "ru": "\u{1F1F7}\u{1F1FA}", "hi": "\u{1F1EE}\u{1F1F3}",
            "bn": "\u{1F1E7}\u{1F1E9}", "sw": "\u{1F1F9}\u{1F1FF}", "tr": "\u{1F1F9}\u{1F1F7}", "vi": "\u{1F1FB}\u{1F1F3}",
            "th": "\u{1F1F9}\u{1F1ED}", "nl": "\u{1F1F3}\u{1F1F1}", "pl": "\u{1F1F5}\u{1F1F1}", "uk": "\u{1F1FA}\u{1F1E6}",
            "he": "\u{1F1EE}\u{1F1F1}", "el": "\u{1F1EC}\u{1F1F7}", "cs": "\u{1F1E8}\u{1F1FF}", "ro": "\u{1F1F7}\u{1F1F4}",
            "hu": "\u{1F1ED}\u{1F1FA}", "sv": "\u{1F1F8}\u{1F1EA}", "da": "\u{1F1E9}\u{1F1F0}", "fi": "\u{1F1EB}\u{1F1EE}",
            "no": "\u{1F1F3}\u{1F1F4}", "id": "\u{1F1EE}\u{1F1E9}", "ms": "\u{1F1F2}\u{1F1FE}", "tl": "\u{1F1F5}\u{1F1ED}"
        ]
        return flagMap[code.lowercased()] ?? "\u{1F3F3}\u{FE0F}"
    }
}

// MARK: - Components & Previews (see ConversationBackgroundComponents.swift)
