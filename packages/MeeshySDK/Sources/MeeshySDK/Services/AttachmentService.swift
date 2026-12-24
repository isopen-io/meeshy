import Foundation

/// Narrow slice of `AttachmentService` covering only on-demand attachment
/// translation — the one call ConversationViewModel needs to mock. The rest
/// of `AttachmentService`'s surface (delete, transcription, status) is still
/// called directly via `.shared` throughout the app.
public protocol AttachmentTranslationProviding: Sendable {
    func translate(
        attachmentId: String,
        targetLanguages: [String],
        sourceLanguage: String?,
        generateVoiceClone: Bool?
    ) async throws -> AttachmentTranslateResponse
}

/// Enveloppe de `DELETE /attachments/:id` (#9948). La passerelle sert
/// `{ success, data: { message } }` ; une version antérieure servait
/// `{ success, data: { deleted: true } }`. Seul `success` engage le client :
/// `data` n'est pas décodé, donc les deux formes passent.
public struct AttachmentDeleteResponse: Decodable, Sendable {
    public let success: Bool
}

public final class AttachmentService: AttachmentTranslationProviding, Sendable {
    public static let shared = AttachmentService()
    private let api: APIClientProviding

    init(api: APIClientProviding = APIClient.shared) {
        self.api = api
    }

    /// Le refus de `POST /attachments/:id/transcribe` faute d'accord du
    /// demandeur (`error` du corps 403).
    static let transcriptionConsentCode = "AUDIO_TRANSCRIPTION_NOT_ENABLED"

    /// Un refus faute d'accord LÈVE `AttachmentConsentError`, comme `translate`.
    public func requestTranscription(attachmentId: String, force: Bool = false) async throws {
        let bodyData = try JSONEncoder().encode(TranscribeRequest(force: force))
        do {
            let _: SimpleAPIResponse = try await api.request(
                AttachmentsEndpoint.byAttachmentIdTranscribe(attachmentId: attachmentId),
                method: "POST",
                body: bodyData
            )
        } catch let meeshyError as MeeshyError {
            if let consent = AttachmentService.consentError(from: meeshyError) { throw consent }
            throw meeshyError
        }
    }

    public func getStatusDetails(attachmentId: String) async throws -> [AttachmentStatusUser] {
        let response: OffsetPaginatedAPIResponse<[AttachmentStatusUser]> = try await api.request(
            AttachmentsEndpoint.byAttachmentIdStatusDetails(attachmentId: attachmentId)
        )
        return response.data
    }

    public func delete(attachmentId: String) async throws {
        let _: AttachmentDeleteResponse = try await api.request(
            AttachmentsEndpoint.byAttachmentId(attachmentId: attachmentId),
            method: "DELETE",
            body: nil,
            queryItems: nil
        )
    }

    // MARK: - translate

    /// Calls `POST /attachments/:id/translate` (synchronous — result is in the
    /// HTTP response body, not delivered asynchronously via Socket.IO).
    ///
    /// On HTTP 403 with a consent payload the method throws
    /// `AttachmentConsentError` instead of the generic `MeeshyError.forbidden`.
    public func translate(
        attachmentId: String,
        targetLanguages: [String],
        sourceLanguage: String? = nil,
        generateVoiceClone: Bool? = nil
    ) async throws -> AttachmentTranslateResponse {
        let request = AttachmentTranslateRequest(
            targetLanguages: targetLanguages,
            sourceLanguage: sourceLanguage,
            generateVoiceClone: generateVoiceClone
        )
        do {
            let response: APIResponse<AttachmentTranslateResponse> = try await api.post(
                AttachmentsEndpoint.byAttachmentIdTranslate(attachmentId: attachmentId),
                body: request
            )
            return response.data
        } catch let meeshyError as MeeshyError {
            if let consent = AttachmentService.consentError(from: meeshyError) { throw consent }
            throw meeshyError
        }
    }

    static func consentError(from meeshyError: MeeshyError) -> AttachmentConsentError? {
        guard case .forbidden(_, let body) = meeshyError,
              let data = body,
              let decoded = try? JSONDecoder().decode(AttachmentConsentErrorBody.self, from: data)
        else { return nil }
        // Le refus de transcription ne nomme pas l'accord manquant : c'est
        // toujours le traitement de la voix.
        let implied = decoded.error == transcriptionConsentCode ? [ConsentPurpose.voiceData.rawValue] : nil
        guard let consents = decoded.requiredConsents ?? implied else { return nil }
        return AttachmentConsentError(
            code: decoded.error,
            message: decoded.message ?? "Consent required",
            requiredConsents: consents
        )
    }
}
