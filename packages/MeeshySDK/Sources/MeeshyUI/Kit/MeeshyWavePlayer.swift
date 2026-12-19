import SwiftUI
import MeeshySDK

/// **Le lecteur d'onde (K35)** : un disque pour lire, une onde qui se remplit et
/// respire, une durée contourée en son centre. Dès qu'une lecture existe, un
/// anneau (K09) entoure le disque depuis midi dans le sens horaire, son
/// pourcentage posé à midi (#21526). L'anneau est INSCRIT dans le cadre du
/// disque, qui se resserre pour lui : rien ne sort de la rangée, donc rien n'est
/// rogné par la carte qui porte le lecteur. Le même lecteur pour une voix, un
/// vocal, le son d'une story.
///
/// Agnostique : des valeurs (`samples`, `progress`, `isPlaying`, `duration`), deux
/// gestes (`onToggle`, `onScrub`). Il ne joue rien, ne charge rien, n'ouvre aucun
/// fichier ; l'hôte décide qu'un seul son joue à la fois. Deux éléments pour le
/// lecteur d'écran : le disque (bouton nommé) et l'onde (valeur « 0:05 sur 0:09 »).
public struct MeeshyWavePlayer<Trailing: View>: View {
    private let label: String
    private let samples: [Float]
    private let progress: Double
    private let isPlaying: Bool
    private let duration: Double
    private let tint: Color?
    private let size: MeeshyWavePlayerSize
    private let phase: MeeshyWavePlayerPhase
    private let clock: MeeshyWavePlayerClock
    private let onToggle: () -> Void
    private let onScrub: ((Double) -> Void)?
    private let onScrubbingChange: ((Bool) -> Void)?
    private let trailing: Trailing

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.layoutDirection) private var layoutDirection
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }
    @Environment(\.locale) private var locale
    @State private var scrubLaw = MeeshyWaveScrubLaw()
    @GestureState private var isTouching = false
    private var scrubFraction: Double? { scrubLaw.fraction }
    private var acceptsScrub: Bool { onScrub != nil && isEnabled && phase == .ready }

    public init(label: String,
                samples: [Float] = [],
                progress: Double,
                isPlaying: Bool,
                duration: Double,
                tint: Color? = nil,
                size: MeeshyWavePlayerSize = .row,
                phase: MeeshyWavePlayerPhase = .ready,
                clock: MeeshyWavePlayerClock = .remaining,
                onToggle: @escaping () -> Void,
                onScrub: ((Double) -> Void)? = nil,
                onScrubbingChange: ((Bool) -> Void)? = nil,
                @ViewBuilder trailing: () -> Trailing) {
        self.label = label
        self.samples = samples
        self.progress = progress
        self.isPlaying = isPlaying
        self.duration = duration
        self.tint = tint
        self.size = size
        self.phase = phase
        self.clock = clock
        self.onToggle = onToggle
        self.onScrub = onScrub
        self.onScrubbingChange = onScrubbingChange
        self.trailing = trailing()
    }

    public var body: some View {
        let shown = MeeshyWaveBarsLaw.displayedProgress(progress: progress, scrubFraction: scrubFraction)
        let recipe = MeeshyWavePlayerRecipe.resolve(size: size, phase: phase, isPlaying: isPlaying, progress: shown,
                                                    isScrubbing: scrubFraction != nil, isEnabled: isEnabled,
                                                    reduceMotion: reduceMotion)
        HStack(spacing: recipe.gap) {
            disc(recipe: recipe, shown: shown)
            wave(recipe: recipe, shown: shown)
            trailing
        }
        .frame(minHeight: recipe.rowHeight)
        .opacity(recipe.opacity)
        .adaptiveOnChange(of: isTouching) { _, touching in if !touching { cancelScrub() } }
        .adaptiveOnChange(of: acceptsScrub) { _, accepts in if !accepts { cancelScrub() } }
        .onDisappear { cancelScrub() }
    }

    private func cancelScrub() {
        if scrubLaw.cancel() { onScrubbingChange?(false) }
    }

    private var accent: Color { tint ?? .accentColor }
    private var glassTone: MeeshyGlassTone { colorScheme == .dark ? .deep : .onLight }

    // MARK: - Disque

    @ViewBuilder
    private func disc(recipe: MeeshyWavePlayerRecipe, shown: Double) -> some View {
        let diameter = CGFloat(recipe.discDiameter)
        let fill = CGFloat(recipe.discFillDiameter)
        if recipe.showsRing {
            MeeshyProgressRing(progress: nil, label: MeeshyWavePlayerWords.stateWord(.buffering, locale: locale),
                               diameter: diameter, tint: .solid(accent), showsPercent: false,
                               tone: glassTone)
        } else {
            Button(action: onToggle) {
                Image(meeshySymbol: recipe.glyph)
                    .font(MeeshyWavePlayerRecipe.glyphFont(size: recipe.glyphSize))
                    .foregroundStyle(MeeshyColors.indigo950)
                    .frame(width: diameter, height: diameter)
                    .background(Circle().fill(accent).frame(width: fill, height: fill))
            }
            .buttonStyle(MeeshyWaveDiscStyle(pressedScale: recipe.pressedScale, reduceMotion: reduceMotion))
            .frame(minWidth: MeeshyControlSize.tapTarget, minHeight: MeeshyControlSize.tapTarget)
            .disabled(!recipe.acceptsToggle)
            .accessibilityLabel(MeeshyWavePlayerWords.toggleLabel(label: label, isPlaying: isPlaying, locale: locale))
            .accessibilityValue(MeeshyWavePlayerWords.stateWord(recipe.phaseState, locale: locale) ?? "")
            .overlay { if recipe.showsProgressRing { progressRing(recipe: recipe, shown: shown) } }
            .animation(MeeshyMotion.animation(.rise, reduce: reduceMotion), value: recipe.showsProgressRing)
        }
    }

    /// L'anneau d'avancement, inscrit dans le cadre du disque ; son pourcentage
    /// repose à midi, sur le trait, sans sortir du cadre ni grossir avec la
    /// taille de texte. Décoratifs tous deux : l'onde dit la position.
    private func progressRing(recipe: MeeshyWavePlayerRecipe, shown: Double) -> some View {
        MeeshyProgressRing(progress: shown, label: nil, diameter: CGFloat(recipe.discDiameter),
                           tint: .solid(accent), showsPercent: false, tone: glassTone)
            .overlay(alignment: .top) {
                if let percent = AudioWaveformChipLaw.ringPercent(fraction: shown, total: duration) {
                    AudioOutlinedText(text: AudioWaveformChipLaw.percentText(percent, locale: locale),
                                      size: MeeshyFont.microSize, isDark: colorScheme == .dark)
                        .equatable()
                        .dynamicTypeSize(...AudioProgressRingRecipe.percentMaxDynamicTypeSize)
                        .accessibilityHidden(true)
                }
            }
            .allowsHitTesting(false)
    }

    // MARK: - Onde

    private func wave(recipe: MeeshyWavePlayerRecipe, shown: Double) -> some View {
        MeeshyWaveBars(samples: samples, progress: shown, isLive: recipe.barsAreLive, tint: accent, height: recipe.waveHeight)
            .scaleEffect(y: recipe.phaseState == .scrubbing ? recipe.scrubScale : 1)
            .frame(maxWidth: .infinity)
            .frame(height: recipe.scrubZoneHeight)
            .contentShape(Rectangle())
            .overlay(GeometryReader { proxy in
                Color.clear.contentShape(Rectangle())
                    .highPriorityGesture(scrubGesture(width: Double(proxy.size.width)))
                    .allowsHitTesting(onScrub != nil && recipe.acceptsScrub)
            })
            .overlay { clockLabel(shown: shown) }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label)
            .accessibilityValue(MeeshyWavePlayerWords.position(duration: duration, progress: shown, locale: locale))
            .modifier(MeeshyWaveAdjustable(isActive: onScrub != nil && recipe.acceptsScrub, progress: progress, onScrub: onScrub))
    }

    /// La durée, contourée au centre de l'onde : le reste en lecture, le total au
    /// repos. Elle reste lisible pendant un glissement, où elle suit le doigt, et
    /// le laisse passer.
    private func clockLabel(shown: Double) -> some View {
        AudioOutlinedText(text: MeeshyWavePlayerRecipe.clockText(duration: duration, progress: shown, isPlaying: isPlaying, clock: clock),
                          size: MeeshyFont.smallSize, isDark: colorScheme == .dark)
            .equatable()
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    private func scrubGesture(width: Double) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .updating($isTouching) { _, touching, _ in touching = true }
            .onChanged { value in
                guard acceptsScrub else { return }
                let fraction = MeeshyWaveBarsLaw.scrubFraction(locationX: Double(value.location.x), width: width,
                                                               isRightToLeft: layoutDirection == .rightToLeft)
                if scrubLaw.move(to: fraction) { onScrubbingChange?(true) }
            }
            .onEnded { value in
                let fraction = MeeshyWaveBarsLaw.scrubFraction(locationX: Double(value.location.x), width: width,
                                                               isRightToLeft: layoutDirection == .rightToLeft)
                let done = scrubLaw.finish(at: fraction, accepts: acceptsScrub)
                if let commit = done.commit, done.ended { onScrub?(commit) }
                if done.ended { onScrubbingChange?(false) }
            }
    }
}

public extension MeeshyWavePlayer where Trailing == EmptyView {
    init(label: String,
         samples: [Float] = [],
         progress: Double,
         isPlaying: Bool,
         duration: Double,
         tint: Color? = nil,
         size: MeeshyWavePlayerSize = .row,
         phase: MeeshyWavePlayerPhase = .ready,
         clock: MeeshyWavePlayerClock = .remaining,
         onToggle: @escaping () -> Void,
         onScrub: ((Double) -> Void)? = nil,
         onScrubbingChange: ((Bool) -> Void)? = nil) {
        self.init(label: label, samples: samples, progress: progress, isPlaying: isPlaying, duration: duration, tint: tint,
                  size: size, phase: phase, clock: clock, onToggle: onToggle, onScrub: onScrub,
                  onScrubbingChange: onScrubbingChange, trailing: { EmptyView() })
    }
}

/// Le disque s'enfonce à 0,94 dès le doigt posé ; rien d'autre ne bouge.
struct MeeshyWaveDiscStyle: ButtonStyle {
    let pressedScale: Double
    let reduceMotion: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduceMotion ? pressedScale : 1)
            .animation(MeeshyMotion.animation(.morph, reduce: reduceMotion), value: configuration.isPressed)
    }
}

/// L'onde se règle au clavier et au lecteur d'écran comme au doigt : par pas de 5 %.
struct MeeshyWaveAdjustable: ViewModifier {
    let isActive: Bool
    let progress: Double
    let onScrub: ((Double) -> Void)?

    func body(content: Content) -> some View {
        if isActive {
            content.accessibilityAdjustableAction { direction in
                let step = direction == .increment ? 0.05 : -0.05
                onScrub?(MeeshyWaveBarsLaw.normalized(progress + step))
            }
        } else {
            content
        }
    }
}
