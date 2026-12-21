import Foundation

/// **Ce que la passerelle ANNONCE en clair sur une ligne chiffrée de bout en
/// bout n'est jamais tenu pour vrai** (#24408, miroir d'Android #24341).
///
/// En bout en bout, réagir et épingler voyagent en signaux chiffrés (#13142,
/// Sesame + Double Ratchet, authentifiés par la session de l'auteur) : la
/// passerelle n'en sait rien, et ses routes en clair y répondent
/// `409 E2EE_SIGNAL_CHANNEL_REQUIRED`. Un `reaction:added`, un
/// `message:pinned`, un `attachment:reaction-added` ou un résumé servi qui vise
/// une telle ligne ne vient donc d'aucun membre.
///
/// Modèle de menace : serveur compromis, qui fabrique la réaction ou l'épingle
/// d'un correspondant. Hors du modèle : un appareil qui n'a jamais vu la
/// conversation chiffrée croit le serveur sur sa première lecture (#12520).
///
/// Site UNIQUE : le fil ouvert, le fil fermé, l'écriture en base et la fusion
/// d'une page servie l'interrogent ; aucun ne réécrit la règle.
public enum ServedSignalAdmission {

    /// Cet appareil a-t-il appris cette conversation chiffrée de bout en bout ?
    /// L'app le lit dans la mémoire du compte ; le SDK n'en garde rien.
    public typealias ConversationSeals = @Sendable (String) -> Bool

    /// **La ligne est-elle scellée ?** Le mode bout en bout, un mode inconnu,
    /// `isEncrypted` sans mode lisible par le serveur
    /// (`DeviceTranslationEligibility.serverReadsMessage`, la loi unique du
    /// « lisible par le serveur »), ou le littéral scellé sur une ligne
    /// chiffrée. Jamais le mode seul : la passerelle sert une ligne scellée
    /// sans lui. Une ligne `server` / `hybrid` reste lisible par la passerelle,
    /// qui y sert légitimement réactions et épingles.
    public static func sealsRow(isEncrypted: Bool, encryptionMode: String?, content: String?) -> Bool {
        let serverReads = DeviceTranslationEligibility.serverReadsMessage(
            conversationEncryptionMode: nil, isEncrypted: isEncrypted, encryptionMode: encryptionMode
        )
        return !serverReads || (isEncrypted && content == E2EEWire.contentPlaceholder)
    }

    public static func sealsRow(_ record: MessageRecord) -> Bool {
        sealsRow(isEncrypted: record.isEncrypted, encryptionMode: record.encryptionMode, content: record.content)
    }

    public static func sealsRow(_ api: APIMessage) -> Bool {
        sealsRow(isEncrypted: api.isEncrypted ?? false, encryptionMode: api.encryptionMode, content: api.content)
    }

    /// Un clair posé par CET appareil scelle la ligne, quelles que soient les
    /// étiquettes servies : la provenance prime (audit #12950).
    public static func sealsRow(_ message: MeeshyMessage) -> Bool {
        message.isContentDecryptedOnDevice
            || sealsRow(isEncrypted: message.isEncrypted, encryptionMode: message.encryptionMode, content: message.content)
    }

    /// Une réaction ou une épingle annoncée en clair s'applique-t-elle ? Jamais
    /// à une ligne scellée, ni à aucune ligne d'une conversation apprise
    /// chiffrée : écrite avant l'activation, elle reçoit désormais ses gestes
    /// par le canal des signaux. Une ligne encore inconnue (`nil`) se juge sur
    /// la conversation seule ; elle se rejuge à son arrivée.
    public static func applies(conversationSealed: Bool, rowSealed: Bool?) -> Bool {
        !conversationSealed && rowSealed != true
    }

    public static func applies(conversationSealed: Bool, to record: MessageRecord?) -> Bool {
        applies(conversationSealed: conversationSealed, rowSealed: record.map { sealsRow($0) })
    }

    public static func applies(conversationSealed: Bool, to message: MeeshyMessage?) -> Bool {
        applies(conversationSealed: conversationSealed, rowSealed: message.map { sealsRow($0) })
    }

    public static func applies(conversationSealed: Bool, to api: APIMessage?) -> Bool {
        applies(conversationSealed: conversationSealed, rowSealed: api.map { sealsRow($0) })
    }
}
