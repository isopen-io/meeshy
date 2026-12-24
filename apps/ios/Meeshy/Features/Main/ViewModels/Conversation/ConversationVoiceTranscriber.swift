import Foundation
import MeeshySDK

/// Le vocal qu'on demande de transcrire : la pièce, et son message quand la
/// surface le connaît.
struct VoicePiece {
    let attachment: MessageAttachment
    var message: Message? = nil
}

/// Ce que la surface qui a demandé doit savoir.
enum VoiceTranscriptionOutcome: Equatable {
    /// La passerelle a accepté : le texte arrivera par socket.
    case requested
    /// Rien ne viendra : l'attente se lève, « Transcrire » revient.
    case refused
}

/// Ce que le transcripteur demande au fil qui l'héberge.
@MainActor
protocol VoiceTranscriptionThread: AnyObject {
    /// L'accord vient d'être posé par la passerelle : les notes qui le
    /// réclament se retirent.
    func voiceConsentWasGranted()
}

/// **« Transcrire », partout dans une conversation** (#26306) — la bulle, la
/// fiche du message et le plein écran posent la même demande au même endroit.
///
/// Un refus faute d'accord ouvre le message d'accord sur la surface qui a
/// demandé (`askingSurface`). Accepté, la demande repart SEULE, une fois : un
/// second refus rend la main, sans rouvrir le message. « Plus tard » ne fait
/// rien. Une surface qui disparaît pendant la question répond « plus tard ».
@MainActor
final class ConversationVoiceTranscriber: ObservableObject {
    // Isolé au MainActor : une deinit isolée tue xctest au démontage hors
    // d'une tâche (iOS 18.4+/26). Garde : MainActorDeinitSourceGuardTests.
    nonisolated deinit {}

    typealias ServerRequest = @MainActor (String) async throws -> Void

    /// Le code du refus de `POST /attachments/:id/transcribe` faute d'accord.
    nonisolated static let consentRefusalCode = "AUDIO_TRANSCRIPTION_NOT_ENABLED"

    /// La surface du fil lui-même, distincte des feuilles et des plein écrans
    /// posés par-dessus : une alerte ne se présente que depuis ce qui est visible.
    let threadSurface = UUID()
    /// La surface qui pose la question en ce moment.
    @Published private(set) var askingSurface: UUID?

    private let server: ServerRequest
    private let consent: any VoiceConsentGateProviding
    private let toast: FeedbackToastSurfacing?
    private var thread: (any VoiceTranscriptionThread)?
    private var answer: CheckedContinuation<Bool, Never>?
    private var inFlight: Set<String> = []

    init(
        consent: any VoiceConsentGateProviding,
        toast: FeedbackToastSurfacing? = nil,
        server: @escaping ServerRequest = { try await AttachmentService.shared.requestTranscription(attachmentId: $0) }
    ) {
        self.consent = consent
        self.toast = toast
        self.server = server
    }

    /// Idempotent : le premier fil attaché reste.
    func attach(_ makeThread: () -> any VoiceTranscriptionThread) {
        guard thread == nil else { return }
        thread = makeThread()
    }

    func transcribe(_ piece: VoicePiece, from surface: UUID) async -> VoiceTranscriptionOutcome {
        let id = piece.attachment.id
        guard inFlight.insert(id).inserted else { return .refused }
        defer { inFlight.remove(id) }
        return await requestFromServer(id, surface: surface)
    }

    // MARK: - L'accord

    /// La réponse au message d'accord. Sans question ouverte, sans effet.
    func answerConsent(_ accepted: Bool) {
        askingSurface = nil
        answer?.resume(returning: accepted)
        answer = nil
    }

    /// La surface se retire : sa question vaut « plus tard », celle d'une autre reste.
    func withdraw(_ surface: UUID) {
        guard askingSurface == surface else { return }
        answerConsent(false)
    }

    // MARK: - Le serveur

    private enum ServerVerdict { case accepted, consentMissing, refused }

    private func requestFromServer(_ id: String, surface: UUID) async -> VoiceTranscriptionOutcome {
        switch await askServer(id) {
        case .accepted: return .requested
        case .refused: return .refused
        case .consentMissing:
            guard await obtainsConsent(from: surface) else { return .refused }
            return await askServer(id) == .accepted ? .requested : .refused
        }
    }

    private func askServer(_ id: String) async -> ServerVerdict {
        do {
            try await server(id)
            return .accepted
        } catch {
            return Self.isConsentRefusal(error) ? .consentMissing : .refused
        }
    }

    private func obtainsConsent(from surface: UUID) async -> Bool {
        guard answer == nil else { return false }
        let accepted = await withCheckedContinuation { continuation in
            answer = continuation
            askingSurface = surface
        }
        guard accepted else { return false }
        do {
            try await consent.grant()
        } catch {
            (toast ?? FeedbackToastManager.shared).showError(VoiceConsentGate.grantFailureMessage)
            return false
        }
        thread?.voiceConsentWasGranted()
        return true
    }

    /// La passerelle pose le motif dans `error`, sans `requiredConsents` : le
    /// refus se lit dans le corps du 403.
    nonisolated static func isConsentRefusal(_ error: Error) -> Bool {
        if let consent = error as? AttachmentConsentError { return consent.code == consentRefusalCode }
        guard case .forbidden(_, let body?)? = error as? MeeshyError,
              let json = try? JSONSerialization.jsonObject(with: body) as? [String: Any]
        else { return false }
        return json["error"] as? String == consentRefusalCode || json["code"] as? String == consentRefusalCode
    }
}

/// Le fil ouvert, vu du transcripteur.
@MainActor
final class ConversationVoiceThread: VoiceTranscriptionThread {
    nonisolated deinit {}

    private weak var viewModel: ConversationViewModel?

    init(_ viewModel: ConversationViewModel) {
        self.viewModel = viewModel
    }

    func voiceConsentWasGranted() {
        viewModel?.collaborators.voiceConsentRefresher.supersede()
        viewModel?.voiceConsentMissing = false
    }
}
