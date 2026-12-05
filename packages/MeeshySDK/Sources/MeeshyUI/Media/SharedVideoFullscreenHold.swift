import SwiftUI

public extension View {
    /// Déclare au moteur partagé que ce plein écran présente ce média, tant
    /// qu'il est à l'écran et que `isHolding` est vrai. Une bulle restée
    /// derrière ne relâche plus la piste qu'il joue.
    func holdsSharedVideoInFullscreen(_ urlString: String, isHolding: Bool = true) -> some View {
        modifier(SharedVideoFullscreenHold(urlString: urlString, isHolding: isHolding))
    }
}

private struct SharedVideoFullscreenHold: ViewModifier {
    let urlString: String
    let isHolding: Bool
    @State private var held: String?

    private var wanted: String { isHolding ? urlString : "" }

    func body(content: Content) -> some View {
        content
            .onAppear { sync(wanted) }
            .adaptiveOnChange(of: wanted) { _, next in sync(next) }
            .onDisappear { sync("") }
    }

    private func sync(_ next: String) {
        let target = next.isEmpty ? nil : next
        guard target != held else { return }
        if let held { SharedAVPlayerManager.shared.releaseFullscreenHold(urlString: held) }
        if let target { SharedAVPlayerManager.shared.holdForFullscreen(urlString: target) }
        held = target
    }
}
