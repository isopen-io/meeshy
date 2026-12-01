import Foundation
import MeeshySDK

/// L'enregistreur de la messagerie d'appel manqué (#21180) : il s'arrête seul à 1:15, garde la prise prête à
/// partir ou à être jetée, et l'envoie déclarée `voicemail` avec l'appel qu'elle suit.
@MainActor
final class CallVoicemailRecorder: ObservableObject {
    enum Phase: Equatable {
        case offered, recording, recorded, sending, failed
    }

    @Published private(set) var phase: Phase = .offered
    @Published private(set) var elapsed: TimeInterval = 0

    private let recorder: any AudioRecordingProviding
    private let sender: any VoicemailSending
    private let refused: @MainActor (EndToEndSendRefusal) -> Void
    private var recording: URL?
    private var clock: Task<Void, Never>?

    nonisolated deinit {}

    init(
        recorder: any AudioRecordingProviding = AudioRecorderManager.shared,
        sender: any VoicemailSending = VoicemailSender(),
        refused: @escaping @MainActor (EndToEndSendRefusal) -> Void = {
            FeedbackToastManager.shared.showError($0.userMessage)
        }
    ) {
        self.recorder = recorder
        self.sender = sender
        self.refused = refused
    }

    var secondsLeftToShow: Int? { VoicemailRecordingBudget.secondsLeftToShow(after: elapsed) }

    func start() {
        guard phase == .offered else { return }
        recorder.configure(with: .standard)
        recorder.startRecording()
        elapsed = 0
        phase = .recording
        clock = Task { [weak self] in
            while !Task.isCancelled {
                _ = await cancellableSleep(for: .milliseconds(200))
                guard let self, !Task.isCancelled else { return }
                self.tick(self.recorder.duration)
            }
        }
    }

    func tick(_ duration: TimeInterval) {
        guard phase == .recording else { return }
        elapsed = min(duration, VoicemailRecordingBudget.limit)
        if VoicemailRecordingBudget.isExhausted(after: duration) { stop() }
    }

    func stop() {
        guard phase == .recording else { return }
        clock?.cancel()
        clock = nil
        recording = recorder.stopRecording()
        phase = recording == nil ? .offered : .recorded
    }

    func discard() {
        clock?.cancel()
        clock = nil
        if phase == .recording { recorder.cancelRecording() }
        recording.map { try? FileManager.default.removeItem(at: $0) }
        recording = nil
        phase = .offered
    }

    /// `true` quand l'écran de fin peut se retirer : le message est parti, ou rien ne pouvait partir.
    func send(for offer: VoicemailOffer) async -> Bool {
        guard let recording, phase == .recorded || phase == .failed else { return false }
        phase = .sending
        switch await sender.send(recording, for: offer) {
        case .sent:
            try? FileManager.default.removeItem(at: recording)
            self.recording = nil
            return true
        case .refusedEndToEnd:
            refused(.contentUnsealable)
            discard()
            return true
        case .failed:
            phase = .failed
            return false
        }
    }
}
