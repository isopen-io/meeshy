import AVFoundation
import Combine
import MeeshySDK
import MeeshyUI

/// Ce que l'aperçu joue : la carte, ce qui bouge dessus, et le passage choisi.
nonisolated struct ImagerClipScene: Sendable {
    let input: MessageCardInput
    let pictures: MessageCardPictures
    let source: MessageCardMotionSource
    let window: ImagerClipWindow
    let pixelWidth: Int
    let pixelHeight: Int
}

@MainActor
protocol ImagerClipPlaying: ObservableObject {
    var isPlaying: Bool { get }
    /// L'image de la carte à l'instant joué — `nil` quand rien ne joue.
    var picture: CGImage? { get }
    func play(_ scene: ImagerClipScene)
    func stop()
}

/// **LIRE L'EXTRAIT DANS L'APERÇU** (#26087) — le son fait foi : chaque image de
/// la carte est peinte à l'instant qu'on ENTEND, hors du MainActor. La lecture
/// s'arrête à la fin du passage, et la carte immobile reprend sa place.
@MainActor
final class ImagerClipPlayer: ImagerClipPlaying {
    @Published private(set) var isPlaying = false
    @Published private(set) var picture: CGImage?

    private var playback: Task<Void, Never>?
    private var player: AVPlayer?

    nonisolated static let framesPerSecond: Double = 12

    func play(_ scene: ImagerClipScene) {
        stop()
        guard let file = scene.source.sound ?? scene.source.videos.first?.file else { return }
        isPlaying = true
        MediaSessionCoordinator.shared.activatePlaybackSync(options: [])
        let item = AVPlayerItem(url: file)
        MediaPolicyMonitor.shared.adopt(item, role: .watched)
        item.forwardPlaybackEndTime = CMTime(seconds: scene.window.end, preferredTimescale: 600)
        let player = AVPlayer(playerItem: item)
        self.player = player
        playback = Task { [weak self] in
            await Self.ready(item)
            _ = await player.seek(to: CMTime(seconds: scene.window.start, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
            guard !Task.isCancelled else { return }
            player.play()
            await self?.follow(player, scene: scene)
            guard !Task.isCancelled else { return }
            self?.stop()
        }
    }

    func stop() {
        playback?.cancel()
        playback = nil
        guard let player else { return }
        player.pause()
        self.player = nil
        picture = nil
        isPlaying = false
        MediaSessionCoordinator.shared.deactivatePlaybackDeferred()
    }

    /// Un déplacement demandé à un fichier pas encore ouvert se perdrait : la lecture partirait du début.
    private static func ready(_ item: AVPlayerItem) async {
        for _ in 0..<100 where item.status == .unknown {
            do { try await Task.sleep(for: .milliseconds(20)) } catch { return }
        }
    }

    private func follow(_ player: AVPlayer, scene: ImagerClipScene) async {
        let painter = ImagerClipPainter(scene)
        while !Task.isCancelled {
            let elapsed = player.currentTime().seconds - scene.window.start
            guard elapsed.isFinite, elapsed < scene.window.duration - 0.02, player.timeControlStatus != .paused else { return }
            let painted = await painter.picture(at: max(0, elapsed))
            guard !Task.isCancelled else { return }
            if let image = painted.images[ImagerClipPainter.frameID] { picture = image }
            do {
                try await Task.sleep(for: .milliseconds(Int(1000 / Self.framesPerSecond)))
            } catch {
                return
            }
        }
    }

    nonisolated deinit {}
}

/// Peint les images de l'aperçu l'une après l'autre, sur son propre exécuteur.
private actor ImagerClipPainter {
    static let frameID = "imager.clip.frame"

    private let scene: ImagerClipScene
    private var tracks: [MessageCardMotionTrack]?

    init(_ scene: ImagerClipScene) { self.scene = scene }

    /// L'image de la carte, rendue dans la même enveloppe que ses pixels : `CGImage` ne passe pas seule d'un acteur à l'autre.
    func picture(at time: Double) async -> MessageCardPictures {
        let playing = await moving(at: time)
        let image = autoreleasepool {
            MessageCardRenderer.frame(scene.input.at(time: time), pictures: playing, pixelWidth: scene.pixelWidth, pixelHeight: scene.pixelHeight)
        }
        return MessageCardPictures.none.replacing(Self.frameID, with: image)
    }

    private func moving(at time: Double) async -> MessageCardPictures {
        let ready: [MessageCardMotionTrack]
        if let tracks {
            ready = tracks
        } else {
            ready = await MessageCardMotionTrack.opened(scene.source, start: scene.window.start, framesPerSecond: ImagerClipPlayer.framesPerSecond,
                                                        maxSize: CGSize(width: 720, height: 1280))
            tracks = ready
        }
        return await MessageCardMotionTrack.pictures(of: ready, at: time, over: scene.pictures)
    }
}
