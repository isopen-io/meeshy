import SwiftUI
import MeeshySDK
import MeeshyUI
import Combine
import UIKit

/// **L'hôte d'un toast de retour — écrit UNE fois** (#4872).
///
/// ## Le défaut
///
/// L'overlay de toast vivait sur la vue RACINE de l'app. Le composer est
/// présenté en `fullScreenCover` : il couvre la racine, donc **tout toast levé
/// depuis le composer était invisible**. Un refus de publication ne produisait
/// rien à l'écran — la flèche semblait simplement ne rien faire.
///
/// L'ironie qui rend le défaut cher : le doc-comment du refus de la porte
/// document décrit EXACTEMENT le symptôme que cette absence produit —
///
/// > « Un refus qui se DIT. Rendre `false` sans rien dire laisserait l'auteur
/// > devant une flèche qui semble ne rien faire — et il la presserait encore. »
///
/// Le bon geste était fait ; la couche d'affichage le rendait sans effet. **Un
/// correctif dont la valeur n'atteint aucun lecteur n'a corrigé personne.**
///
/// ## Pourquoi un modificateur, et pas un troisième bloc
///
/// Le même overlay était déjà écrit DEUX fois — la racine iPhone et la racine
/// iPad — et les deux avaient déjà divergé : l'un porte le rappel de tap et
/// l'identifiant d'accessibilité, l'autre non. Un troisième exemplaire aurait
/// divergé au premier réglage. Ce type porte la forme COMPLÈTE, celle de la
/// racine iPhone.
///
/// ## Il vit APP-SIDE, et c'est la règle du SDK
///
/// `FeedbackToastManager` est un singleton nommé de l'app ; un modificateur qui
/// le lit encode « quand montrer un toast Meeshy », pas un atome réutilisable.
/// Le SDK garde `FeedbackToastView`, qui ne prend que des paramètres opaques.
///
/// ## La pilule vit dans SA fenêtre (#25932)
///
/// Un hôte posé dans une vue reste sous toute feuille présentée par-dessus : « Demande envoyée » se levait derrière la
/// fiche d'un profil. Le modificateur ne dessine donc plus rien : il branche `FeedbackToastWindowPresenter`, qui montre
/// UNE pilule au-dessus de l'app et de ses présentations, sortie de la Dynamic Island. Le poser deux fois ne coûte rien.
struct FeedbackToastOverlay: ViewModifier {
    func body(content: Content) -> some View {
        content.onAppear { FeedbackToastWindowPresenter.shared.bind() }
    }
}

extension View {
    /// Branche la pilule des retours — voir `FeedbackToastOverlay`.
    func feedbackToastOverlay() -> some View { modifier(FeedbackToastOverlay()) }
}

/// La fenêtre de la pilule : passe-plat (seules les touches posées sur la pilule lui reviennent), jamais fenêtre clé,
/// montée le temps d'un toast.
@MainActor
final class FeedbackToastWindowPresenter {
    nonisolated deinit {}
    static let shared = FeedbackToastWindowPresenter()

    /// Au-dessus des feuilles et des plein écran, sous le bandeau du talkie et l'appel.
    static let windowLevel = UIWindow.Level(rawValue: TalkieBannerPresenter.windowLevel.rawValue - 1)
    /// Le temps que la pilule rentre dans l'île avant que la fenêtre ne parte.
    static let hideDelay: TimeInterval = 0.6

    private let manager: FeedbackToastManager
    private var window: CallPassthroughWindow?
    private var subscription: AnyCancellable?
    private var hideTask: Task<Void, Never>?
    private var isShown = false { didSet { applyTouches() } }
    private var pillFrame: CGRect = .zero { didSet { applyTouches() } }

    init(manager: FeedbackToastManager = .shared) {
        self.manager = manager
    }

    var isWindowMounted: Bool { window != nil }

    func bind() {
        guard subscription == nil else { return }
        subscription = manager.$currentToast
            .map { $0 != nil }
            .removeDuplicates()
            .sink { [weak self] shown in
                if shown { self?.show() } else { self?.scheduleHide() }
            }
    }

    private func show() {
        hideTask?.cancel()
        hideTask = nil
        isShown = true
        guard window == nil, let scene = DeviceLayout.activeWindowScene ?? CallWindowScene.target() else { return }
        let overlay = CallPassthroughWindow(windowScene: scene)
        let app = DeviceLayout.measurementWindow
        let root = FeedbackToastWindowRoot(
            manager: manager,
            bars: .shared,
            pull: FeedbackToastReveal.pull(safeAreaTop: app?.safeAreaInsets.top ?? 0),
            forcesReduceMotion: MeeshyAccessibilityPreferences.shared.reduceMotion,
            onFrame: { [weak self] in self?.pillFrame = $0 }
        )
        let controller = FeedbackToastWindowController(rootView: root)
        controller.view.backgroundColor = .clear
        overlay.windowLevel = Self.windowLevel
        overlay.overrideUserInterfaceStyle = app?.overrideUserInterfaceStyle ?? .unspecified
        overlay.rootViewController = controller
        window = overlay
        applyTouches()
        overlay.isHidden = false
    }

    private func scheduleHide() {
        isShown = false
        hideTask?.cancel()
        hideTask = Task { [weak self] in
            guard await cancellableSleep(for: .seconds(Self.hideDelay)), !Task.isCancelled else { return }
            self?.hide()
        }
    }

    private func hide() {
        guard let overlay = window else { return }
        window = nil
        pillFrame = .zero
        overlay.isHidden = true
        overlay.rootViewController = nil
    }

    private func applyTouches() {
        window?.interactiveFrame = isShown ? pillFrame : .zero
    }
}

/// Une fenêtre posée au-dessus prend la main sur la barre d'état : elle rend celle de l'écran d'en dessous.
final class FeedbackToastWindowController<Root: View>: UIHostingController<Root> {
    nonisolated deinit {}

    private var appOwner: UIViewController? {
        CallReturnPoint.statusBarOwner(root: DeviceLayout.measurementWindow?.rootViewController)
    }

    override var prefersStatusBarHidden: Bool { appOwner?.prefersStatusBarHidden ?? false }
    override var preferredStatusBarStyle: UIStatusBarStyle { appOwner?.preferredStatusBarStyle ?? .default }
}

/// La pilule, sortie de l'île et rentrée en elle. `shown` suit le gestionnaire APRÈS le premier rendu : la fenêtre naît
/// avec le toast, et sans ce pas la pilule paraîtrait posée, sans mouvement.
struct FeedbackToastWindowRoot: View {
    @ObservedObject var manager: FeedbackToastManager
    @ObservedObject var bars: FeedbackToastBars
    let pull: CGFloat
    let forcesReduceMotion: Bool
    let onFrame: (CGRect) -> Void
    @State private var shown: FeedbackToast?

    var body: some View {
        GeometryReader { room in
            ZStack(alignment: .top) {
                Color.clear
                if let toast = shown {
                    switch FeedbackToastBars.place(toast.placement, inset: bars.inset, within: room.size.height) {
                    case .top:
                        pill(toast)
                            .transition(.feedbackToastReveal(pull: pull))
                            .padding(.top, MeeshySpacing.xxl)
                    case .aboveBar:
                        pill(toast)
                            .transition(.move(edge: .bottom).combined(with: .opacity))
                            .padding(.bottom, bars.inset)
                            .frame(maxHeight: .infinity, alignment: .bottom)
                    }
                }
            }
        }
        .meeshyAnimation(MeeshyAnimation.springBouncy, value: shown)
        .environment(\.meeshyForceReduceMotion, forcesReduceMotion)
        .task(id: manager.currentToast?.id) { shown = manager.currentToast }
    }

    private func pill(_ toast: FeedbackToast) -> some View {
        FeedbackToastView(toast: toast)
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { onFrame($0) }
            .padding(.horizontal, MeeshySpacing.lg)
            .onTapGesture(perform: activate)
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { activate() }
            .accessibilityIdentifier(MeeshyA11yID.toastContainer)
    }

    private func activate() {
        let action = manager.onTapAction
        action?()
        manager.dismiss()
    }
}

/// **Les barres du bas à l'écran** (#22979) : la pilule posée en bas vit dans sa propre fenêtre, elle ne voit pas la
/// barre de saisie. Chaque barre dit donc sa hauteur tant qu'elle est montée, hors zone sûre.
@MainActor
final class FeedbackToastBars: ObservableObject {
    nonisolated deinit {}
    static let shared = FeedbackToastBars()

    /// Sans barre annoncée : la place d'une barre du bas, comme la planche G7 (110 pt du bord, zone sûre comprise).
    static let restingInset: CGFloat = 76
    /// Ce qu'une pilule sur trois lignes et sa marge demandent au-dessus de la barre.
    static let roomAboveBar: CGFloat = 120

    /// La galerie tirée en plein écran compte comme barre : sans place au-dessus d'elle, la pilule se posait sur l'heure,
    /// écrasée sur une ligne. Elle sort alors du haut, sous la zone sûre (#26542).
    static func place(_ wanted: FeedbackToast.Placement, inset: CGFloat, within height: CGFloat) -> FeedbackToast.Placement {
        height - inset < roomAboveBar ? .top : wanted
    }

    @Published private var heights: [UUID: CGFloat] = [:]

    var inset: CGFloat {
        max(Self.restingInset, (heights.values.max() ?? 0) + MeeshySpacing.md)
    }

    func report(_ bar: UUID, height: CGFloat) {
        guard heights[bar] != height else { return }
        heights[bar] = height
    }

    func withdraw(_ bar: UUID) {
        guard heights[bar] != nil else { return }
        heights[bar] = nil
    }
}

/// Posé sur la barre du bas d'un écran : un toast du bas passe au-dessus d'elle.
struct FeedbackToastBarReport: ViewModifier {
    @State private var bar = UUID()
    @State private var height: CGFloat = 0

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { measured in
                height = measured
                FeedbackToastBars.shared.report(bar, height: measured)
            }
            .onAppear { if height > 0 { FeedbackToastBars.shared.report(bar, height: height) } }
            .onDisappear { FeedbackToastBars.shared.withdraw(bar) }
    }
}
