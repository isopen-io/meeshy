import SwiftUI
import Photos
import AVFoundation
import MeeshySDK
import MeeshyUI

/// **Le lecteur en ligne de la Galerie** (#25156) : à une image par rangée, une
/// vidéo de la pellicule se joue dans sa tuile — lecture et pause, avancer et
/// reculer, une seule à la fois (`RecentMediaInlinePlayback`).
///
/// `MeeshyVideoPlayer` du kit lit une PIÈCE JOINTE (`MeeshyMessageAttachment`,
/// téléchargement et cache compris) : une vidéo de la photothèque n'en est pas
/// une. Ce lecteur reprend la séquence de session de l'aperçu
/// (`RecentMediaPreview`) : les autres lecteurs se taisent, puis la session
/// s'arme ; elle se relâche à l'arrêt.
@MainActor
final class RecentMediaInlinePlayer: ObservableObject {
    @Published private(set) var playback = RecentMediaInlinePlayback()
    @Published private(set) var player: AVPlayer?
    private var loading: Task<Void, Never>?

    nonisolated deinit {}

    func toggle(_ asset: PHAsset, model: RecentMediaStripModel) {
        let id = asset.localIdentifier
        let wasCurrent = playback.current == id
        playback.toggle(id)
        guard wasCurrent else { return start(asset, model: model) }
        if playback.isPaused { player?.pause() } else { player?.play() }
    }

    func skip(forward: Bool) {
        guard let player else { return }
        let duration = player.currentItem?.duration.seconds
        let target = RecentMediaInlinePlayback.seek(from: player.currentTime().seconds,
                                                    by: forward ? RecentMediaInlinePlayback.skipSeconds : -RecentMediaInlinePlayback.skipSeconds,
                                                    duration: duration)
        player.seek(to: CMTime(seconds: target, preferredTimescale: 600))
    }

    func stop() {
        loading?.cancel()
        loading = nil
        guard playback.current != nil else { return }
        player?.pause()
        player = nil
        playback.stop()
        MediaSessionCoordinator.shared.deactivatePlaybackSync()
    }

    func columnsChanged(to columns: Int) {
        if columns != 1 { stop() }
    }

    private func start(_ asset: PHAsset, model: RecentMediaStripModel) {
        loading?.cancel()
        player?.pause()
        player = nil
        let id = asset.localIdentifier
        loading = Task { [weak self] in
            guard let item = await model.videoPlayerItem(for: asset), let self,
                  !Task.isCancelled, self.playback.current == id else { return }
            let next = AVPlayer(playerItem: item)
            next.allowsExternalPlayback = false
            next.preventsDisplaySleepDuringVideoPlayback = false
            PlaybackCoordinator.shared.stopAll()
            MediaSessionCoordinator.shared.activateContentPlayback(.audible)
            self.player = next
            if !self.playback.isPaused { next.play() }
        }
    }
}

/// Les contrôles de la vidéo d'une tuile à une image par rangée : la surface
/// de lecture quand elle joue, puis reculer · lecture/pause · avancer.
struct RecentMediaInlineVideo: View {
    let asset: PHAsset
    let model: RecentMediaStripModel
    @ObservedObject var player: RecentMediaInlinePlayer

    private var isCurrent: Bool { player.playback.current == asset.localIdentifier }

    var body: some View {
        ZStack(alignment: .bottom) {
            if isCurrent, let shown = player.player {
                PreviewVideoSurface(player: shown, gravity: .resizeAspectFill)
                    .allowsHitTesting(false)
            }
            controls
                .padding(.bottom, MeeshySpacing.sm)
        }
    }

    private var controls: some View {
        HStack(spacing: MeeshySpacing.md) {
            if isCurrent {
                control("gobackward.10", label: String(localized: "composer.gallery.video.back", defaultValue: "Reculer de 10 secondes", bundle: .main)) {
                    player.skip(forward: false)
                }
            }
            control(player.playback.isPlaying(asset.localIdentifier) ? "pause.fill" : "play.fill",
                    label: player.playback.isPlaying(asset.localIdentifier)
                        ? String(localized: "composer.gallery.video.pause", defaultValue: "Pause", bundle: .main)
                        : String(localized: "composer.gallery.video.play", defaultValue: "Lire la vidéo", bundle: .main)) {
                player.toggle(asset, model: model)
            }
            if isCurrent {
                control("goforward.10", label: String(localized: "composer.gallery.video.forward", defaultValue: "Avancer de 10 secondes", bundle: .main)) {
                    player.skip(forward: true)
                }
            }
        }
        .padding(.horizontal, MeeshySpacing.sm)
        .meeshyGlass(in: Capsule(), isInteractive: true)
    }

    private func control(_ symbol: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(MeeshyFont.relative(MeeshyIconSize.md, weight: .semibold))
                .foregroundStyle(Color.primary)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}
