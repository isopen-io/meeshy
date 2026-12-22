import Combine
import MeeshySDK
import MeeshyUI
import SwiftUI

private struct MediaZoomNamespaceKey: EnvironmentKey {
    static let defaultValue: Namespace.ID? = nil
}

private struct MediaZoomFocusKey: EnvironmentKey {
    static let defaultValue: MediaZoomFocus? = nil
}

extension EnvironmentValues {
    /// L'espace de noms d'UNE surface (`MediaZoomScope`), distinct de celui de
    /// la racine : le même vocal, deux fois à l'écran, n'y porte qu'une identité.
    var mediaZoomNamespace: Namespace.ID? {
        get { self[MediaZoomNamespaceKey.self] }
        set { self[MediaZoomNamespaceKey.self] = newValue }
    }

    /// Le plein écran y dit la pièce qu'il montre.
    var mediaZoomFocus: MediaZoomFocus? {
        get { self[MediaZoomFocusKey.self] }
        set { self[MediaZoomFocusKey.self] = newValue }
    }
}

/// **La pièce que le plein écran montre**, dite par lui à ce qui l'a ouvert.
/// Seule la destination du zoom l'observe : feuilleter ne redessine pas l'hôte.
@MainActor
final class MediaZoomFocus: ObservableObject {
    nonisolated deinit {}
    @Published private(set) var displayed: String?
    private var surface: MediaZoomLaw.Surface?
    private var space: Namespace.ID?
    private var sharesLot: (String) -> Bool = { _ in true }

    /// `surface` nulle : l'ouverture ne se feuillette pas (un lieu, un réel).
    /// `space` : l'espace de noms de ce qui présente ; `nil` : une doublure y représente la vignette.
    func begin(surface: MediaZoomLaw.Surface?, in space: Namespace.ID?, sharesLot: @escaping (String) -> Bool) {
        self.surface = surface
        self.space = space
        self.sharesLot = sharesLot
        if displayed != nil { displayed = nil }
    }

    func show(_ piece: String?) {
        guard displayed != piece else { return }
        displayed = piece
    }

    func closing(opening: String) -> String {
        guard let surface else { return opening }
        return MediaZoomLaw.closing(
            opening: opening,
            displayed: displayed.map { MediaZoomLaw.id(surface, $0) },
            sharesLot: displayed.map(sharesLot) ?? true,
            isOnScreen: { MediaZoomAnchors.shared.isOnScreen($0, in: space) }
        )
    }
}

/// Garde le relais d'un hôte sans l'observer, et sans l'allouer à chaque rendu.
@MainActor
final class MediaZoomFocusBox: ObservableObject {
    nonisolated deinit {}
    let focus = MediaZoomFocus()
}

/// Donne à une surface son espace de noms. Posé tout autour des vignettes ET de
/// ce qui présente leur plein écran.
struct MediaZoomScope: ViewModifier {
    /// L'espace que cette surface partage avec ses voisines, pour se refermer sur l'une d'elles ; `nil` : le sien.
    var shared: Namespace.ID?
    @Namespace private var own

    func body(content: Content) -> some View {
        content.environment(\.mediaZoomNamespace, shared ?? own)
    }
}

/// La vignette d'où le plein écran grandit : la source du zoom, et le repère
/// qui dit si elle est encore à l'écran.
struct MediaZoomSource: ViewModifier {
    let id: String?
    var cornerRadius: CGFloat = 0
    /// La carte d'une publication s'ouvre par la racine, dans SON espace.
    var fromRoot = false
    @Environment(\.mediaZoomNamespace) private var surfaceNamespace
    @Environment(\.zoomTransitionNamespace) private var rootNamespace

    func body(content: Content) -> some View {
        let namespace = fromRoot ? rootNamespace : surfaceNamespace ?? rootNamespace
        // Sans espace de noms, personne ne peut zoomer d'ici : le dire visible
        // promettrait une source que le système ne trouverait pas.
        content
            .modifier(MediaZoomAnchor(id: namespace == nil ? nil : id, cornerRadius: cornerRadius, space: namespace))
            .zoomTransitionSource(id: id, in: namespace, cornerRadius: cornerRadius)
    }
}

extension MediaZoomSource {
    /// La carte d'un post ou d'un réel : son détail et son lecteur en grandissent.
    static func publication(_ postId: String, cornerRadius: CGFloat) -> MediaZoomSource {
        MediaZoomSource(id: MediaZoomLaw.id(.publication, postId), cornerRadius: cornerRadius, fromRoot: true)
    }

    static func place(_ place: SharedPlace, cornerRadius: CGFloat) -> MediaZoomSource {
        MediaZoomSource(id: MediaZoomLaw.placeID(latitude: place.latitude, longitude: place.longitude),
                        cornerRadius: cornerRadius)
    }
}
