import Foundation
import os

/// Ce qu'un envoi déclare en ouvrant sa session : l'objet que le serveur en fera, et ses métadonnées.
struct TusUploadDeclaration: Sendable {
    let fileSize: Int64
    let fileName: String
    let mimeType: String
    let uploadContext: String?
    let thumbHash: String?
    let transcription: TusUploadTranscriptionMetadata?
    let capturedInApp: Bool
    let provenance: UploadProvenance
    let blobDigest: String?

    var metadataValue: String {
        TusUploadManager.creationMetadata(
            fileName: fileName, mimeType: mimeType, uploadContext: uploadContext, thumbHash: thumbHash,
            transcription: transcription, capturedInApp: capturedInApp, provenance: provenance, blobDigest: blobDigest
        )
    }
}

/// Ce que l'ouverture d'une session a rendu.
enum TusUploadOpening: Sendable {
    /// Le fichier est parti avec elle : sa pièce jointe est déjà là.
    case finished(TusUploadResult)
    /// Le reste part en tronçons, après les octets que le serveur tient déjà.
    case opened(location: String, received: Int64)
}

extension URLError {
    private static let uploadStatusKey = "MeeshyUploadStatus"

    /// Une réponse que l'envoi ne sait pas lire garde son statut (#26581) : une panne et un refus ne se disent pas pareil.
    static func unreadableUpload(status: Int) -> URLError {
        URLError(.badServerResponse, userInfo: [uploadStatusKey: status])
    }

    /// Le statut HTTP qui a arrêté un téléversement ; `nil` : rien n'a répondu, ou l'erreur vient d'ailleurs.
    public var uploadStatus: Int? { (self as NSError).userInfo[Self.uploadStatusKey] as? Int }
}

extension TusUploadManager {

    /// Jusqu'à cette taille, un fichier part AVEC l'ouverture de sa session (`creation-with-upload`, tus 1.0) : une
    /// requête au lieu de deux (#26656). Au-delà, une coupure coûterait plus que l'aller-retour épargné.
    static let wholeFileLimit: Int64 = 4 * 1024 * 1024

    /// Les octets d'un petit fichier ; `nil` : il part en tronçons.
    static func wholeFile(at url: URL, size: Int64) -> Data? {
        guard size > 0, size <= wholeFileLimit,
              let bytes = try? Data(contentsOf: url), Int64(bytes.count) == size else { return nil }
        return bytes
    }

    /// Le refus d'une pièce jointe d'INVITÉ (#10006), ou d'un format d'image, est définitif et dit pourquoi : il remonte
    /// typé, jamais en `badServerResponse` que l'appelant rejouerait.
    static func opening(from body: Data, _ response: URLResponse) throws -> TusUploadOpening {
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        if let refusal = TusFinalRefusal(statusCode: http.statusCode, body: body) { throw refusal.error }
        // #26629 — ouvrir une session ne cherche rien : un 404 ou un 503 en texte
        // dit que la passerelle est absente, et ne compte aucun essai.
        if APIGatewayAbsence.isAnswered(statusCode: http.statusCode, data: body) { throw MeeshyError.network(.serverUnreachable) }
        if http.statusCode == 200 {
            guard let attachment = finishedAttachment(in: body) else { throw URLError(.cannotParseResponse) }
            return .finished(attachment)
        }
        guard http.statusCode == 201, let location = http.value(forHTTPHeaderField: "Location") else {
            throw URLError.unreadableUpload(status: http.statusCode)
        }
        // Un serveur qui n'a pas lu le corps ne rend pas d'offset : tout reste à envoyer.
        let received = http.value(forHTTPHeaderField: "Upload-Offset").flatMap { Int64($0) } ?? 0
        return .opened(location: location, received: max(0, received))
    }

    private struct FinishBody: Decodable {
        struct Payload: Decodable { let attachment: TusUploadResult }
        let success: Bool
        let data: Payload?
    }

    /// La pièce jointe que rend la requête qui termine un envoi. Le fichier EST bien monté côté serveur : sans ces
    /// traces, un corps illisible se traduirait par un ré-envoi complet et silencieux.
    static func finishedAttachment(in body: Data) -> TusUploadResult? {
        guard !body.isEmpty else { return nil }
        do {
            let parsed = try JSONDecoder().decode(FinishBody.self, from: body)
            if let attachment = parsed.data?.attachment { return attachment }
            logger.error("TUS finish body decoded but carried no attachment — upload succeeded server-side, client will retry the whole file")
        } catch {
            logger.error(
                "TUS finish body undecodable — upload succeeded server-side, client will retry the whole file: \(error.localizedDescription, privacy: .public)"
            )
        }
        return nil
    }
}
