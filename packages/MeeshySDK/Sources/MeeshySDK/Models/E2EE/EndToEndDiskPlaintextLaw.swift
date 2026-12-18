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

    /// Le type qu'un message chiffré garde sur le disque : celui que la
    /// passerelle sert (`text`), jamais `sticker`, qui dirait ce que le clair est.
    public static func persistableMessageType(of message: MeeshyMessage) -> MeeshyMessage.MessageType {
        sealsOnDisk(message) && message.messageType == .sticker ? .text : message.messageType
    }

    /// La ligne telle qu'elle s'écrit : ni texte, ni sticker, ni type `sticker`
    /// pour un message chiffré de bout en bout.
    public static func sealed(_ record: MessageRecord) -> MessageRecord {
        guard sealsContent(isEncrypted: record.isEncrypted, encryptionMode: record.encryptionMode) else { return record }
        var sealed = record
        if let content = record.content, !content.isEmpty { sealed.content = E2EEWire.contentPlaceholder }
        sealed.stickerJson = nil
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

/// Les colonnes d'une ligne, encodées par l'`Encodable` synthétisé de
/// `MessageRecord` — que son propre `encode(to: PersistenceContainer)` ne peut
/// pas appeler directement.
struct MessageRecordDiskColumns: Encodable, EncodableRecord {
    let record: MessageRecord

    func encode(to encoder: Encoder) throws {
        try record.encode(to: encoder)
    }
}
