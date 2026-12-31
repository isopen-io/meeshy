import Foundation
import UserNotifications

/// **Ce que l'extension de notification a le DROIT d'attacher.**
///
/// ## Le défaut qui la fait naître (2026-09-18, #7003)
///
/// La NSE téléchargeait le média du message par `URLSession.dataTask` — tout le
/// corps en mémoire, sans plafond ni lecture de `Content-Length` — pendant que
/// le gateway posait `firstAttachmentUrl` pour **tout type** de pièce jointe,
/// `video/*` compris (`messageNotificationFanOut.ts`, `fileHints` acceptant
/// `video/mp4`). Une extension de notification dispose d'environ **24 Mo**
/// d'enveloppe mémoire : un message vidéo de 40 Mo la faisait dépasser, et iOS
/// la tuait par jetsam.
///
/// > **Ce défaut est INVISIBLE en production.** Un jetsam n'est pas un crash :
/// > il ne produit aucun rapport, aucune trace, aucune alerte. L'utilisateur
/// > voit seulement une bannière sans enrichissement — exactement ce qu'il
/// > verrait si le réseau avait été lent. Rien ne le distingue d'un
/// > fonctionnement normal, et c'est ce qui l'a laissé vivre.
///
/// Quatre à cinq téléchargements concurrents s'additionnent en plus dans la
/// même enveloppe (`NSEDataSync`), donc le plafond ne se raisonne pas par
/// fichier : il se raisonne par **ce qu'on accepte de faire entrer**.
///
/// ## Deux étages, et c'est voulu
///
/// | étage | ce qu'il regarde | ce qu'il évite |
/// |---|---|---|
/// | PRÉ-VOL | le mime et la taille DÉCLARÉS sur le fil | la requête réseau elle-même |
/// | APRÈS-VOL | la taille MESURÉE du fichier téléchargé | l'attachement d'un fichier plus gros qu'annoncé |
///
/// Le pré-vol seul ne suffirait pas : une taille peut manquer sur le fil (un
/// gateway plus ancien que l'app, un média servi par un chemin qui ne la
/// connaît pas), et un serveur n'est jamais tenu par ce qu'il annonce. Le
/// second étage est sûr parce que le téléchargement écrit **sur disque**
/// (`downloadTask`), jamais en mémoire : mesurer un fichier de 40 Mo ne coûte
/// rien, le refuser non plus.
///
/// ## Pourquoi images et audio SEULEMENT
///
/// Ce sont les deux familles dont iOS rend quelque chose d'utile sur l'écran
/// verrouillé — l'aperçu et la forme d'onde avec bouton de lecture. Une vidéo
/// n'y gagne qu'une vignette, pour laquelle il faudrait faire descendre le
/// fichier ENTIER ; un document n'y gagne rien du tout. Le message vidéo
/// arrive donc avec sa bannière texte, sans vignette et sans jetsam — c'est le
/// bon compromis, pas une dégradation subie.
///
/// ## Pourquoi une règle PURE
///
/// Une extension de notification ne se teste pas : elle n'a ni hôte de test, ni
/// moyen de recevoir un push en CI. Sortir la décision la rend éprouvable, et
/// le CÂBLAGE se garde à la source (`NSEAttachmentPolicyTests`) — même
/// doctrine que `CameraRecordingReadiness` (#6984) et
/// `AudioTapFormatReadiness` (#7002). Ce fichier n'importe QUE Foundation : il
/// est compilé dans l'extension ET dans l'app, c'est ce qui le met à portée de
/// `MeeshyTests` (cf. `project.yml`).
nonisolated enum NSEAttachmentPolicy {

    /// 8 Mio, soit le tiers de l'enveloppe de 24 Mo — de quoi laisser tenir
    /// côte à côte l'avatar, la pièce jointe et le travail de l'extension
    /// elle-même. Un plafond plus proche de l'enveloppe ne laisserait aucune
    /// marge aux téléchargements CONCURRENTS, qui s'y additionnent.
    static let maxAttachmentBytes = 8 * 1024 * 1024

    /// `fileSize == nil` : la taille n'est pas sur le fil (gateway plus ancien
    /// que l'app, média servi par un chemin qui ne la connaît pas). La famille
    /// suffit alors à décider du PRÉ-VOL — c'est l'étage d'APRÈS-VOL, sur la
    /// taille MESURÉE, qui tient le plafond. Refuser ici priverait de
    /// rich-push toute une flotte pour une information manquante.
    static func mayAttach(mimeType: String, fileSize: Int?) -> Bool {
        guard isRenderableFamily(mimeType) else { return false }
        guard let fileSize else { return true }
        return fileSize > 0 && fileSize <= maxAttachmentBytes
    }

    /// Les images que la NSE OUVRE (#11328). Une liste blanche, pas la famille
    /// `image/*` : le serveur fabrique des rendus AVIF (#11262), et un AVIF
    /// attaché sans être décodé ne produit aucune image sur l'écran verrouillé.
    /// `heic`/`heif` restent : c'est le format d'origine d'un iPhone, encore en
    /// base pour les pièces jointes antérieures à la conversion (#11263).
    /// `image/jpg` est l'alias que le serveur accepte et range tel quel.
    static let renderableImageTypes: Set<String> = [
        "image/jpeg", "image/jpg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif",
    ]

    /// Image décodable ou audio — les deux familles qu'iOS rend nativement sur
    /// l'écran verrouillé. Le paramètre peut porter ses paramètres de type
    /// (`audio/mp4; codecs=mp4a.40.2`) et une casse quelconque : ce qui arrive
    /// ici vient d'une charge réseau, pas d'une constante du dépôt.
    static func isRenderableFamily(_ mimeType: String) -> Bool {
        let base = baseType(mimeType)
        return renderableImageTypes.contains(base) || base.hasPrefix("audio/")
    }

    /// Un média AUDIO — ce que la notification déployée sait faire écouter
    /// (#8859). Même lecture tolérante du mime que `isRenderableFamily`.
    static func isAudioFamily(_ mimeType: String) -> Bool {
        baseType(mimeType).hasPrefix("audio/")
    }

    private static func baseType(_ mimeType: String) -> String {
        let tete = mimeType.split(separator: ";", maxSplits: 1,
                                  omittingEmptySubsequences: false).first ?? ""
        return String(tete).trimmingCharacters(in: .whitespaces).lowercased()
    }

    /// **Ce message DÉCLARE-T-IL une protection de contenu ?** (#7453)
    ///
    /// Le serveur ne pose déjà plus d'URL de média pour un message protégé
    /// (`mediaMayTravel`, cycle 125) : une photo à VUE UNIQUE s'affichait
    /// ENTIÈRE sur l'écran verrouillé sous une bannière qui disait « 👁️ 🖼️ ».
    /// Ce prédicat est le SECOND VERROU, côté client — la leçon 275 du dépôt :
    /// « une protection de contenu se mesure sur tout ce que la charge
    /// TRANSPORTE, jamais sur sa seule chaîne », et un champ de service qui
    /// DÉCLARE une restriction ne la fait pas respecter.
    ///
    /// Deux déclarations, lues ensemble parce qu'aucune n'est garantie :
    /// `effectFlags` porte les bits de cycle de vie (éphémère, flouté, vue
    /// unique) ; `notificationLocKey` est posé par `protectedPreview`, son
    /// unique producteur côté passerelle — sa PRÉSENCE est une déclaration de
    /// protection, jamais un indice.
    static func declaresProtection(userInfo: [AnyHashable: Any]) -> Bool {
        if let key = userInfo["notificationLocKey"] as? String,
           !key.trimmingCharacters(in: .whitespaces).isEmpty {
            return true
        }
        guard let flags = declaredInt(userInfo["effectFlags"]) else { return false }
        return flags & lifecycleFlagsMask != 0
    }

    /// La clé du corps d'une notification de conversation VERROUILLÉE PAR PIN
    /// (#11387) : un libellé du catalogue de l'extension, jamais du contenu.
    static let lockedConversationLocKey = "notification.locked_conversation"

    /// **Le verrou PIN protège le CONTENU** (#11387). La charge d'une
    /// conversation verrouillée DÉCLARE une protection (`notificationLocKey`, que `declaresProtection` lit) : le
    /// média, le détail, la vignette et le lecteur audio la respectent sans
    /// qu'aucun n'ait à connaître le verrou, et le corps se lit au catalogue.
    /// Les clés de routage restent : toucher la bannière ouvre la
    /// conversation, que la porte du routeur garde par le PIN (#11386).
    ///
    /// La charge scellée ne garde QUE ce qui route (#12655) : le `userInfo`
    /// livré reste dans le Centre de notifications et se relit par quiconque
    /// l'énumère. Une liste d'EXCLUSION ratait toute clé de contenu qu'elle ne
    /// nommait pas (média, position, contact, invitation, lien, réaction,
    /// langues, et l'alerte APNs, dont le corps est l'aperçu) ; une liste
    /// d'ADMISSION refuse par défaut ce qu'une passerelle future ajoutera.
    static func sealingLockedConversation(_ userInfo: [AnyHashable: Any], isLocked: Bool) -> [AnyHashable: Any] {
        guard isLocked else { return userInfo }
        return userInfo
            .filter { key, _ in (key as? String).map(sealedConversationKeys.contains) ?? false }
            .merging([AnyHashable("notificationLocKey"): lockedConversationLocKey]) { _, sealed in sealed }
    }

    /// Le titre d'une bannière scellée (#26800), un libellé du catalogue de l'extension.
    static let protectedConversationTitleLocKey = "notification.protected_conversation"

    /// Un appel qui SONNE garde son titre, qui nomme l'appelant : c'est une sonnerie, pas une annonce (#26802).
    private static let ringingCallTypes: Set<String> = ["call", "incoming_call", "incoming_call_alert"]

    /// **Une bannière scellée ne dit ni qui écrit, ni dans quel groupe** (#26800). Le titre est neutre et le sous-titre,
    /// où la passerelle écrit le nom du groupe, part. Un appel qui sonne garde son titre, jamais son sous-titre.
    static func leaveUnnamed(_ content: UNMutableNotificationContent, neutralTitle: String) {
        content.subtitle = ""
        guard !ringingCallTypes.contains(content.userInfo["type"] as? String ?? "") else { return }
        content.title = neutralTitle
    }

    /// Ce qui survit au scellé : router le toucher (conversation, message,
    /// post, commentaire, communauté, appel), dater, compter, reconnaître l'expéditeur, et
    /// déclarer la protection. Rien qui décrive le contenu, ni le titre du groupe, ni son image (#26800).
    ///
    /// Un appel entrant se scelle comme le reste : ses clés sont ADMISES une
    /// à une plutôt que son type exempté, pour qu'une clé de contenu ajoutée
    /// demain à sa charge reste refusée. Décrocher depuis la bannière exige
    /// les serveurs ICE (`iceServers`, le relais TURN) et l'avatar de
    /// l'appelant : ni l'un ni l'autre ne décrit le contenu de la conversation.
    /// `isGroup` dit l'appel de groupe, comme `isVideo` dit la vidéo (#19262).
    static let sealedConversationKeys: Set<String> = [
        "type", "notificationId", "conversationId", "conversationType", "messageId",
        "postId", "postType", "commentId", "parentCommentId", "friendRequestId", "route",
        "communityId",
        "contentId", "contentType",
        "senderId", "senderUsername", "senderDisplayName", "senderAvatar",
        "unreadCount", "badge", "createdAt", "ephemeralDuration", "effectFlags", "replacesActorSubject",
        "callType", "isVideo", "isGroup", "callBackLabel", "callId", "callerUserId", "callerName", "callerAvatar",
        "iceServers",
        "isEncrypted", "apiBaseURL",
    ]

    /// Le libellé neutre d'une bannière dont la notification a été RÉVOQUÉE pendant que l'extension
    /// la préparait (ios-systeme-7, #19104) : le même que la passerelle pose sur un message masqué,
    /// déjà traduit au catalogue de l'extension — jamais un texte écrit ici.
    static let withdrawnBannerLocKey = "notification.hidden_message"

    /// **Ce que livre l'extension quand la notification a été révoquée en cours de préparation.**
    ///
    /// La bannière du message supprimé ne peut pas être supprimée par l'extension (pas de
    /// filtrage) : on livre le contenu de BASE — sans pièce jointe, sans le texte, sans les clés de
    /// contenu, sans action rapide, sans son ni réveil de l'écran — et les balayages la retirent
    /// ensuite. Ne restent que ce qui route, nomme l'expéditeur et déclare la protection
    /// (`notificationLocKey`), dont `notificationId`, par lequel les balayages retrouvent la bannière.
    static func withdrawing(
        _ content: UNMutableNotificationContent,
        neutralBody: String
    ) -> UNMutableNotificationContent {
        content.body = neutralBody
        content.attachments = []
        content.categoryIdentifier = lockedConversationCategory
        content.sound = nil
        content.interruptionLevel = .passive
        content.userInfo = content.userInfo
            .filter { key, _ in (key as? String).map(sealedConversationKeys.contains) ?? false }
            .merging([AnyHashable("notificationLocKey"): withdrawnBannerLocKey]) { _, sealed in sealed }
        return content
    }

    /// Le libellé d'une bannière reçue SANS compte actif (#18942), traduit au catalogue de l'extension.
    static let signedOutBannerLocKey = "notification.new_notification"

    /// Un compte est-il actif dans le groupe d'apps ? L'app y publie `meeshy_active_user_id` à chaque
    /// connexion et l'efface à la déconnexion : son absence dit l'écran de connexion.
    static func hasActiveAccount(_ activeUserId: String?) -> Bool {
        guard let activeUserId else { return false }
        return !activeUserId.trimmingCharacters(in: .whitespaces).isEmpty
    }

    /// **Ce que livre l'extension quand aucun compte n'est actif** (#18942, fail-closed).
    ///
    /// Une déconnexion hors ligne laisse les jetons push de l'appareil à la passerelle jusqu'au
    /// rejeu de sa fermeture : la bannière ne dit alors que « Nouvelle notification ». Ni expéditeur,
    /// ni conversation, ni texte, ni pièce jointe, ni action rapide, ni son ; et la charge ne garde
    /// que l'id de la notification, pour que le compte qui se connectera ensuite n'hérite de rien.
    static func signedOut(
        _ content: UNMutableNotificationContent,
        neutralBody: String
    ) -> UNMutableNotificationContent {
        content.title = ""
        content.subtitle = ""
        content.body = neutralBody
        content.attachments = []
        content.threadIdentifier = ""
        content.categoryIdentifier = ""
        content.targetContentIdentifier = nil
        content.sound = nil
        content.interruptionLevel = .passive
        var sealed: [AnyHashable: Any] = ["notificationLocKey": signedOutBannerLocKey]
        if let notificationId = content.userInfo["notificationId"] { sealed["notificationId"] = notificationId }
        content.userInfo = sealed
        return content
    }

    /// La charge a-t-elle été scellée pour une conversation verrouillée ?
    static func isSealedForLockedConversation(_ userInfo: [AnyHashable: Any]) -> Bool {
        (userInfo["notificationLocKey"] as? String) == lockedConversationLocKey
    }

    /// La catégorie, SANS aucune action, d'une bannière de conversation
    /// verrouillée (#12655, décision porteur : le PIN est exigé). Ni
    /// « Répondre » ni « Marquer comme lu » : toucher la bannière ouvre la
    /// conversation, que la porte du routeur garde par le PIN (#11386).
    static let lockedConversationCategory = "MEESHY_LOCKED_CONVERSATION"

    /// Un appel qui sonne garde ses gestes : décrocher n'écrit rien dans le fil. Un appel MANQUÉ les perd (#26800) :
    /// sa bannière tait le nom, et « Rappeler » le dirait en faisant sonner la personne.
    private static let ringingCategories: Set<String> = ["MEESHY_CALL_INCOMING", "MEESHY_CALL"]

    /// **La catégorie que garde une bannière, verrou compris.** Une charge
    /// scellée, d'une conversation verrouillée, ou dont l'extension ne peut pas
    /// savoir si elle l'est (fail-closed), perd toute action rapide : elle prend
    /// `lockedConversationCategory`, quelle que soit la catégorie choisie avant
    /// (message, mention, vocal, éphémère, détail, ou celle posée par la
    /// passerelle).
    static func category(
        _ chosen: String,
        under lock: NSEConversationLock,
        userInfo: [AnyHashable: Any]
    ) -> String {
        guard !chosen.isEmpty, !ringingCategories.contains(chosen) else { return chosen }
        guard lock.offersQuickActions, !isSealedForLockedConversation(userInfo) else {
            return lockedConversationCategory
        }
        return chosen
    }

    /// Masque des bits de cycle de vie de `MessageEffectFlags` — éphémère (0),
    /// flouté (1), vue unique (2). Écrit ici plutôt qu'importé : ce fichier ne
    /// dépend que de Foundation, et c'est cette absence de dépendance qui le
    /// met à portée de `MeeshyTests`.
    private static let lifecycleFlagsMask = 0b111

    /// La taille telle qu'elle voyage sur le fil APNs. Le gateway sérialise les
    /// nombres de sa charge `data` en CHAÎNES (cf. `attachmentDurationMs`) ;
    /// une charge de test ou une version future peut porter un nombre. Les deux
    /// formes se lisent ici, à un seul endroit, plutôt que d'être devinées au
    /// site d'appel — une taille mal lue vaut une taille absente, et une taille
    /// absente ouvre le pré-vol.
    static func declaredFileSize(_ raw: Any?) -> Int? { declaredInt(raw) }

    /// La durée d'un média en millisecondes (`attachmentDurationMs`), sous la
    /// même double forme chaîne / nombre que la taille.
    static func declaredDurationMs(_ raw: Any?) -> Int? { declaredInt(raw) }

    /// La passerelle DÉCLARE-t-elle une durée de vie (`ephemeralDuration`, en
    /// secondes, #7451) ? Une durée nulle, négative ou illisible n'en est pas
    /// une — même lecture que `NotificationPayloadHelpers.ephemeralDeadline`.
    static func declaresEphemeralDuration(userInfo: [AnyHashable: Any]) -> Bool {
        (declaredInt(userInfo["ephemeralDuration"]) ?? 0) > 0
    }

    /// Un entier de la charge `data`, qu'il voyage en nombre ou en chaîne.
    /// `declaredFileSize` en est le nom MÉTIER ; `declaresProtection` lit des
    /// drapeaux, pas une taille, et appelle donc celui-ci.
    private static func declaredInt(_ raw: Any?) -> Int? {
        if let number = raw as? NSNumber { return number.intValue }
        guard let text = raw as? String else { return nil }
        let trimmed = text.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return nil }
        return Int(trimmed)
    }
}

/// **Ce que l'extension sait du verrou PIN de la conversation d'une charge**
/// (#12655). `unknown` n'est pas `open` : avant le premier déverrouillage,
/// l'extension ne peut pas savoir si la conversation est sous PIN, et la traite
/// comme si elle l'était — contenu scellé, rien du message déposé dans le
/// groupe d'apps, aucune action rapide (fail-closed).
nonisolated enum NSEConversationLock: Equatable, Sendable {
    case noConversation
    case open
    case locked
    case unknown

    var sealsContent: Bool { self == .locked || self == .unknown }

    var offersQuickActions: Bool { self == .open || self == .noConversation }
}

/// **L'ordre dans lequel l'extension prépare une bannière** (#11387), extrait de
/// `NotificationService.prepareBestAttempt` pour être ÉPROUVABLE : un verrou PIN
/// ne se garde que si la charge est scellée AVANT toute décision (catégorie,
/// média, détail) et si le corps est remplacé APRÈS toute réécriture — et une
/// conversation verrouillée ne dépose rien de son message dans le groupe d'app
/// (« aucun préchargement ne met en cache les messages d'une conversation
/// verrouillée », décision porteur du 2026-10-24).
nonisolated enum NSEPreparationStep: Equatable, Sendable {
    case sealLockedConversation
    case applyCategory
    case applyBadge
    case applyThreading
    case applyPreferences
    case updateUnreadCount
    case syncMessage
    case prefetchSocial
    case prePersistMessage
    case postDeliveryReceipt
    case rewriteBody
    case applyEphemeralDeadline
    case sweepExpiredBanners
    case replaceBodyWithLockLabel

    /// Le plan de la bannière d'une conversation dont l'extension sait CE
    /// verrou : un verrou connu ou inconnu scelle (#12655).
    static func plan(for lock: NSEConversationLock) -> [NSEPreparationStep] {
        plan(isLockedConversation: lock.sealsContent)
    }

    static func plan(isLockedConversation: Bool) -> [NSEPreparationStep] {
        let decisions: [NSEPreparationStep] = [
            .applyCategory, .applyBadge, .applyThreading, .applyPreferences, .updateUnreadCount,
        ]
        let staging: [NSEPreparationStep] = isLockedConversation
            ? [.prefetchSocial]
            : [.syncMessage, .prefetchSocial, .prePersistMessage]
        let rewrites: [NSEPreparationStep] = [
            .postDeliveryReceipt, .rewriteBody, .applyEphemeralDeadline, .sweepExpiredBanners,
        ]
        guard isLockedConversation else { return decisions + staging + rewrites }
        return [.sealLockedConversation] + decisions + staging + rewrites + [.replaceBodyWithLockLabel]
    }
}
