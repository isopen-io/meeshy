import Foundation
import MeeshySDK
import os

nonisolated enum VoicemailSendOutcome: Equatable, Sendable {
    case sent
    case refusedEndToEnd
    case failed
}

@MainActor
protocol VoicemailSending {
    func send(_ recording: URL, for offer: VoicemailOffer) async -> VoicemailSendOutcome
}

/// Le vocal laissé après un appel manqué (#21180) : téléversé déclaré `voicemail` avec l'appel qu'il suit, puis
/// posté dans la conversation directe de l'appel. La passerelle juge la déclaration ; un refus en fait un vocal
/// ordinaire, jamais une erreur.
///
/// Une conversation chiffrée de bout en bout ne reçoit pas de pièce jointe depuis iOS tant que les pièces ne se
/// scellent pas (`EndToEndPieceGuard`) : la garde du fil se lit AVANT tout téléversement, et rien ne part en clair.
@MainActor
final class VoicemailSender: VoicemailSending {
    typealias Seals = @MainActor (String) async -> Bool
    typealias Upload = @MainActor (URL, UploadProvenance) async throws -> String
    typealias Post = @MainActor (String, SendMessageRequest) async throws -> Void

    private let seals: Seals
    private let upload: Upload
    private let post: Post
    private let logger = MeeshyLog.logger(.calls)

    nonisolated deinit {}

    init(
        seals: @escaping Seals = { await EndToEndDestinationGuard.live($0) },
        upload: @escaping Upload = VoicemailSender.liveUpload,
        post: @escaping Post = VoicemailSender.livePost
    ) {
        self.seals = seals
        self.upload = upload
        self.post = post
    }

    func send(_ recording: URL, for offer: VoicemailOffer) async -> VoicemailSendOutcome {
        if await seals(offer.conversationId) {
            logger.warning("voicemail refused before upload: end-to-end conversation")
            return .refusedEndToEnd
        }
        let provenance = UploadProvenance(origin: .captured, audioKind: .voicemail, voicemailCallId: offer.callId)
        do {
            let attachmentId = try await upload(recording, provenance)
            try await post(offer.conversationId, SendMessageRequest(content: nil, attachmentIds: [attachmentId], clientMessageId: ClientMessageId.generate()))
            return .sent
        } catch {
            logger.error("voicemail not sent: \(error.localizedDescription, privacy: .public)")
            return .failed
        }
    }
}

extension VoicemailSender {
    static func liveUpload(_ recording: URL, _ provenance: UploadProvenance) async throws -> String {
        guard let baseURL = URL(string: MeeshyConfig.shared.serverOrigin),
              let credential = APIClient.shared.requestCredential else { throw URLError(.userAuthenticationRequired) }
        return try await MessageAttachmentUpload.uploadMessageAttachment(
            with: TusUploadManager(baseURL: baseURL), fileURL: recording, mimeType: "audio/mp4",
            credential: credential, capturedInApp: true, provenance: provenance
        ).id
    }

    static func livePost(_ conversationId: String, _ request: SendMessageRequest) async throws {
        _ = try await MessageService.shared.send(conversationId: conversationId, request: request)
    }
}
