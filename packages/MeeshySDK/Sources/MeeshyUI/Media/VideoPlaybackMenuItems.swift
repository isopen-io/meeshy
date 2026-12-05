import SwiftUI
import AVKit
import MeeshySDK

/// **Les commandes de lecture d'un menu (...) : vitesse, boucle, Picture in
/// Picture.** Le même contenu dans les deux plein écrans — le rail du lecteur
/// et le menu unique de la galerie — pour que la porte d'entrée ne change pas
/// ce qu'on peut régler. AirPlay n'y figure pas : un sélecteur de route n'est
/// pas une entrée de menu, il reste un disque.
public struct VideoPlaybackMenuItems: View {
    @ObservedObject private var manager: SharedAVPlayerManager
    private let requestedControls: MeeshyVideoPlayer.ControlSet
    /// Sous un bouclier de capture (#9574), pas de PiP.
    @Environment(\.isCaptureShielded) private var isCaptureShielded

    private let speeds: [PlaybackSpeed] = [.x1_0, .x1_25, .x1_5, .x1_75, .x2_0]

    public init(manager: SharedAVPlayerManager, controls: MeeshyVideoPlayer.ControlSet) {
        self.manager = manager
        self.requestedControls = controls
    }

    private var items: [TransportLayout.MenuItem] {
        TransportLayout.menuItems(
            for: ProtectedPlaybackPolicy.of(isCaptureShielded: isCaptureShielded).permitted(requestedControls))
    }

    public var body: some View {
        if items.contains(.speed) {
            Picker(String(localized: "media.video.speed", defaultValue: "Vitesse", bundle: .module), selection: Binding(
                get: { manager.playbackSpeed },
                set: { manager.setSpeed($0) }
            )) {
                ForEach(speeds, id: \.rawValue) { speed in
                    Text(speed.label).tag(speed)
                }
            }
        }
        if items.contains(.loop) {
            Toggle(isOn: $manager.shouldLoop) {
                Label(String(localized: "media.video.loop", defaultValue: "Boucle", bundle: .module), systemImage: "repeat")
            }
        }
        if items.contains(.pip) {
            Button {
                if manager.isPipActive { manager.stopPip() } else { manager.startPip() }
            } label: {
                Label(
                    manager.isPipActive
                        ? String(localized: "media.video.pip.exit", defaultValue: "Quitter le Picture in Picture", bundle: .module)
                        : String(localized: "media.video.pip.enter", defaultValue: "Picture in Picture", bundle: .module),
                    systemImage: manager.isPipActive ? "pip.exit" : "pip.enter"
                )
            }
            .disabled(!AVPictureInPictureController.isPictureInPictureSupported())
        }
    }
}
