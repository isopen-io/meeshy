import SwiftUI
import MeeshyUI
import MeeshySDK

// MARK: - Liquid Glass (product styling over the SDK Compatibility wrappers)

/// These are thin, app-side *styling* helpers: they encode Meeshy's product
/// choices (circle diameter, active→tint, red hang-up) and delegate the version
/// gating to the SDK `Compatibility/` layer (`adaptiveLiquidGlass` /
/// `adaptiveGlassProminent` / `AdaptiveGlassContainer`), which owns the real
/// `#available(iOS 26.0, *)` and the pre-iOS-26 fallback.
enum CallControlGlassMetrics {
    /// La distance sous laquelle deux verres voisins se fondent (iOS 26). Les
    /// boutons d'un appel sont espacés de plus : ils se composent ensemble sans
    /// jamais se confondre.
    static let containerSpacing: CGFloat = MeeshySpacing.sm
}

/// P15.5 — le ton du verre de l'appel. Un écran partagé par l'autre est un contenu clair :
/// le verre de l'en-tête, de la capsule, des sous-titres et de la pilule s'assombrit pour garder
/// le contraste (loi 3). La décision est pure ; la matière reste celle du SDK (`onLight`).
enum CallGlassTone {
    /// `nil` : le verre habituel. Un écran reçu tient la scène : la luminance de l'écran, quand
    /// on la mesure, dit le ton par la loi du SDK ; non mesurée, un écran partagé est pris pour
    /// clair (comme Android et le web), le seul pari qui garde l'encre blanche lisible.
    static func resolve(showsReceivedScreen: Bool, luminance: Double? = nil, previous: MeeshyGlassTone? = nil) -> MeeshyGlassTone? {
        guard showsReceivedScreen else { return nil }
        guard let luminance else { return .onLight }
        return MeeshyGlassTone.resolve(luminance: luminance, previous: previous)
    }

    /// Le voile sombre sous le verre : celui du repos, sauf sur un contenu clair, où il prend la
    /// mesure du SDK pour ce ton (jamais un second chiffre).
    static func veilOpacity(tone: MeeshyGlassTone?, resting: Double) -> Double {
        tone.flatMap { MeeshyGlassRecipe.liquidWash(tone: $0) } ?? resting
    }
}

private struct CallGlassToneKey: EnvironmentKey {
    static let defaultValue: MeeshyGlassTone? = nil
}

extension EnvironmentValues {
    /// Posé UNE fois, à la racine de l'appel : tout verre de l'écran d'appel le lit.
    var callGlassTone: MeeshyGlassTone? {
        get { self[CallGlassToneKey.self] }
        set { self[CallGlassToneKey.self] = newValue }
    }
}

/// Le voile sous un verre de l'appel, au ton de l'écran. Le passage de l'un à l'autre est un
/// fondu court (opacité seule), que « Réduire les animations » garde tel quel.
struct CallGlassVeil<S: Shape>: ViewModifier {
    let shape: S
    let resting: Double

    @Environment(\.callGlassTone) private var tone

    func body(content: Content) -> some View {
        let opacity = CallGlassTone.veilOpacity(tone: tone, resting: resting)
        return content
            .background(shape.fill(Color.black.opacity(opacity)))
            .animation(.easeInOut(duration: CallChromeVisibility.fadeDuration), value: opacity)
    }
}

/// Loi 18 · R2.11 · R3.12 · #17815 — le verre d'un bandeau de la pile du haut (carte d'accord et
/// capsule d'enregistrement, carte et capsule du cadre en direct) : `adaptiveLiquidGlass` par son
/// entrée du kit (`meeshyGlass`, ton `theme`) — Liquid Glass sur iOS 26, verre dessiné avant, plein
/// sous « Réduire la transparence » — sous le voile d'appel qui l'assombrit sur un contenu clair (loi 3).
struct CallBannerGlass<S: Shape>: ViewModifier {
    let shape: S

    func body(content: Content) -> some View {
        content
            .modifier(CallGlassVeil(shape: shape, resting: 0.22))
            .meeshyGlass(in: shape, tone: .theme)
    }
}

extension View {
    /// #17323 — Liquid Glass interactif sous iOS 26, verre dessiné avant. Active
    /// state tints the glass; inactive renders plain glass.
    func callControlGlass(diameter: CGFloat, isActive: Bool, tint: Color) -> some View {
        self
            .frame(width: diameter, height: diameter)
            .adaptiveLiquidGlass(in: Circle(), tint: isActive ? tint.opacity(MeeshyOpacity.strong) : nil, interactive: true)
    }

    /// #8742 — une puce d'ambiance du Montage : la même capsule de verre
    /// interactive, teintée quand elle est choisie.
    func callChipGlass(isActive: Bool, tint: Color) -> some View {
        adaptiveLiquidGlass(in: Capsule(), tint: isActive ? tint.opacity(MeeshyOpacity.strong) : nil, interactive: true)
    }

    /// Prominent red Liquid Glass circle for the hang-up button.
    func endCallGlass(diameter: CGFloat) -> some View {
        self
            .frame(width: diameter, height: diameter)
            .adaptiveGlassProminent(in: Circle(), tint: MeeshyColors.error)
    }

    /// #8394 — le verre d'un GROUPE flottant qui ne porte AUCUN bouton de verre
    /// (bandeau de sous-titres, puce de durée, légende de la scène). Un voile
    /// sombre sous le contenu garde le verre lisible sur une image claire
    /// (écran partagé, document filmé).
    func callChromeGlass<S: Shape>(in shape: S) -> some View {
        self
            .modifier(CallGlassVeil(shape: shape, resting: 0.22))
            .adaptiveGlass(in: shape)
    }

    /// #8459 — la pilule d'appel est UN bloc (verre dessiné avant iOS 26) : les boutons Plus · Micro · Sortie · Fin
    /// ET les actions déployées du (…) vivent dedans. #17323 — chacun est lui-même
    /// un verre (`CallButtonGlassModifier`). Un voile sombre dessous garde les
    /// légendes lisibles sur une image claire (écran partagé, document filmé).
    /// #19239 — sous iOS 26 les boutons sont les verres : le bloc n'en porte plus un second
    /// (`CallControlsBlockSurface`).
    func callControlsGlass<S: Shape>(in shape: S) -> some View {
        modifier(CallControlsBlockSurface(shape: shape))
    }

    /// #8394 — le masquage automatique (vidéo, 4 s) retire ENSEMBLE la
    /// pilule, les actions et l'en-tête : invisibles, ils ne captent plus rien,
    /// ni un toucher ni VoiceOver. #8735 — « invisibles » s'entend au terme du
    /// fondu : tant qu'on les voit encore, ils répondent, et le toucher reçu
    /// pendant le fondu les rallume.
    func callChromeVisibility(_ isVisible: Bool) -> some View {
        modifier(CallChromeVisibilityModifier(isVisible: isVisible))
    }
}

/// #19239 — la matière du bloc qui porte les boutons de l'appel, choisie par
/// `CallControlsBlockRule` : le verre d'avant iOS 26, ou, sous iOS 26 où chaque
/// bouton est un Liquid Glass, un fond sombre au liseré clair qui ne lui en
/// superpose pas un second.
struct CallControlsBlockSurface<S: Shape>: ViewModifier {
    let shape: S

    @ViewBuilder
    func body(content: Content) -> some View {
        if CallControlsBlockRule.carriesItsOwnGlass(isLiquidGlassAvailable: Platform.isIOS26OrLater) {
            content
                .modifier(CallGlassVeil(shape: shape, resting: MeeshyOpacity.light))
                .adaptiveGlass(in: shape)
        } else {
            content
                .modifier(CallGlassVeil(shape: shape, resting: CallControlsBlockRule.backdropOpacity))
                .overlay(shape.stroke(Color.white.opacity(CallControlsBlockRule.rimOpacity), lineWidth: 0.5))
        }
    }
}

/// La grâce du fondu (`CallChromeVisibility.acceptsTouches`) : le toucher
/// est coupé à la FIN de la disparition, jamais à son début — sinon le
/// bouton encore visible laissait passer le doigt jusqu'à la vidéo, qui ne
/// faisait que rallumer le chrome, et l'action ne partait jamais.
private struct CallChromeVisibilityModifier: ViewModifier {
    let isVisible: Bool

    @State private var fade = CallChromeFadeGrace.shown
    @State private var clock = CallMonotonicClock.seconds()
    @Environment(\.callChromeInteraction) private var reportInteraction

    private var acceptsTouches: Bool {
        fade.acceptsTouches(isVisible: isVisible, now: clock)
    }

    func body(content: Content) -> some View {
        let accepts = acceptsTouches
        let isFadingOut = accepts && !isVisible
        // Au terme du fondu, le contenu est RETIRÉ du rendu, pas seulement
        // rendu transparent : dans un `GlassEffectContainer` (iOS 26) le verre
        // est composé par le conteneur, qui ignore l'opacité de ses enfants.
        // La pilule restait donc dessinée après le masquage automatique —
        // visible mais sourde : le premier toucher sur « Micro » ne faisait
        // que rallumer le chrome (simulateur). `hidden` garde
        // sa place dans la mise en page : rien ne saute.
        Group {
            if accepts {
                content
            } else {
                content.hidden()
            }
        }
            .opacity(isVisible ? 1 : 0)
            .simultaneousGesture(
                TapGesture().onEnded { reportInteraction?(.revive) },
                including: isFadingOut ? .all : .subviews
            )
            .allowsHitTesting(accepts)
            .accessibilityHidden(!isVisible)
            .animation(.easeInOut(duration: CallChromeVisibility.fadeDuration), value: isVisible)
            .adaptiveOnChange(of: isVisible) { _, visible in
                let now = CallMonotonicClock.seconds()
                fade = visible ? .shown : .hidden(at: now)
                clock = now
            }
            .task(id: fade) {
                guard fade.hiddenAt != nil else { return }
                guard await cancellableSleep(for: .nanoseconds(CallChromeVisibility.fadeDurationNanoseconds)), !Task.isCancelled else { return }
                clock = CallMonotonicClock.seconds()
            }
    }
}

/// #17323 — le verre d'UN bouton : `CallButtonGlassRule` choisit son
/// traitement. Fin garde son verre rouge (`endCallGlass`), tout autre bouton
/// est un verre neutre (`callControlGlass`), adossé à un blanc plein quand il
/// est actif. Aucun appel de verre n'est réécrit ici : les deux sites existent.
struct CallButtonGlassModifier: ViewModifier {
    let kind: CallPillButtonKind
    let diameter: CGFloat

    @ViewBuilder
    func body(content: Content) -> some View {
        let treatment = CallButtonGlassRule.treatment(for: kind, isLiquidGlassAvailable: Platform.isIOS26OrLater)
        switch treatment.surface {
        case .prominentRed:
            content.endCallGlass(diameter: diameter)
        case .liquidGlass:
            content
                .callControlGlass(diameter: diameter, isActive: false, tint: .white)
                .background(treatment.hasSolidWhiteBacking ? Color.white : Color.clear, in: Circle())
        }
    }
}

/// #17323 — une capsule d'en-tête qui s'ouvre au toucher (la qualité du
/// lien) : le voile sombre de `callChromeGlass`, sous le verre interactif de
/// la puce d'ambiance (`callChipGlass`).
struct CallInteractiveChromeCapsule: ViewModifier {
    func body(content: Content) -> some View {
        content
            .modifier(CallGlassVeil(shape: Capsule(), resting: 0.22))
            .callChipGlass(isActive: false, tint: .white)
    }
}

/// #8735 — sous le doigt, le verre dessiné (avant iOS 26) s'éclaircit : le
/// retour se voit, même sans rétrécissement. Sous iOS 26 le verre interactif
/// réagit seul (`CallButtonGlassRule.drawsPressHighlight`).
enum CallButtonFill {
    static func pressedHighlight(isPressed: Bool) -> Color {
        Color.white.opacity(isPressed ? 0.22 : 0)
    }
}

/// G1.11 · G2.8 — rangé, un élément du chrome (l'en-tête, la pilule) sort par SON bord de l'écran
/// et en revient (loi 17), de toute sa hauteur mesurée ; Réduire les animations : un fondu, rien
/// ne se déplace. La mesure ne lit que la taille : la translation ne la change pas.
struct CallEdgeStow: ViewModifier {
    let edge: VerticalEdge
    let margin: CGFloat
    let isVisible: Bool
    let reduceMotion: Bool

    @State private var extent: CGFloat = 0

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { extent = $0 }
            .offset(y: CallChromeStow.leavesByItsEdge(isVisible: isVisible, reduceMotion: reduceMotion) ? CallChromeStow.travel(toward: edge, extent: extent, margin: margin) : 0)
            .animation(CallChromeStow.animation(reduceMotion: reduceMotion), value: isVisible)
    }
}

extension CallChromeStow {
    /// Loi 17.2 · 17.10 — l'animation d'une TRANSFORMATION du chrome (l'échelle de ma vignette) :
    /// le ressort du rangement, ou, sous « Réduire les animations », aucune — la transformation se
    /// pose d'un coup et c'est un fondu court (`CallMotionFade`) qui porte le changement.
    static func transform(reduceMotion: Bool) -> Animation? {
        reduceMotion ? Animation?.none : animation(reduceMotion: false)
    }
}

/// G1.11 — ma vignette se range par une transformation, ancrée à son coin : son cadre ne
/// change pas. Réduire les animations (loi 17.10) : elle prend sa taille d'un coup, en fondu court.
struct CallSelfTileStow: ViewModifier {
    let factor: CGFloat
    let anchor: UnitPoint
    let isChromeVisible: Bool
    let reduceMotion: Bool

    @State private var fade = CallMotionFade()

    func body(content: Content) -> some View {
        TimelineView(CallGlassMotionTimer.schedule(running: fade.isRunning)) { context in
            content.opacity(fade.opacity(at: context.date))
        }
        .scaleEffect(factor, anchor: anchor)
        .animation(CallChromeStow.transform(reduceMotion: reduceMotion), value: isChromeVisible)
        .adaptiveOnChange(of: isChromeVisible) { _, _ in
            guard reduceMotion else { return }
            fade = fade.started(at: Date())
        }
        .task(id: fade.startedAt) {
            guard fade.isRunning else { return }
            guard await cancellableSleep(for: CallGlassMotionTimer.settle(after: CallPillMotion.reducedDuration)), !Task.isCancelled else { return }
            fade = fade.settled(at: Date())
        }
    }
}

/// P16.8 · R1.6 · R3.10 — ma vignette descend sous la pile des bandeaux (partage, enregistrement,
/// capture) quand elle grandit et remonte quand elle rétrécit, dans le même mouvement qu'elle.
/// L1.5 — quand la fenêtre change de forme, elle rejoint sa nouvelle place dans le même mouvement.
/// Loi 17.2 — sa place de mise en page se pose d'un coup ; elle en repart de là où on la voyait par
/// une translation (`CallGlassFollowClock`). Réduire les animations : elle y paraît en fondu court.
/// Seule la pile et la forme de la fenêtre se suivent ainsi : un glisser ou un coin choisi garde son ressort.
struct CallSelfTilePlacement: ViewModifier {
    let position: CGPoint
    let isLandscape: Bool
    let clearance: CGFloat
    let reduceMotion: Bool

    @State private var clock = CallGlassFollowClock()

    func body(content: Content) -> some View {
        TimelineView(CallGlassMotionTimer.schedule(running: clock.isRunning)) { context in
            let shift = clock.shift(at: context.date)
            content
                .offset(x: shift.width, y: shift.height)
                .opacity(clock.opacity(at: context.date))
        }
        .position(position)
        .animation(nil, value: clearance)
        .animation(nil, value: isLandscape)
        .adaptiveOnChange(of: CallSelfTilePlace(position: position, isLandscape: isLandscape, clearance: clearance)) { old, new in
            guard old.isLandscape != new.isLandscape || old.clearance != new.clearance else { return }
            clock = clock.following(from: old.position, to: new.position, at: Date(), reduceMotion: reduceMotion)
        }
        .task(id: clock.startedAt) {
            guard clock.isRunning else { return }
            guard await cancellableSleep(for: CallGlassMotionTimer.settle(after: clock.duration)), !Task.isCancelled else { return }
            clock = clock.settled(at: Date())
        }
    }
}

/// Ce qui décide si ma vignette SUIT sa place (la pile, la forme de la fenêtre) ou la rejoint par
/// le mouvement de son appelant (glisser, coin choisi).
private struct CallSelfTilePlace: Equatable {
    let position: CGPoint
    let isLandscape: Bool
    let clearance: CGFloat
}

/// #25705 — LA puce qu'on choisit pendant un appel (ambiances du cadre, effets et micro du
/// bandeau) : choisie, un disque blanc à l'encre indigo ; sinon, du verre. Une recette, deux hôtes.
struct CallSelectableChip: ViewModifier {
    let isSelected: Bool
    var isPressed = false

    func body(content: Content) -> some View {
        content
            .foregroundStyle(isSelected ? MeeshyColors.indigo950 : Color.white)
            .background(Capsule().fill(CallButtonFill.pressedHighlight(isPressed: isPressed)))
            .background(Capsule().fill(isSelected ? Color.white : Color.clear))
            .callChipGlass(isActive: isSelected, tint: .white)
    }
}
