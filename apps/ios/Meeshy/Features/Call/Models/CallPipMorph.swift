import Combine
import SwiftUI
import MeeshySDK

/// #17763 — le morphisme entre l'appel plein écran et la capsule : la
/// CONTRACTION (réduction au toucher, glissé, ou lancement d'un partage) et le
/// DÉPLOIEMENT depuis l'appel réduit. Le flux plein écran se contracte vers le
/// haut — là où la capsule apparaît — puis la fenêtre se retire sans animation
/// système : la contraction est LA transition. Il se redéploie depuis la
/// capsule, ou depuis la bulle là où elle flotte (P18.4). « Réduire les animations » :
/// bascule directe, que la fenêtre d'appel adoucit par son fondu court
/// (`CallShareCapsuleMotion.windowFade`).
@MainActor
enum CallPipMorph {
    /// Réveille `CallView` quand un partage commence alors qu'elle est plein écran.
    static let collapseRequests = PassthroughSubject<Void, Never>()
    private static var isCollapsePending = false

    /// Ce que fait le lancement d'un partage : plein écran ⇒ se contracter vers
    /// la capsule ; déjà réduit, capsule, bulle ou bannière ⇒ être la capsule (P18.10).
    static func shareStartStep(from mode: CallDisplayMode) -> CallShareStartStep {
        switch mode {
        case .fullScreen: return .contract
        case .pip, .bubble, .banner: return .capsule
        }
    }

    /// Le partage vient de commencer : plein écran ⇒ l'appel se contracte vers
    /// la capsule, avec un repli si aucune vue ne prend la demande ; en bulle ⇒
    /// il revient à la capsule, seule à porter « Arrêter ».
    static func begin(on manager: CallManager) {
        guard shareStartStep(from: manager.displayMode) == .contract else {
            manager.displayMode = .pip
            return
        }
        isCollapsePending = true
        collapseRequests.send()
        Task { @MainActor [weak manager] in
            _ = await cancellableSleep(for: .milliseconds(900))
            guard isCollapsePending, manager?.displayMode == .fullScreen else { return }
            isCollapsePending = false
            manager?.displayMode = .pip
        }
    }

    static func consumePendingCollapse() -> Bool {
        defer { isCollapsePending = false }
        return isCollapsePending
    }

    /// La contraction en cours : un toucher sur l'appel qui rétrécit l'annule (P18.8).
    private static var contraction: Task<Void, Never>?
    private static let expansionSpring = Animation.spring(response: 0.45, dampingFraction: 0.82)

    /// #24156 — `mode` : la forme réduite d'arrivée, bandeau (audio) ou vignette (vidéo).
    static func contract(into manager: CallManager, mode: CallDisplayMode = .pip, reduceMotion: Bool, progress: Binding<CGFloat>) {
        guard !reduceMotion else {
            manager.displayMode = mode
            return
        }
        contraction?.cancel()
        withAnimation(.spring(response: 0.38, dampingFraction: 0.86)) {
            progress.wrappedValue = 1
        }
        contraction = Task { @MainActor in
            guard await cancellableSleep(for: .milliseconds(300)), !Task.isCancelled else { return }
            contraction = nil
            var swap = Transaction()
            swap.disablesAnimations = true
            withTransaction(swap) { manager.displayMode = mode }
            progress.wrappedValue = 0
        }
    }

    /// P18.8 — la contraction est interruptible : toucher l'appel pendant qu'il
    /// rétrécit le rend au plein écran, du point où on le voyait.
    static func interruptContraction(progress: Binding<CGFloat>) {
        guard let pending = contraction else { return }
        pending.cancel()
        contraction = nil
        withAnimation(expansionSpring) {
            progress.wrappedValue = 0
        }
    }

    /// P18.4 — rouvrir l'appel depuis l'appel réduit, bannière ou bulle : l'appel
    /// est présenté SANS animation système et `CallView` joue le déploiement
    /// depuis `origin`, là où l'appel réduit flotte. « Réduire les animations » :
    /// bascule directe, que la fenêtre d'appel adoucit par son fondu court.
    ///
    /// #23183 — un appel ENTRANT qui sonne encore revient dans sa bannière, là où l'on décroche.
    static func expand(_ manager: CallManager, from origin: CallWindowMotion, reduceMotion: Bool) {
        guard CallInAppBannerRule.expansionTarget(callState: manager.callState) == .fullScreen else {
            manager.displayMode = .banner
            return
        }
        guard !reduceMotion else {
            manager.displayMode = .fullScreen
            return
        }
        manager.requestPipExpansionMorph(from: origin)
        isFormHandoffPending = origin.form != nil
        if origin.form != nil { CallFormHandoff.shared.begin(from: .vignette) }
        var swap = Transaction()
        swap.disablesAnimations = true
        withTransaction(swap) {
            manager.displayMode = .fullScreen
        }
    }

    /// #24303 — décrocher en tirant la bannière : l'écran d'appel partira de la bannière étirée, là où le doigt l'a
    /// laissée. Posé AVANT le décroché, qui bascule lui-même la forme.
    static func handOff(_ manager: CallManager, from form: CallForm, reduceMotion: Bool) {
        let origin = CallShareCapsuleMotion.window(reduceMotion: reduceMotion, from: form)
        guard origin.form != nil else { return }
        manager.requestPipExpansionMorph(from: origin)
        isFormHandoffPending = true
        CallFormHandoff.shared.begin(from: .banner)
    }

    /// La fenêtre d'appel qui se monte prend-elle le relais d'une forme à l'écran ? Lu une fois, à la montée.
    private static var isFormHandoffPending = false

    static func consumeFormHandoff() -> Bool {
        defer { isFormHandoffPending = false }
        return isFormHandoffPending
    }

    /// Mouvement inverse de `contract` : le contenu démarre contracté vers
    /// l'appel réduit, là où il flottait (`origin`, l'indice consommé), puis
    /// s'étire en plein écran. Sans indice, ou sous Réduire les animations, rien.
    static func playExpansion(from origin: CallWindowMotion?, reduceMotion: Bool, target: Binding<CallWindowMotion>, progress: Binding<CGFloat>) {
        guard let origin, !reduceMotion else {
            CallFormHandoff.shared.end()
            return
        }
        target.wrappedValue = origin
        progress.wrappedValue = 1
        Task { @MainActor in
            withAnimation(expansionSpring) {
                progress.wrappedValue = 0
            }
            CallFormHandoff.shared.end()
        }
    }
}

/// P18.4 · P18.8 · #24303 — le morph de l'écran d'appel, vers `target` (l'appel
/// réduit) et depuis lui. Avec une forme, l'écran DEVIENT cette forme : cadre,
/// rayon et contenu sur la même progression (`CallFormMorph`) ; sans forme,
/// l'échelle vers le pivot. Pendant la contraction seulement, un toucher sur
/// l'appel qui rétrécit l'interrompt et le rend au plein écran ; il suit l'appel
/// puisqu'il est posé avant la forme, et reste invisible pour VoiceOver : il ne
/// vit que le temps du mouvement.
struct CallPipMorphEffect: ViewModifier {
    let target: CallWindowMotion
    @Binding var progress: CGFloat

    func body(content: Content) -> some View {
        content
            .overlay { contractionCatcher }
            .clipped()
            .modifier(CallFormMorphShaping(target: target, progress: progress))
    }

    @ViewBuilder private var contractionCatcher: some View {
        if progress > 0 {
            Color.clear
                .contentShape(Rectangle())
                .onTapGesture { CallPipMorph.interruptContraction(progress: $progress) }
                .accessibilityHidden(true)
        }
    }
}

/// Le premier pas d'un partage qui commence (#17763).
nonisolated enum CallShareStartStep: Equatable, Sendable {
    case contract
    case capsule
}

/// La loi de forme appliquée image par image : la progression s'interpole, la forme se recalcule à chaque image.
struct CallFormMorphShaping: ViewModifier, Animatable {
    let target: CallWindowMotion
    var progress: CGFloat

    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    func body(content: Content) -> some View {
        let shape = CallFormMorph.shape(of: target, progress: progress)
        content
            .scaleEffect(shape.scale, anchor: shape.anchor)
            .offset(shape.offset)
            .clipShape(CallFormClip(frame: shape.clip, cornerRadius: shape.cornerRadius))
            .opacity(shape.opacity)
    }
}
