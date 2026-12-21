import SwiftUI

/// **Le pincement de la Galerie** (#25156) : écarter ou rapprocher les doigts
/// règle la densité par paliers, à chaque instant du geste. Le geste rend son
/// échelle vivante (`onScale`), son point de départ quand le système le donne
/// (iOS 17 : `MagnifyGesture.startLocation`), et son échelle finale à la levée
/// (`onEnd`). Un geste interrompu rend l'échelle 1 : rien ne change.
struct RecentMediaPinch: ViewModifier {
    let onStart: (CGPoint?) -> Void
    let onScale: (CGFloat) -> Void
    let onEnd: (CGFloat) -> Void

    @GestureState private var scale: CGFloat = 1
    @State private var started = false

    func body(content: Content) -> some View {
        Group {
            if #available(iOS 17.0, *) {
                content.simultaneousGesture(
                    MagnifyGesture()
                        .updating($scale) { value, state, _ in state = value.magnification }
                        .onChanged { value in begin(at: value.startLocation) }
                        .onEnded { value in finish(value.magnification) }
                )
            } else {
                content.simultaneousGesture(
                    MagnificationGesture()
                        .updating($scale) { value, state, _ in state = value }
                        .onChanged { _ in begin(at: nil) }
                        .onEnded { value in finish(value) }
                )
            }
        }
        .adaptiveOnChange(of: scale) { _, live in
            onScale(live)
            if live == 1 { started = false }
        }
    }

    private func begin(at point: CGPoint?) {
        guard !started else { return }
        started = true
        onStart(point)
    }

    private func finish(_ final: CGFloat) {
        started = false
        onEnd(final)
    }
}

/// Les cadres des tuiles visibles, par rang : le pincement y cherche la tuile
/// sous les doigts. Une boîte que la grille met à jour sans se réévaluer.
@MainActor
final class RecentMediaRankFrames {
    private(set) var frames: [Int: CGRect] = [:]

    nonisolated deinit {}

    func set(_ rank: Int, frame: CGRect?) {
        frames[rank] = frame
    }

    func reset() {
        frames = [:]
    }
}
