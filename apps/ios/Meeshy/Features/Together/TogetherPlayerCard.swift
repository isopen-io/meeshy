import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// Le lecteur flottant d'une séance « ensemble » (#17097, iso `together-player.tsx`) : qui lit avec moi, le média, et
/// les commandes de l'APP — lecture, pause, déplacement — que `TogetherPlaybackDriver` relaie chez l'autre quand elles
/// changent l'état partagé. Quitter ferme la séance chez les deux.
struct TogetherPlayerCard: View {
    let session: TogetherSession
    let partnerName: String
    let clockOffsetMs: Double
    let onSync: (_ playing: Bool, _ positionMs: Double) -> Void
    let onLeave: () -> Void

    @StateObject private var surface = TogetherAVSurface()
    @State private var driver: TogetherPlaybackDriver?
    @State private var scrubbingMs: Double?
    @Environment(\.colorScheme) private var colorScheme

    private var isDark: Bool { colorScheme == .dark }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            header
            media
            controls
        }
        .padding(MeeshySpacing.md)
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.smPlus), tone: .theme)
        .frame(maxWidth: 440)
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.bottom, MeeshySpacing.md)
        .accessibilityElement(children: .contain)
        .task(id: session.sessionId) { await start() }
        .adaptiveOnChange(of: session.playback) { _, playback in
            driver?.apply(playback, clockOffsetMs: clockOffsetMs)
        }
        .adaptiveOnChange(of: surface.phase) { _, phase in
            guard phase == .unavailable else { return }
            UIAccessibility.post(notification: .announcement, argument: TogetherWording.unavailable)
        }
        .onDisappear { surface.stop() }
    }

    private var header: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: session.started.media == .video ? "play.rectangle.fill" : "headphones")
                .foregroundStyle(MeeshyColors.brandPrimary)
                .accessibilityHidden(true)
            Text(TogetherWording.with(name: partnerName))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                .lineLimit(1)
            Spacer(minLength: MeeshySpacing.sm)
            Button(action: onLeave) {
                Text(TogetherWording.leave)
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(MeeshyColors.brandPrimary)
                    .frame(minWidth: MeeshyControlSize.tapTarget, minHeight: MeeshyControlSize.tapTarget)
            }
            .accessibilityIdentifier("together.leave")
        }
    }

    /// Le média lui-même : la vidéo, une fois prête. L'attente, la lecture et l'échec se lisent sur le bouton du média.
    @ViewBuilder private var media: some View {
        if surface.phase == .ready, session.started.media == .video, let player = surface.player {
            TogetherVideoLayer(player: player)
                .aspectRatio(16 / 9, contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
                .accessibilityHidden(true)
        }
    }

    /// Le bouton du média porte SON état (règle 9) : l'anneau pendant le chargement, ▶ / ⏸ prêt, ↻ après un échec.
    private var controls: some View {
        HStack(spacing: MeeshySpacing.md) {
            MeeshyMediaTransferControl(
                state: TogetherMediaControl.state(for: surface.phase),
                isPlayable: true,
                isPlaying: surface.playing,
                size: .s44,
                tone: .theme,
                tint: MeeshyColors.brandPrimary,
                onPlay: { driver?.gesture(surface.playing ? .pause : .play) },
                onRetry: { Task { await retry() } }
            )
            .accessibilityIdentifier("together.playPause")
            if surface.phase == .ready {
                Slider(
                    value: Binding(get: { scrubbingMs ?? surface.progressMs }, set: { scrubbingMs = $0 }),
                    in: 0...max(surface.durationMs, 1),
                    onEditingChanged: { editing in
                        guard !editing, let target = scrubbingMs else { return }
                        scrubbingMs = nil
                        driver?.gesture(.seek(toMs: target))
                    }
                )
                .tint(MeeshyColors.brandPrimary)
                .accessibilityLabel(TogetherWording.position)
            } else if surface.phase == .unavailable {
                Text(TogetherWording.unavailable)
                    .font(.footnote)
                    .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityHidden(true)
            }
            Spacer(minLength: 0)
        }
        .frame(minHeight: MeeshyControlSize.tapTarget)
    }

    private func retry() async {
        surface.stop()
        surface.reset()
        await start()
    }

    private func start() async {
        let driver = TogetherPlaybackDriver(surface: surface) { playing, positionMs in onSync(playing, positionMs) }
        self.driver = driver
        await surface.load(attachmentId: session.started.attachmentId)
        surface.onTick = { [weak driver] in driver?.tick() }
        driver.apply(session.playback, clockOffsetMs: clockOffsetMs)
    }
}

/// L'étape du lecteur « ensemble » lue comme l'état du bouton de média du kit : le chargement est un téléchargement à
/// l'avancement inconnu, l'indisponible un échec qu'on peut reprendre.
enum TogetherMediaControl {
    static func state(for phase: TogetherAVSurface.Phase) -> MeeshyMediaTransferState {
        switch phase {
        case .loading: return .downloading(progress: nil)
        case .ready: return .ready
        case .unavailable: return .failed
        }
    }
}
