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
    /// Non nul dans une conversation chiffrée de bout en bout : aucune pièce EN
    /// CLAIR ne s'y téléverse (#11379), ni lieu ni sticker.
    var endToEndPieceRefusal: EndToEndSendRefusal? { get }
    /// Vrai dans une conversation chiffrée de bout en bout : les pièces partent
    /// chiffrées sur l'appareil, et seulement ainsi (#10789).
    var endToEndSealsPieces: Bool { get }
    /// Ce qui interdit tout envoi chiffré de cette conversation, AVANT de
    /// chiffrer une pièce (groupe, pair inconnu) ; `nil` si l'envoi peut partir.
    var endToEndRecipientRefusal: EndToEndSendRefusal? { get }
    /// La ligne optimiste `tempId` pointe encore un fichier `file://` : tant que c'est vrai, le fichier
    /// ne se supprime pas (la bulle le relit pour son aperçu et son lecteur). Une ligne absente
    /// ou pointant l'URL serveur rend `false`.
    func optimisticRowPointsToLocalFile(tempId: String) -> Bool
}

enum OptimisticRowLocality {
    /// `serverId` : la ligne prend l'identifiant serveur dès l'accusé, et montre encore le fichier local.
    static func pointsToLocalFile(_ tempId: String, serverId: String? = nil, in messages: [Message]) -> Bool {
        messages.contains { message in
            (message.id == tempId || message.clientMessageId == tempId || message.id == serverId)
                && message.attachments.contains { $0.fileUrl.hasPrefix("file://") }
        }
    }
}

extension AttachmentSendHosting {
    func optimisticRowPointsToLocalFile(tempId: String) -> Bool { false }
}

/// Le fil répond par son scelleur : c'est lui qui connaît le régime et le pair.
extension AttachmentSendHosting where Self: ConversationViewModel {
    var endToEndSealsPieces: Bool { endToEndSealer.requiresSeal }
    var endToEndRecipientRefusal: EndToEndSendRefusal? { endToEndSealer.recipientRefusal }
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
