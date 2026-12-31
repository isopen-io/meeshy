import AVFoundation
import MeeshySDK
import MeeshyUI
import SwiftUI

/// **Une vidéo du Kernel dans le lecteur plein écran commun** (#26894) : ses octets restent en mémoire, tenus en entier
/// (`KernelMemoryResourceLoader`) ou lus à mesure (`KernelStreamResourceLoader`, #26933). Cet objet garde leur chargeur en vie
/// tant que la piste est montée.
@MainActor
final class KernelHeldVideo: ObservableObject {
    nonisolated deinit {}
    private var loader: (any AVAssetResourceLoaderDelegate)?
    /// La vidéo montée ne peut plus continuer : une de ses parts n'est pas arrivée.
    @Published private(set) var isBroken = false
    private(set) var failure: (any Error)?
    /// Le montage en cours : l'échec d'un chargeur déjà remplacé ne casse pas le suivant, même de la même vidéo.
    private var mounting = UUID()
    /// Où la vidéo en était quand on l'a quittée : y revenir la reprend là. En mémoire, jamais sur le disque.
    private var left: Double?
    private let manager: SharedAVPlayerManager

    init(manager: SharedAVPlayerManager = .shared) {
        self.manager = manager
    }

    /// Ce qui tient lieu d'adresse au lecteur : jamais une adresse que le réseau ou le disque connaisse.
    nonisolated static func key(_ id: String) -> String { "kernel-memory://\(id)" }

    @discardableResult
    func mount(_ data: Data, mimeType: String, key: String, plays: Bool) -> Bool {
        guard manager.activeURL != key else { return resume(plays) }
        let loader = KernelMemoryResourceLoader(data: data, mimeType: mimeType)
        return mount(loader.asset(scheme: "kernel-memory"), servedBy: loader, key: key, plays: plays)
    }

    /// La même, sans attendre qu'elle soit arrivée en entier.
    @discardableResult
    func mount(_ content: KernelStreamedContent, key: String, plays: Bool) -> Bool {
        guard manager.activeURL != key else { return resume(plays) }
        let id = UUID()
        let loader = KernelStreamResourceLoader(content: content) { [weak self] error in
            let isGivenUp = KernelErrorWords.isCancellation(error) || error is KernelLeftDuringOperation
            Task { @MainActor in
                // Une demande qu'AVFoundation abandonne ne casse rien ; un contenu refermé sous elle (son dossier s'est reverrouillé), si.
                if isGivenUp { guard await content.isClosed else { return } }
                self?.breaks(id, by: isGivenUp ? nil : error)
            }
        }
        guard mount(loader.asset(scheme: "kernel-memory"), servedBy: loader, key: key, plays: plays) else { return false }
        mounting = id
        return true
    }

    private func mount(_ asset: AVURLAsset?, servedBy loader: any AVAssetResourceLoaderDelegate, key: String, plays: Bool) -> Bool {
        guard let asset else { return false }
        (isBroken, failure, mounting) = (false, nil, UUID())
        manager.isForceMuted = false
        let item = AVPlayerItem(asset: asset)
        MediaPolicyMonitor.shared.adopt(item, role: .watched)
        if let left { item.seek(to: CMTime(seconds: left, preferredTimescale: 600), completionHandler: nil) }
        manager.load(held: item, key: key)
        self.loader = loader
        return resume(plays)
    }

    private func resume(_ plays: Bool) -> Bool {
        if plays { manager.play() }
        return true
    }

    private func breaks(_ id: UUID, by error: (any Error)?) {
        guard mounting == id, loader != nil else { return }
        failure = error
        isBroken = true
    }

    /// Vue jusqu'au bout, ou à peine commencée, elle repart du début. Quittée avant d'avoir une durée, elle garde sa place d'avant.
    nonisolated static func resumePoint(at time: Double, of duration: Double, before: Double? = nil) -> Double? {
        guard duration > 0 else { return before }
        return time > 1 && duration - time > 1 ? time : nil
    }

    func unmount(key: String) {
        if manager.activeURL == key { left = Self.resumePoint(at: manager.currentTime, of: manager.duration, before: left) }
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
