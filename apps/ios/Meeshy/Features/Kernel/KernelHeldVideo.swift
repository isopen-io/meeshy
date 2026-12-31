import AVFoundation
import MeeshySDK
import MeeshyUI
import SwiftUI

/// **Une vidéo du Kernel dans le lecteur plein écran commun** (#26894) : ses octets restent en mémoire, servis par
/// `KernelMemoryResourceLoader`, que cet objet garde en vie tant que la piste est montée.
@MainActor
final class KernelHeldVideo: ObservableObject {
    nonisolated deinit {}
    private var loader: KernelMemoryResourceLoader?
    private let manager: SharedAVPlayerManager

    init(manager: SharedAVPlayerManager = .shared) {
        self.manager = manager
    }

    /// Ce qui tient lieu d'adresse au lecteur : jamais une adresse que le réseau ou le disque connaisse.
    nonisolated static func key(_ id: String) -> String { "kernel-memory://\(id)" }

    @discardableResult
    func mount(_ data: Data, mimeType: String, key: String, plays: Bool) -> Bool {
        if manager.activeURL != key {
            let loader = KernelMemoryResourceLoader(data: data, mimeType: mimeType)
            guard let asset = loader.asset(scheme: "kernel-memory") else { return false }
            manager.isForceMuted = false
            let item = AVPlayerItem(asset: asset)
            MediaPolicyMonitor.shared.adopt(item, role: .watched)
            manager.load(held: item, key: key)
            self.loader = loader
        }
        if plays { manager.play() }
        return true
    }

    func unmount(key: String) {
        manager.release(urlString: key)
        loader = nil
    }
}

/// L'image de la vidéo, sur le lecteur commun : son affiche tant que la première image n'est pas là. Ni AirPlay ni image
/// dans l'image : une vidéo du Kernel ne quitte pas l'écran qui l'a ouverte.
struct KernelHeldVideoSurface: View {
    let key: String
    let poster: UIImage?
    private let manager = SharedAVPlayerManager.shared
    @State private var activeKey = SharedAVPlayerManager.shared.activeURL
    @State private var player: AVPlayer?
    @State private var isReady = false

    init(key: String, poster: UIImage?) {
        self.key = key
        self.poster = poster
    }

    private var isAttached: Bool { SharedAVPlayerManager.mayMountFullscreenPlayer(surfaceMedia: key, activeMedia: activeKey) }

    var body: some View {
        ZStack {
            if let poster, !isAttached || !isReady {
                Image(uiImage: poster).resizable().scaledToFit()
            }
            if isAttached, let player {
                FullscreenAVPlayerLayerView(player: player, gravity: .resizeAspect, configurePip: false,
                                            onReadyForDisplay: { isReady = true })
            }
        }
        .environment(\.isCaptureShielded, true)
        .onReceive(manager.$activeURL) { activeKey = $0 }
        .onReceive(manager.$player) { player = $0 }
        .adaptiveOnChange(of: isAttached) { _, attached in if !attached { isReady = false } }
    }
}

/// Une vidéo seule, dans un aperçu : la même image et le même transport que la galerie, sans départ automatique.
struct KernelHeldVideoPlayer: View {
    let data: Data
    let mimeType: String
    @StateObject private var video = KernelHeldVideo()
    @State private var id = UUID().uuidString

    private var key: String { KernelHeldVideo.key(id) }

    var body: some View {
        KernelHeldVideoSurface(key: key, poster: nil)
            .overlay {
                VideoTransportControls(manager: .shared, accentColor: MeeshyColors.brandPrimaryHex,
                                       controls: [.playPause, .scrubber, .mute])
            }
            .background(Color.black)
            .onAppear { video.mount(data, mimeType: mimeType, key: key, plays: false) }
            .onDisappear { video.unmount(key: key) }
    }
}
