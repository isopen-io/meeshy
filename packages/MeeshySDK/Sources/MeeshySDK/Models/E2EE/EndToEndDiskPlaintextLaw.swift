import Foundation
import GRDB

/// **Le clair d'un message chiffré de bout en bout ne s'écrit sur le disque que
/// dans le coffre libsignal** (#12999, modèle : appareil volé).
///
/// La base des messages (`meeshy.sqlite`, protégée après le premier
/// déverrouillage), le cache du fil et celui des conversations ne portent, pour
/// un tel message, que le littéral que la passerelle sert. Le fil, la ligne de
/// liste et le renvoi d'un échec relisent le clair dans le coffre, en mémoire.
/// Cette loi est appliquée là où l'on ÉCRIT (`MessageRecord` vers ses colonnes,
/// `MeeshyMessage` vers le cache), pour qu'aucun chemin d'écriture, présent ou
/// futur, n'y échappe.
public enum EndToEndDiskPlaintextLaw {

    /// La ligne est-elle celle d'un message chiffré de bout en bout ?
    public static func sealsContent(isEncrypted: Bool, encryptionMode: String?) -> Bool {
        isEncrypted && encryptionMode == E2EEWire.mode
    }

    /// Le texte que le cache garde d'un message. Un clair déchiffré sur
    /// l'appareil ne se pose que sur un message chiffré : la provenance (et sa
    /// clé du trousseau) ne se lit que pour lui.
    public static func persistableContent(of message: MeeshyMessage) -> String {
        guard sealsOnDisk(message), !message.content.isEmpty else { return message.content }
        return E2EEWire.contentPlaceholder
    }

    /// **Le sticker scellé est un clair** (#23431) : sa référence ne vit que dans
    /// le contenu chiffré, donc au coffre. Le cache du fil n'en garde rien, quel
    /// que soit son écrivain (bulle optimiste, sticker prouvé posé en mémoire,
    /// sticker qu'un serveur aurait posé sur la ligne).
    public static func persistableSticker(of message: MeeshyMessage) -> MessageSticker? {
        sealsOnDisk(message) ? nil : message.sticker
    }

    /// **Le lieu scellé est un clair** (#12526) : il ne vit que dans le contenu
    /// chiffré, donc au coffre. Le cache du fil n'en garde rien.
    public static func persistableLocation(of message: MeeshyMessage) -> SharedPlace? {
        sealsOnDisk(message) ? nil : message.location
    }

    /// **Les pièces d'un message chiffré se cachent sous leur forme OPAQUE**
    /// (#10789), celle que le serveur sert : ni nom, ni type, ni taille exacte, ni
    /// durée, ni transcription, ni adresse du clair. Leurs réactions, publiques
    /// sur le serveur, restent.
    public static func persistableAttachments(of message: MeeshyMessage) -> [MeeshyMessageAttachment] {
        sealsOnDisk(message) ? message.attachments.map(forcedOpaque) : message.attachments
    }

    /// La forme opaque d'une pièce chiffrée de bout en bout ; toute autre pièce telle quelle.
    public static func opaque(_ attachment: MeeshyMessageAttachment) -> MeeshyMessageAttachment {
        attachment.encryptionMode == E2EEWire.mode ? forcedOpaque(attachment) : attachment
    }

    private static let opaqueMimeType = "application/octet-stream"

    /// La forme opaque d'une pièce, quoi qu'elle annonce : pour celles dont on
    /// sait déjà que le MESSAGE est chiffré de bout en bout. Sa protection, que le
    /// serveur sert, reste : la perdre rouvrirait au cache ce que l'auteur ferme (#26446).
    static func forcedOpaque(_ attachment: MeeshyMessageAttachment) -> MeeshyMessageAttachment {
        MeeshyMessageAttachment(
            id: attachment.id, messageId: attachment.messageId, mimeType: opaqueMimeType,
            isViewOnce: attachment.isViewOnce, maxViewOnceCount: attachment.maxViewOnceCount,
            viewOnceCount: attachment.viewOnceCount, isBlurred: attachment.isBlurred, effectFlags: attachment.effectFlags,
            uploadedBy: attachment.uploadedBy, createdAt: attachment.createdAt,
            isEncrypted: true, encryptionMode: E2EEWire.mode,
            reactionSummary: attachment.reactionSummary, currentUserReactions: attachment.currentUserReactions
        )
    }

    /// **Les pièces d'une LIGNE chiffrée de bout en bout, telles qu'elles
    /// s'écrivent** — par l'encodage de `MessageRecord` comme par un `UPDATE`
    /// brut. Une pièce déchiffrée (nom, type, adresse du clair) prend sa forme
    /// opaque ; un blob servi, déjà opaque, reste tel quel. Le fichier local
    /// d'un envoi en cours ne reste que tant que le serveur n'a rien acquitté
    /// (`acknowledged == false`, #12952) : la bulle et le renvoi le relisent.
    /// Une colonne illisible ne s'écrit pas (fail-closed).
    static func sealedAttachments(_ json: Data?, acknowledged: Bool) -> Data? {
        guard let json else { return nil }
        guard let pieces = try? JSONDecoder().decode([MeeshyMessageAttachment].self, from: json) else { return nil }
        let sealed = pieces.map { speaksClear($0, acknowledged: acknowledged) ? forcedOpaque($0) : $0 }
        guard pieces.contains(where: { speaksClear($0, acknowledged: acknowledged) }) else { return json }
        return try? JSONEncoder().encode(sealed)
    }

    /// Ce qu'un `UPDATE` brut des pièces écrit sur cette ligne : tel quel en clair,
    /// scellé sur une ligne chiffrée de bout en bout. Un acquittement SANS pièce
    /// scelle celles que la ligne porte encore ; ailleurs, `nil` les efface.
    static func attachmentsToWrite(_ json: Data?, over existing: MessageRecord?, acknowledged: Bool) -> Data? {
        guard let existing, existing.isEndToEnd else { return json }
        return sealedAttachments(json ?? (acknowledged ? existing.attachmentsJson : nil), acknowledged: acknowledged)
    }

    private static func speaksClear(_ piece: MeeshyMessageAttachment, acknowledged: Bool) -> Bool {
        let isLocal = piece.fileUrl.hasPrefix("file:") || piece.thumbnailUrl?.hasPrefix("file:") == true
        guard piece.encryptionMode == E2EEWire.mode else { return acknowledged && isLocal }
        return isLocal || piece.mimeType != opaqueMimeType || piece.transcription != nil
    }

    /// Le type qu'un message chiffré garde sur le disque : celui que la
    /// passerelle sert (`text`), jamais `sticker`, qui dirait ce que le clair est.
    public static func persistableMessageType(of message: MeeshyMessage) -> MeeshyMessage.MessageType {
        sealsOnDisk(message) && message.messageType == .sticker ? .text : message.messageType
    }

    /// La ligne telle qu'elle s'écrit : ni texte, ni lieu, ni sticker, ni type `sticker`,
    /// ni pièce en clair pour un message chiffré de bout en bout.
    public static func sealed(_ record: MessageRecord) -> MessageRecord {
        guard sealsContent(isEncrypted: record.isEncrypted, encryptionMode: record.encryptionMode) else { return record }
        var sealed = record
        if let content = record.content, !content.isEmpty { sealed.content = E2EEWire.contentPlaceholder }
        sealed.stickerJson = nil
        sealed.locationJson = nil
        sealed.attachmentsJson = sealedAttachments(record.attachmentsJson, acknowledged: record.serverId != nil)
        if sealed.messageType == MeeshyMessage.MessageType.sticker.rawValue {
            sealed.messageType = MeeshyMessage.MessageType.text.rawValue
        }
        return sealed
    }

    /// Un message chiffré de bout en bout, ou dont le clair a été posé sur cet
    /// appareil : son clair ne s'écrit que dans le coffre.
    static func sealsOnDisk(_ message: MeeshyMessage) -> Bool {
        message.isEncrypted && (message.encryptionMode == E2EEWire.mode || message.isContentDecryptedOnDevice)
    }
}

extension MessageRecord {
    /// La ligne d'un message chiffré de bout en bout.
    var isEndToEnd: Bool {
        EndToEndDiskPlaintextLaw.sealsContent(isEncrypted: isEncrypted, encryptionMode: encryptionMode)
    }
}

/// Les colonnes d'une ligne, encodées par l'`Encodable` synthétisé de
/// `MessageRecord` — que son propre `encode(to: PersistenceContainer)` ne peut
/// pas appeler directement.
struct MessageRecordDiskColumns: Encodable, EncodableRecord {
    let record: MessageRecord

    func encode(to encoder: Encoder) throws {
        try record.encode(to: encoder)
    }
}
