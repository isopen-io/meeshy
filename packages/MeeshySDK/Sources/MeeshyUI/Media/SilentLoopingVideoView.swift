import SwiftUI
import UIKit
import AVFoundation
import MeeshySDK

// MARK: - Une petite vidéo muette, en boucle, sous un contenu (#26356)

/// **Un fichier LOCAL qui tourne sans son, sans contrôle et sans toucher.** Building block agnostique : quand le jouer
/// est à l'application (`plays`).
///
/// - le son n'est pas coupé, il est ABSENT : la vue joue une composition qui ne reçoit que la piste vidéo. Rien ne
///   réclame la session audio, donc la musique en cours ne s'arrête pas ;
/// - pause quand la couche quitte l'écran ou que l'application n'est plus au premier plan, reprise au retour ; le
///   lecteur se libère au démontage ;
/// - transparente tant que sa première image n'est pas prête : l'hôte peut poser une image fixe dessous.
public struct SilentLoopingVideoView: View {
    let fileURL: URL
    let plays: Bool

    @Environment(\.scenePhase) private var scenePhase
    @State private var onScreen = false

    public init(fileURL: URL, plays: Bool) {
        self.fileURL = fileURL
        self.plays = plays
    }

    public var body: some View {
        SilentLoopingVideoSurface(fileURL: fileURL, plays: plays && onScreen && scenePhase == .active)
            .onAppear { onScreen = true }
            .onDisappear { onScreen = false }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

private struct SilentLoopingVideoSurface: UIViewRepresentable {
    let fileURL: URL
    let plays: Bool

    func makeUIView(context: Context) -> SilentLoopingVideoUIView {
        SilentLoopingVideoUIView()
    }

    func updateUIView(_ uiView: SilentLoopingVideoUIView, context: Context) {
        uiView.show(fileURL, plays: plays)
    }

    static func dismantleUIView(_ uiView: SilentLoopingVideoUIView, coordinator: ()) {
        uiView.tearDown()
    }

    /// Le cadre vient de l'hôte, jamais de la taille du fichier (voir `MeeshyVideoSurface`).
    func sizeThatFits(_ proposal: ProposedViewSize, uiView: SilentLoopingVideoUIView, context: Context) -> CGSize? {
        guard let width = proposal.width, let height = proposal.height,
              width.isFinite, height.isFinite, width > 0, height > 0 else { return nil }
        return CGSize(width: width, height: height)
    }
}

final class SilentLoopingVideoUIView: UIView {
    nonisolated deinit {}

    override class var layerClass: AnyClass { AVPlayerLayer.self }

    private(set) var player: AVQueuePlayer?
    private var looper: AVPlayerLooper?
    private var loading: Task<Void, Never>?
    private var shown: URL?
    private var wantsPlayback = false

    private var playerLayer: AVPlayerLayer? { layer as? AVPlayerLayer }

    override var intrinsicContentSize: CGSize {
        CGSize(width: UIView.noIntrinsicMetric, height: UIView.noIntrinsicMetric)
    }

    func show(_ fileURL: URL, plays: Bool) {
        wantsPlayback = plays
        guard shown != fileURL else { return applyPlayback() }
        tearDown()
        shown = fileURL
        loading = Task { [weak self] in
            guard let film = await SilentVideoTrack.alone(from: AVURLAsset(url: fileURL)), !Task.isCancelled else { return }
            self?.attach(film)
        }
    }

    func tearDown() {
        loading?.cancel()
        loading = nil
        shown = nil
        player?.pause()
        looper?.disableLooping()
        looper = nil
        playerLayer?.player = nil
        player?.removeAllItems()
        player = nil
    }

    private func attach(_ film: AVAsset) {
        let queue = AVQueuePlayer()
        queue.isMuted = true
        queue.allowsExternalPlayback = false
        // Un décor en boucle ne tient pas l'écran allumé (#6221).
        queue.preventsDisplaySleepDuringVideoPlayback = false
        looper = AVPlayerLooper(player: queue, templateItem: AVPlayerItem(asset: film))
        MediaPolicyMonitor.shared.adopt(queue, role: .watched)
        player = queue
        playerLayer?.videoGravity = .resizeAspectFill
        playerLayer?.player = queue
        applyPlayback()
    }

    private func applyPlayback() {
        if wantsPlayback { player?.play() } else { player?.pause() }
    }
}

/// La piste vidéo d'une source, seule. `nil` pour un fichier illisible ou sans image.
enum SilentVideoTrack {
    static func alone(from source: AVAsset) async -> AVMutableComposition? {
        let film = AVMutableComposition()
        guard let track = try? await source.loadTracks(withMediaType: .video).first,
              let range = try? await track.load(.timeRange),
              let target = film.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)
        else { return nil }
        do {
            try target.insertTimeRange(range, of: track, at: .zero)
            target.preferredTransform = try await track.load(.preferredTransform)
        } catch {
            return nil
        }
        return film
    }
}
