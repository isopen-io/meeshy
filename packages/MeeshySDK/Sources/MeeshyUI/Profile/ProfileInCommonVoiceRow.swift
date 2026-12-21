import Combine
import SwiftUI
import MeeshySDK

/// La boîte du lecteur des vocaux en commun (#25254) : elle ne publie RIEN. La section la garde en vie sans
/// l'observer ; seules les rangées de vocal observent le lecteur, et ses rendus pendant la lecture restent chez elles.
@MainActor
final class ProfileInCommonVoicePlayer: ObservableObject {
    let player = AudioPlaybackManager(registerWithCoordinator: true)

    // #25296 — un `deinit` vide n'a besoin d'aucune isolation particulière ; `nonisolated` exigeait que
    // `objectWillChange` (synthétisé par ObservableObject, invisible ici) soit `Sendable`, ce qu'il n'est pas.
    deinit {}
}

/// Un vocal en commun sur le lecteur d'onde (K35) : un seul son à la fois, partagé par toutes les rangées.
struct ProfileInCommonVoiceRow: View {
    let voice: InCommonMedia
    let tint: Color
    @ObservedObject var player: AudioPlaybackManager

    var body: some View {
        let isLoaded = player.currentUrl == voice.fileUrl
        MeeshyGroupCard {
            MeeshyWavePlayer(
                label: voice.originalName ?? ProfileInCommonCopy.voice,
                progress: isLoaded ? player.progress : 0,
                isPlaying: isLoaded && player.isPlaying,
                duration: (voice.duration ?? 0) / 1000,
                tint: tint,
                phase: isLoaded && player.isLoading ? .buffering : .ready,
                onToggle: { toggle() },
                onScrub: scrub(isLoaded: isLoaded)
            )
        }
    }

    /// Le glissement n'existe que sur le vocal chargé.
    private func scrub(isLoaded: Bool) -> ((Double) -> Void)? {
        guard isLoaded else { return nil }
        return { fraction in player.seek(to: fraction) }
    }

    private func toggle() {
        guard let url = voice.fileUrl, !url.isEmpty else { return }
        if player.currentUrl == url {
            player.togglePlayPause()
        } else {
            player.play(urlString: url)
        }
    }
}
