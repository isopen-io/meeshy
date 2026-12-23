import Foundation
import MeeshySDK

/// Le régime de chiffrement d'une conversation, tel que l'utilisateur le lit
/// (#12880). Même lecture que `DeviceTranslationEligibility.serverReadsMessage` :
/// seuls l'absence de mode, `server` et `hybrid` laissent le serveur lire ; un
/// mode inconnu se lit comme le bout en bout.
enum ConversationEncryptionRegime: Equatable {
    case none
    case server
    case hybrid
    case endToEnd

    init(mode: String?) {
        switch (mode ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
        case "": self = .none
        case "server": self = .server
        case "hybrid": self = .hybrid
        default: self = .endToEnd
        }
    }

    /// Une valeur, sans jargon : le régime nommé (la rangée porte déjà le titre
    /// « Chiffrement » — règle 2 de l'épure, #18078). Le bout en bout, propre à
    /// Meeshy, dit en plus ce qu'il FAIT des messages (règle 7).
    var summary: String {
        switch self {
        case .none:
            String(localized: "conversation.encryption.summary.none",
                   defaultValue: "Non chiffrée", bundle: .main)
        case .server:
            String(localized: "conversation.encryption.summary.server",
                   defaultValue: "Chiffrée sur nos serveurs", bundle: .main)
        case .hybrid:
            String(localized: "conversation.encryption.summary.hybrid",
                   defaultValue: "Chiffrée sur nos serveurs, avec vérification entre appareils compatibles", bundle: .main)
        case .endToEnd:
            String(localized: "conversation.encryption.summary.endToEnd",
                   defaultValue: "Chiffrée de bout en bout : seuls les participants lisent", bundle: .main)
        }
    }
}

/// Ce que la fiche Chiffrement explique de la conversation ouverte (#12880,
/// directive du porteur) : qui peut lire, ce qui fonctionne, ce qui
/// manque et pourquoi, ce qui n'est pas encore livré, les appareils, la
/// bascule. Chaque fait est relevé dans le code qui le produit :
/// - `server` et `hybrid` : la passerelle chiffre le texte avec sa propre clé
///   (`MessageProcessor.getEncryptionContext`) ; en `hybrid`, aucun client ne
///   produit de couche de bout en bout (`EndToEndSendGate.requiresSeal`) ;
/// - `e2ee` : refus du clair, des pièces, de l'édition et du transfert par la
///   passerelle (`e2eeSendAdmission`, `messageEditAdmission`, `forwardAdmission`),
///   aperçu de notification protégé (`messageNotificationFanOut`), recherche
///   qui écarte les messages chiffrés, file hors ligne refusée et traduction sur
///   l'appareil seulement (`EndToEndSendRefusal`, `DeviceTranslationEligibility`) ;
/// - pièces jointes `e2ee` (#10789) : blob opaque, ni TTS ni média dans le push
///   (`la-passerelle-garde-une-piece-e2ee-comme-un-blob-opaque`), web qui ne
///   les ouvre pas, aucune modération serveur ;
/// - appareils : 16 au plus (`E2EE_MAX_ACTIVE_DEVICES`), clés du trousseau
///   `ThisDeviceOnly` ;
/// - bascule : `mayActivateConversationEncryption`, avis système ; le bout en
///   bout ne se désactive pas (#12949) : un tête-à-tête renvoie à une
///   conversation non chiffrée avec le même contact (#12966), un groupe à une
///   nouvelle conversation. Le chiffrement au repos ne se désactive plus
///   `server` et `hybrid` changent de mode, rien d'autre.
struct ConversationEncryptionExplanation: Equatable {

    enum Topic: CaseIterable, Equatable {
        case whoReads, available, absent, notYet, devices, switching, permanence
    }

    enum Fact: CaseIterable, Equatable {
        case transitProtected, storedWithoutEncryption, encryptedOnServerServerReads, hybridIsServerToday
        case onlyParticipantsRead, everyServerFeature, translatedOnDevice, attachmentsEncryptedOnDevice
        case noServerTranscription, noNotificationPreview, noSearch, noEdit, noForward, noOfflineSending
        case notYetContactsAndStickers, notYetGroups, groupSendingUnavailable, notYetSafetyNumbers
        case oneKeyPerDevice, deviceLimit, restoredDeviceIsNew
        case whoMayToggle, switchKeepsHistory, switchIsShownInThread, endToEndIsFinal
        case endToEndNeverTurnedOff, endToEndNeverTurnedOffDirect, serverCannotTurnItOff
        case voiceTranslatedAsTextOnDevice, noLockScreenMediaPreview, noWebPlayback, noServerModeration
    }

    /// Les faits que le (i) d'un fait porte à sa place : le détail SECONDAIRE
    /// (épure #18078, règle 1), jamais l'unique explication d'une fonction.
    static func noteFacts(of fact: Fact) -> [Fact] {
        switch fact {
        case .oneKeyPerDevice: [.deviceLimit, .restoredDeviceIsNew]
        case .switchKeepsHistory: [.whoMayToggle, .switchIsShownInThread]
        default: []
        }
    }

    struct Section: Equatable {
        let topic: Topic
        let facts: [Fact]
    }

    let regime: ConversationEncryptionRegime
    let sections: [Section]

    /// `offersModeSwitch` : la fiche porte l'action de bascule, dont le pied dit déjà que le bout en bout ne se
    /// désactive plus (#12949) ; le fait « définitif » ne se redit pas sous le même titre (épure #18078).
    init(mode: String?, isDirect: Bool, offersModeSwitch: Bool = false) {
        let regime = ConversationEncryptionRegime(mode: mode)
        self.regime = regime
        sections = Self.sections(for: regime, isDirect: isDirect, offersModeSwitch: offersModeSwitch).filter { !$0.facts.isEmpty }
    }

    private static func sections(for regime: ConversationEncryptionRegime, isDirect: Bool, offersModeSwitch: Bool) -> [Section] {
        let switching = offersModeSwitch ? [Fact.switchKeepsHistory] : switchingFacts
        switch regime {
        case .none:
            return readable(whoReads: [.transitProtected, .storedWithoutEncryption], switching: switching)
        case .server:
            return readable(whoReads: [.transitProtected, .encryptedOnServerServerReads], switching: switching)
        case .hybrid:
            return readable(whoReads: [.transitProtected, .encryptedOnServerServerReads, .hybridIsServerToday], switching: switching)
        case .endToEnd:
            return endToEnd(isDirect: isDirect)
        }
    }

    /// Ce que le bout en bout retire aux pièces jointes (#10789) : le vocal
    /// se traduit en texte sur l'appareil sans voix clonée (aucun TTS serveur),
    /// le push n'attache aucun média (`maskedAttachment`), le web n'ouvre pas
    /// la pièce (#10788), et le serveur, aveugle, ne modère rien.
    static let attachmentTradeOffs: [Fact] = [.voiceTranslatedAsTextOnDevice, .noLockScreenMediaPreview, .noWebPlayback, .noServerModeration]

    /// Ce que le choix d'un mode annonce AVANT l'activation : seul le bout en
    /// bout retire quelque chose aux pièces jointes.
    static func activationTradeOffs(for mode: ConversationEncryptionModeChoice) -> [Fact] {
        mode == .e2ee ? attachmentTradeOffs : []
    }

    /// Ce que la bascule a d'irréversible reste VISIBLE là où l'on bascule (#12949) : l'épure range
    /// qui peut basculer et l'avis dans le fil derrière un (i), jamais « définitif » (revue #18078).
    private static let switchingFacts: [Fact] = [.switchKeepsHistory, .endToEndIsFinal]

    private static func readable(whoReads: [Fact], switching: [Fact]) -> [Section] {
        [
            Section(topic: .whoReads, facts: whoReads),
            Section(topic: .available, facts: [.everyServerFeature]),
            Section(topic: .switching, facts: switching),
        ]
    }

    private static func endToEnd(isDirect: Bool) -> [Section] {
        [
            Section(topic: .whoReads, facts: [.onlyParticipantsRead]),
            Section(topic: .available, facts: [.translatedOnDevice, .attachmentsEncryptedOnDevice]),
            Section(topic: .absent, facts: [.noServerTranscription, .noNotificationPreview, .noSearch, .noEdit, .noForward, .noOfflineSending]
                + attachmentTradeOffs),
            Section(topic: .notYet, facts: [.notYetContactsAndStickers, isDirect ? .notYetGroups : .groupSendingUnavailable, .notYetSafetyNumbers]),
            Section(topic: .devices, facts: [.oneKeyPerDevice]),
            Section(topic: .permanence, facts: [isDirect ? .endToEndNeverTurnedOffDirect : .endToEndNeverTurnedOff, .serverCannotTurnItOff]),
        ]
    }
}
