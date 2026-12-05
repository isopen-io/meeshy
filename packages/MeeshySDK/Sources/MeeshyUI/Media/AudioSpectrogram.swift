import AVFoundation
import Combine
import Foundation
import MeeshySDK

// MARK: - Le spectrogramme d'un son lu

/// **Le spectre d'un talkie lu, précalculé hors du fil principal** (#21694). Le lecteur pilote un `AVAudioPlayer`, qui
/// ne donne aucune prise sur le PCM joué : le son est donc analysé une fois, par fenêtres de 1024 échantillons tous
/// les `AudioSpectrumLaw.hop(duration:)`, par le même analyseur que le talkie en direct, et chaque fenêtre réduite à
/// `AudioSpectrumLaw.barCount` barres. La vue lit la trame de l'instant ; au repos, la moyenne.
///
/// La mémoire est bornée (`AudioSpectrumLaw.maximumFrames` × 32 flottants, 450 Ko au plus) et rendue avec la vue.
/// Une nouvelle analyse (changement de piste, de langue) annule la précédente.
@MainActor
public final class AudioSpectrogram: ObservableObject {
    @Published public private(set) var frames: [[Float]] = []
    @Published public private(set) var hop: TimeInterval = AudioSpectrumLaw.minimumHop
    public private(set) var restingFrame: [Float] = AudioSpectrumLaw.restingFrame(frames: [])

    private var analyzedKey: String?
    private var task: Task<Void, Never>?

    public init() {}

    /// Analyse la piste `urlString` (distante ou `file://`), une fois par piste.
    public func analyze(urlString: String) {
        guard analyzedKey != urlString else { return }
        analyzedKey = urlString
        task?.cancel()
        frames = []
        restingFrame = AudioSpectrumLaw.restingFrame(frames: [])
        guard let remote = MeeshyConfig.resolveMediaURL(urlString) ?? URL(string: urlString) else { return }
        task = Task { [weak self] in
            guard let local = await CacheCoordinator.audioLocalFileURLAwait(for: remote) else { return }
            let result = try? await AudioSpectrogramExtractor.frames(from: local)
            guard !Task.isCancelled, let self, let result else { return }
            self.hop = result.hop
            self.restingFrame = AudioSpectrumLaw.restingFrame(frames: result.frames)
            self.frames = result.frames
        }
    }

    nonisolated deinit {
        task?.cancel()
    }
}

// MARK: - L'extracteur

/// Ouvre le son, le ramène en mono, et rend une trame de barres par pas d'analyse. `@concurrent` : le calcul quitte
/// le fil principal, quel que soit l'appelant, et s'arrête quand la tâche qui l'attend est annulée.
nonisolated enum AudioSpectrogramExtractor {
    @concurrent
    static func frames(from url: URL) async throws -> (frames: [[Float]], hop: TimeInterval) {
        let file = try AVAudioFile(forReading: url)
        let format = file.processingFormat
        let sampleRate = format.sampleRate
        let length = TalkieSpectrumAnalyzerWindow.length
        guard sampleRate > 0, file.length > 0,
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(length)) else {
            return ([], AudioSpectrumLaw.minimumHop)
        }
        let duration = Double(file.length) / sampleRate
        let hop = AudioSpectrumLaw.hop(duration: duration)
        let frameCount = min(AudioSpectrumLaw.maximumFrames, Int(duration / hop))
        let analyzer = TalkieSpectrumAnalyzer(sampleRate: sampleRate, fftSize: length)
        let channelCount = Int(format.channelCount)
        var mono = [Float](repeating: 0, count: length)
        var frames: [[Float]] = []
        frames.reserveCapacity(frameCount)
        for index in 0..<frameCount {
            try Task.checkCancellation()
            file.framePosition = AVAudioFramePosition(Double(index) * hop * sampleRate)
            buffer.frameLength = 0
            try file.read(into: buffer, frameCount: AVAudioFrameCount(length))
            let read = Int(buffer.frameLength)
            guard read > 0, let channels = buffer.floatChannelData else { break }
            for sample in 0..<length {
                guard sample < read else { mono[sample] = 0; continue }
                var sum: Float = 0
                for channel in 0..<channelCount { sum += channels[channel][sample] }
                mono[sample] = sum / Float(max(1, channelCount))
            }
            let bands = mono.withUnsafeBufferPointer { analyzer.bands($0) }
            frames.append(AudioSpectrumLaw.bars(bands: bands))
        }
        return (frames, hop)
    }
}

/// La fenêtre d'analyse d'un son lu : celle du talkie en direct.
nonisolated enum TalkieSpectrumAnalyzerWindow {
    static let length = 1024
}
