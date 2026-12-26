import AVFoundation
import MeeshySDK
import MeeshyUI
import SwiftUI

/// Le vocal d'un message gardé, joué depuis la MÉMOIRE : `AudioPlaybackManager` lit un fichier ou une adresse, et rien du
/// Kernel ne s'écrit en clair sur le disque.
@MainActor
final class KernelKeptVoice: NSObject, ObservableObject, StoppablePlayer {
    nonisolated deinit {}

    @Published private(set) var isPlaying = false
    @Published private(set) var progress = 0.0
    private var player: (any KernelSoundEngine)?
    private var clock: Task<Void, Never>?
    /// Change à chaque chargement et à chaque sortie : un son prêt trop tard ne se pose plus.
    private var turn = 0

    var isLoaded: Bool { player != nil }
    var duration: Double { player?.duration ?? 0 }

    /// `false` : ces octets ne se jouent pas, ou plus personne ne les attend.
    func load(_ data: Data, mimeType: String) async -> Bool {
        stop()
        player = nil
        progress = 0
        turn += 1
        let mine = turn
        guard let engine = await Self.engine(for: data, mimeType: mimeType), mine == turn, !Task.isCancelled else { return false }
        player = engine
        return true
    }

    /// `AVAudioPlayer` refuse l'Ogg/Opus des vocaux WhatsApp, qu'`AVPlayer` sait lire.
    private static func engine(for data: Data, mimeType: String) async -> (any KernelSoundEngine)? {
        if let simple = try? AVAudioPlayer(data: data), simple.prepareToPlay() { return simple }
        return await KernelStreamedSound(data, mimeType: mimeType)
    }

    func unload() {
        turn += 1
        stop()
        player = nil
        progress = 0
        PlaybackCoordinator.shared.unregisterExternal(self)
    }

    func toggle() {
        if isPlaying { stop() } else { play() }
    }

    func play() {
        guard let player, !MediaSessionCoordinator.shared.isCallActive else { return }
        PlaybackCoordinator.shared.registerExternal(self)
        PlaybackCoordinator.shared.willStartPlaying(external: self)
        MediaSessionCoordinator.shared.activatePlaybackSync(options: [])
        if progress >= 1 { player.currentTime = 0 }
        isPlaying = true
        MediaSessionCoordinator.shared.whenSessionSettled { [weak self] in
            guard let self, self.isPlaying else { return }
            self.isPlaying = player.play()
            if self.isPlaying { self.follow(player) }
        }
    }

    func seek(to fraction: Double) {
        guard let player else { return }
        player.currentTime = player.duration * min(max(fraction, 0), 1)
        progress = min(max(fraction, 0), 1)
    }

    func stop() {
        clock?.cancel()
        clock = nil
        guard isPlaying else { return }
        player?.pause()
        isPlaying = false
        MediaSessionCoordinator.shared.releaseAfterUserPause()
    }

    private func follow(_ player: any KernelSoundEngine) {
        clock?.cancel()
        clock = Task { [weak self] in
            while player.isPlaying {
                self?.progress = player.duration > 0 ? player.currentTime / player.duration : 0
                do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
            }
            guard let self, self.isPlaying else { return }
            self.progress = 1
            self.stop()
        }
    }
}

/// Ce qui joue les octets d'un son.
@MainActor
private protocol KernelSoundEngine: AnyObject {
    var duration: TimeInterval { get }
    var currentTime: TimeInterval { get set }
    var isPlaying: Bool { get }
    func play() -> Bool
    func pause()
}

extension AVAudioPlayer: @MainActor KernelSoundEngine {}

/// Un son qu'`AVPlayer` lit par le chargeur en mémoire : rien ne s'écrit sur le disque.
@MainActor
private final class KernelStreamedSound: KernelSoundEngine {
    nonisolated deinit {}
    let duration: TimeInterval
    private let loader: KernelMemoryResourceLoader
    private let player: AVPlayer

    init?(_ data: Data, mimeType: String) async {
        let loader = KernelMemoryResourceLoader(data: data, mimeType: mimeType, label: "me.meeshy.kernel.sound")
        guard let asset = loader.asset(scheme: "meeshy-memory"), let isPlayable = try? await asset.load(.isPlayable), isPlayable,
              let duration = try? await asset.load(.duration).seconds, duration.isFinite, duration > 0 else { return nil }
        self.loader = loader
        self.duration = duration
        let item = AVPlayerItem(asset: asset)
        MediaPolicyMonitor.shared.adopt(item, role: .watched)
        player = AVPlayer(playerItem: item)
    }

    var currentTime: TimeInterval {
        get { player.currentTime().seconds }
        set { player.seek(to: CMTime(seconds: newValue, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) }
    }

    var isPlaying: Bool { player.timeControlStatus != .paused }

    func play() -> Bool {
        player.play()
        return true
    }

    func pause() { player.pause() }
}

/// Le vocal et sa transcription : la langue lue est celle qu'on entend (la piste suit le texte, jamais une descente à part).
struct KernelKeptVoiceView: View {
    let pieces: [KernelKeptPiece]
    let bytes: KernelKeptBytes
    let rank: Int
    let languages: [String]
    @StateObject private var voice = KernelKeptVoice()
    @State private var showsOriginal = false
    @State private var phase: Phase = .idle
    @State private var reading: Task<Void, Never>?

    private enum Phase { case idle, loading, ready, failed }

    private var original: KernelKeptPiece { pieces[rank] }
    private var transcript: KernelKeptTranscriptChoice { .resolve(original, languages: showsOriginal ? [] : languages) }
    private var track: KernelKeptPiece {
        KernelKeptTranscriptChoice.track(of: rank, in: pieces, language: transcript.language)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            if phase == .failed {
                MeeshyMediaTransferControl(state: .failed, isPlayable: false, caption: KernelViewerCopy.failed, size: .s48,
                                           onRetry: { toggle() })
            } else {
                MeeshyWavePlayer(label: KernelKeptCopy.kind("audio"), progress: voice.progress, isPlaying: voice.isPlaying,
                                 duration: seconds, phase: phase == .loading ? .buffering : .ready,
                                 onToggle: { toggle() }, onScrub: voice.isLoaded ? { voice.seek(to: $0) } : nil)
            }
            if let text = transcript.text {
                Text(text).font(MeeshyFont.relative(MeeshyFont.bodySize)).textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if KernelKeptTranscriptChoice.resolve(original, languages: languages).isTranslated {
                MeeshyButton(showsOriginal ? KernelKeptCopy.showTranslation : KernelKeptCopy.showOriginal, systemImage: "translate",
                             kind: .text, size: .s36) {
                    silence()
                    showsOriginal.toggle()
                }
            }
        }
        .onDisappear { silence() }
    }

    private var seconds: Double { voice.isLoaded ? voice.duration : Double(track.durationMs ?? 0) / 1000 }

    private func toggle() {
        if voice.isLoaded { return voice.toggle() }
        guard phase != .loading else { return }
        phase = .loading
        reading = Task { await read() }
    }

    /// Le Kernel quitté ou la langue changée : ce qui se lisait encore ne sonnera pas.
    private func silence() {
        reading?.cancel()
        reading = nil
        voice.unload()
        phase = .idle
    }

    private func read() async {
        do {
            let wanted = track
            let data = try await bytes(KernelKeptTranscriptChoice.trackRank(of: rank, in: pieces, language: transcript.language)) { _ in }
            guard wanted == track, !Task.isCancelled else { return }
            let plays = await voice.load(data, mimeType: wanted.mimeType)
            guard !Task.isCancelled else { return }
            phase = plays ? .ready : .failed
            if plays { voice.play() }
        } catch {
            if !Task.isCancelled { phase = .failed }
        }
    }
}

/// **Lire un son depuis sa ligne** (#22774) : ses octets viennent en mémoire au premier toucher, un seul son joue à la
/// fois, et il se tait dès que la ligne s'en va : défilée, en sélection, ou le Kernel quitté.
struct KernelSoundButton: View {
    let mimeType: String
    let bytes: @MainActor (@escaping @MainActor (Double) -> Void) async throws -> Data
    @StateObject private var voice = KernelKeptVoice()
    @State private var transfer: MeeshyMediaTransferState = .ready
    @State private var reading: Task<Void, Never>?

    var body: some View {
        MeeshyMediaTransferControl(state: transfer, isPlayable: true, isPlaying: voice.isPlaying,
                                   onPlay: { toggle() }, onRetry: { toggle() }, onCancel: { silence() })
            .onDisappear { silence() }
    }

    private func toggle() {
        if voice.isLoaded { return voice.toggle() }
        transfer = .downloading(progress: nil)
        reading = Task {
            do {
                let data = try await bytes { if reading != nil { transfer = .downloading(progress: $0) } }
                guard !Task.isCancelled else { return }
                let plays = await voice.load(data, mimeType: mimeType)
                guard !Task.isCancelled else { return }
                guard plays else {
                    voice.unload()
                    transfer = .failed
                    return
                }
                transfer = .ready
                voice.play()
            } catch {
                guard !Task.isCancelled else { return }
                transfer = .failed
            }
        }
    }

    private func silence() {
        reading?.cancel()
        reading = nil
        voice.unload()
        transfer = .ready
    }
}

/// **Un son ouvert** : le lecteur du kit, sa durée et son glissé. Ses octets restent en mémoire ; des octets que
/// l'appareil ne sait pas jouer le disent.
struct KernelSoundPlayer: View {
    let data: Data
    let manifest: KernelManifest
    @StateObject private var voice = KernelKeptVoice()
    @State private var isUnreadable = false

    var body: some View {
        VStack(spacing: MeeshySpacing.xl) {
            MeeshyMedallion(systemImage: KernelCategoryLabel.icon(.audio), size: .s96)
            if isUnreadable {
                Text(KernelViewerCopy.failed).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
            } else {
                MeeshyWavePlayer(label: manifest.shownName, progress: voice.progress, isPlaying: voice.isPlaying,
                                 duration: voice.isLoaded ? voice.duration : Double(manifest.durationMs ?? 0) / 1000,
                                 onToggle: { voice.toggle() }, onScrub: { voice.seek(to: $0) })
            }
        }
        .padding(MeeshySpacing.xl)
        .task {
            let plays = await voice.load(data, mimeType: manifest.mimeType)
            if !Task.isCancelled { isUnreadable = !plays }
        }
        .onDisappear { voice.unload() }
    }
}

/// La transcription servie et la piste qui la dit.
struct KernelKeptTranscriptChoice: Equatable {
    let text: String?
    let language: String?
    let isTranslated: Bool

    static func resolve(_ piece: KernelKeptPiece, languages: [String]) -> KernelKeptTranscriptChoice {
        guard let transcript = piece.transcript else { return KernelKeptTranscriptChoice(text: nil, language: piece.language, isTranslated: false) }
        let served = transcript.served(preferredLanguages: languages)
        guard served != transcript.text, let translation = transcript.translations?.first(where: { $0.text == served }) else {
            return KernelKeptTranscriptChoice(text: transcript.text, language: transcript.language, isTranslated: false)
        }
        return KernelKeptTranscriptChoice(text: served, language: translation.language, isTranslated: true)
    }

    /// La piste traduite dans cette langue si elle a été gardée, sinon le vocal d'origine.
    static func track(of rank: Int, in pieces: [KernelKeptPiece], language: String?) -> KernelKeptPiece {
        pieces[trackRank(of: rank, in: pieces, language: language)]
    }

    static func trackRank(of rank: Int, in pieces: [KernelKeptPiece], language: String?) -> Int {
        pieces.firstIndex { piece in
            piece.role == KernelKeptPiece.translatedAudio && piece.of == rank
                && language.map { piece.language?.caseInsensitiveCompare($0) == .orderedSame } == true
        } ?? rank
    }
}
