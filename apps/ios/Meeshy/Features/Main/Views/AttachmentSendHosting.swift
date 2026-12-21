import Foundation
import MeeshySDK

@MainActor
protocol AttachmentSendHosting: AnyObject {
    var conversationId: String { get }
    var messageTranscriptions: [String: MessageTranscription] { get set }
    var messageTranscriptionsByAttachment: [String: MessageTranscription] { get set }
    func send(_ outgoing: OutgoingMessage) async -> Result<SentMessageReceipt, SendFailure>
    func recordSendFailure(tempId: String, error: any Error) async
    func markOptimisticMediaFailed(tempId: String, reason: String) async
    /// Non nul dans une conversation chiffrée de bout en bout : aucune pièce ne s'y téléverse (#11379).
    var endToEndPieceRefusal: EndToEndSendRefusal? { get }
    /// La ligne optimiste `tempId` pointe encore un fichier `file://` : tant que c'est vrai, le fichier
    /// ne se supprime pas (la bulle le relit pour son aperçu et son lecteur). Une ligne absente
    /// (réconciliée sous l'identifiant serveur) ou pointant l'URL serveur rend `false`.
    func optimisticRowPointsToLocalFile(tempId: String) -> Bool
}

enum OptimisticRowLocality {
    static func pointsToLocalFile(_ tempId: String, in messages: [Message]) -> Bool {
        messages.contains { message in
            (message.id == tempId || message.clientMessageId == tempId)
                && message.attachments.contains { $0.fileUrl.hasPrefix("file://") }
        }
    }
}

extension AttachmentSendHosting {
    func optimisticRowPointsToLocalFile(tempId: String) -> Bool { false }
}

enum LocalTranscriptionPlacement {

    /// Pose les transcriptions locales sur la bulle `tempId`, par pièce ET par message
    /// (le chemin mono-audio lit `messageTranscriptions[msg.id]`). Idempotent.
    static func place(_ transcriptions: [MessageTranscription], tempId: String, on host: any AttachmentSendHosting) {
        guard let first = transcriptions.first else { return }
        for transcription in transcriptions {
            host.messageTranscriptionsByAttachment[transcription.attachmentId] = transcription
        }
        host.messageTranscriptions[tempId] = first
    }
}
