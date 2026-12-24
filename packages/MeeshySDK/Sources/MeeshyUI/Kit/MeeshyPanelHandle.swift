import SwiftUI

/// **Ce qui tire un panneau** (#26178) : la course verticale du doigt, dans l'espace de la fenêtre. L'hôte décide
/// de la hauteur ; le composant ne connaît ni seuil ni forme.
public struct MeeshyPanelHandle: Sendable {
    fileprivate let move: @MainActor (CGFloat) -> Void
    fileprivate let release: @MainActor (CGFloat) -> Void
    fileprivate let cancel: @MainActor () -> Void

    /// `cancel` suit CHAQUE fin de toucher, relâchée ou reprise par le système.
    public init(move: @escaping @MainActor (CGFloat) -> Void, release: @escaping @MainActor (CGFloat) -> Void,
                cancel: @escaping @MainActor () -> Void) {
        self.move = move
        self.release = release
        self.cancel = cancel
    }
}

public nonisolated enum MeeshyPanelHandleRule {
    /// Un geste qui part de côté fait défiler les puces ; seul un geste qui part vers le haut ou le bas tire le panneau.
    public static func pulls(_ translation: CGSize) -> Bool { abs(translation.height) > abs(translation.width) }
}

private struct MeeshyPanelHandleKey: EnvironmentKey {
    static let defaultValue: MeeshyPanelHandle? = nil
}

public extension EnvironmentValues {
    /// La poignée du panneau qui porte cette vue : toute sa zone de titre la tire.
    var meeshyPanelHandle: MeeshyPanelHandle? {
        get { self[MeeshyPanelHandleKey.self] }
        set { self[MeeshyPanelHandleKey.self] = newValue }
    }
}

private struct MeeshyPanelIsPulledKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// Le doigt tire le panneau depuis cette rangée : la puce d'où il est parti ne se choisit pas au relâcher.
    var meeshyPanelIsPulled: Bool {
        get { self[MeeshyPanelIsPulledKey.self] }
        set { self[MeeshyPanelIsPulledKey.self] = newValue }
    }
}

public extension View {
    /// La vue EST la poignée : son glissé passe avant ceux de l'écran.
    func meeshyPanelHandle(_ handle: MeeshyPanelHandle) -> some View {
        modifier(MeeshyPanelHandleSurface(handle: handle, sharesTouch: false))
    }

    /// Une rangée du titre (puces, filtres) tire aussi le panneau qui la porte, sans perdre son défilement de côté.
    func meeshyPanelTitleHandle() -> some View { modifier(MeeshyPanelTitleSurface()) }
}

private struct MeeshyPanelTitleSurface: ViewModifier {
    @Environment(\.meeshyPanelHandle) private var handle

    func body(content: Content) -> some View {
        if let handle {
            content.modifier(MeeshyPanelHandleSurface(handle: handle, sharesTouch: true))
        } else {
            content
        }
    }
}

private struct MeeshyPanelHandleSurface: ViewModifier {
    let handle: MeeshyPanelHandle
    let sharesTouch: Bool
    @GestureState private var isTouching = false
    @State private var pulls: Bool?

    func body(content: Content) -> some View {
        surface(content)
            .adaptiveOnChange(of: isTouching) { _, touching in
                guard !touching else { return }
                pulls = nil
                handle.cancel()
            }
            .onDisappear { handle.cancel() }
    }

    @ViewBuilder
    private func surface(_ content: Content) -> some View {
        if sharesTouch {
            content.environment(\.meeshyPanelIsPulled, pulls == true).simultaneousGesture(drag)
        } else {
            content.highPriorityGesture(drag)
        }
    }

    /// L'espace de la fenêtre : la poignée monte avec le panneau, son espace local mangerait la moitié de la course.
    private var drag: some Gesture {
        DragGesture(minimumDistance: 10, coordinateSpace: .global)
            .updating($isTouching) { _, touching, _ in touching = true }
            .onChanged { value in
                let pulling = pulls ?? (!sharesTouch || MeeshyPanelHandleRule.pulls(value.translation))
                if pulls == nil { pulls = pulling }
                if pulling { handle.move(value.translation.height) }
            }
            .onEnded { value in
                if pulls == true { handle.release(value.translation.height) }
            }
    }
}
