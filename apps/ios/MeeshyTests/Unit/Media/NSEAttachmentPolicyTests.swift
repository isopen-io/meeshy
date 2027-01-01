import XCTest
import UserNotifications
@testable import Meeshy

/// **Un message vidéo lourd TUAIT l'extension de notification, en silence**
/// (audit iOS du 2026-09-18, issue #7003).
///
/// `NotificationService.downloadData` téléchargeait le média par
/// `URLSession.dataTask` — tout le corps en mémoire, sans plafond — pendant que
/// le gateway posait `firstAttachmentUrl` pour TOUT type de pièce jointe,
/// `video/*` compris. Une NSE dispose d'environ 24 Mo : un message vidéo de
/// 40 Mo la faisait dépasser, iOS la tuait par jetsam.
///
/// > **Un jetsam n'est pas un crash.** Aucun rapport, aucune trace, aucune
/// > alerte : l'utilisateur voit une bannière sans enrichissement, exactement
/// > ce qu'il verrait sur un réseau lent. C'est ce qui a laissé ce défaut vivre
/// > en production sans que rien ne le signale.
final class NSEAttachmentPolicyTests: XCTestCase {

    // MARK: - La règle

    func test_uneImageLegere_estAttachable() {
        XCTAssertTrue(NSEAttachmentPolicy.mayAttach(mimeType: "image/jpeg", fileSize: 240_000))
    }

    func test_unVocal_estAttachable() {
        XCTAssertTrue(NSEAttachmentPolicy.mayAttach(mimeType: "audio/mp4", fileSize: 120_000))
    }

    /// Le cas MESURÉ : le gateway sert `video/mp4` dès qu'un média peut voyager,
    /// et `fileHints` l'accepte. C'est celui qui tuait l'extension.
    func test_uneVideo_estRefusee_quelleQueSoitSaTaille() {
        XCTAssertFalse(NSEAttachmentPolicy.mayAttach(mimeType: "video/mp4", fileSize: 40_000_000))
        XCTAssertFalse(NSEAttachmentPolicy.mayAttach(mimeType: "video/mp4", fileSize: 300_000))
        XCTAssertFalse(NSEAttachmentPolicy.mayAttach(mimeType: "video/quicktime", fileSize: nil))
    }

    func test_unDocument_estRefuse() {
        XCTAssertFalse(NSEAttachmentPolicy.mayAttach(mimeType: "application/pdf", fileSize: 10_000))
        XCTAssertFalse(NSEAttachmentPolicy.mayAttach(mimeType: "text/csv", fileSize: 200))
        XCTAssertFalse(NSEAttachmentPolicy.mayAttach(mimeType: "", fileSize: 200))
    }

    /// Une image de 12 Mo est parfaitement ordinaire depuis un appareil photo
    /// moderne, et elle n'a rien à faire dans l'enveloppe de la NSE.
    func test_uneImageAuDelaDuPlafond_estRefusee() {
        XCTAssertFalse(NSEAttachmentPolicy.mayAttach(
            mimeType: "image/heic", fileSize: NSEAttachmentPolicy.maxAttachmentBytes + 1))
        XCTAssertTrue(NSEAttachmentPolicy.mayAttach(
            mimeType: "image/heic", fileSize: NSEAttachmentPolicy.maxAttachmentBytes))
    }

    func test_unePlafondALaHauteurDeLEnveloppe() {
        XCTAssertEqual(NSEAttachmentPolicy.maxAttachmentBytes, 8 * 1024 * 1024)
        XCTAssertLessThan(NSEAttachmentPolicy.maxAttachmentBytes, 24 * 1024 * 1024 / 2,
                          "Le plafond doit laisser de la place aux téléchargements CONCURRENTS.")
    }

    /// **Une taille ABSENTE ouvre le pré-vol, elle ne le ferme pas.** Un
    /// gateway plus ancien que l'app ne pose pas encore le champ ; refuser ici
    /// priverait toute une flotte de rich-push pour une information manquante.
    /// C'est l'étage d'APRÈS-VOL, sur la taille MESURÉE du fichier descendu sur
    /// DISQUE, qui tient le plafond dans ce cas.
    func test_uneTailleAbsente_laisseLaFamilleDecider() {
        XCTAssertTrue(NSEAttachmentPolicy.mayAttach(mimeType: "image/png", fileSize: nil))
        XCTAssertTrue(NSEAttachmentPolicy.mayAttach(mimeType: "audio/mpeg", fileSize: nil))
        XCTAssertFalse(NSEAttachmentPolicy.mayAttach(mimeType: "application/zip", fileSize: nil))
    }

    /// Une taille NULLE ou négative n'est pas une taille : c'est un champ mal
    /// rempli, et il ne doit pas valoir « attachement autorisé » par défaut.
    func test_uneTailleNulleOuNegative_estRefusee() {
        XCTAssertFalse(NSEAttachmentPolicy.mayAttach(mimeType: "image/jpeg", fileSize: 0))
        XCTAssertFalse(NSEAttachmentPolicy.mayAttach(mimeType: "image/jpeg", fileSize: -1))
    }

    /// Ce qui arrive ici vient d'une charge RÉSEAU, pas d'une constante du
    /// dépôt : casse quelconque et paramètres de type doivent passer.
    func test_leMimeEstLuTelQuIlArriveDuReseau() {
        XCTAssertTrue(NSEAttachmentPolicy.isRenderableFamily("Audio/MP4; codecs=mp4a.40.2"))
        XCTAssertTrue(NSEAttachmentPolicy.isRenderableFamily("  IMAGE/JPEG  "))
        XCTAssertFalse(NSEAttachmentPolicy.isRenderableFamily("videoimage/mp4"))
    }

    // MARK: - #11328 — la NSE n'attache que ce qu'elle sait décoder

    /// **Le serveur fabrique des rendus AVIF** (#11262). Un AVIF qu'on
    /// attacherait sans le décoder ne produit aucune image sur l'écran
    /// verrouillé : la notification part sans enrichissement, sans rien dire.
    func test_unAvif_estRefuse_quelleQueSoitSaTailleOuSaFacon() {
        XCTAssertFalse(NSEAttachmentPolicy.mayAttach(mimeType: "image/avif", fileSize: 240_000))
        XCTAssertFalse(NSEAttachmentPolicy.mayAttach(mimeType: "image/avif", fileSize: nil))
        XCTAssertFalse(NSEAttachmentPolicy.mayAttach(mimeType: "IMAGE/AVIF; charset=binary", fileSize: 240_000))
    }

    /// Une image que la NSE ne sait pas ouvrir n'a rien à faire dans
    /// l'enveloppe : la liste blanche refuse ce qu'elle ne nomme pas.
    func test_unFormatImageQueLaNSENeSaitPasDecoder_estRefuse() {
        XCTAssertFalse(NSEAttachmentPolicy.mayAttach(mimeType: "image/svg+xml", fileSize: 4_000))
        XCTAssertFalse(NSEAttachmentPolicy.mayAttach(mimeType: "image/bmp", fileSize: 240_000))
        XCTAssertFalse(NSEAttachmentPolicy.mayAttach(mimeType: "image/tiff", fileSize: nil))
    }

    /// Les formats que la NSE décode restent attachables, casse et paramètres
    /// de type compris : la liste blanche ne doit pas casser ce qui marche.
    func test_lesFormatsImageQueLaNSEDecode_sontAcceptes() {
        for mimeType in ["image/jpeg", "image/png", "image/gif", "image/webp", "image/heic"] {
            XCTAssertTrue(NSEAttachmentPolicy.mayAttach(mimeType: mimeType, fileSize: 240_000), mimeType)
        }
        XCTAssertTrue(NSEAttachmentPolicy.mayAttach(mimeType: "Image/WebP; codecs=vp8", fileSize: nil))
    }

    /// Le serveur ACCEPTE `image/jpg` et le range tel quel (il n'est pas dans
    /// les formats qu'il convertit), et les pièces jointes `image/heif`
    /// antérieures à la conversion (#11263) sont toujours en base : la liste
    /// blanche ne doit pas retirer l'aperçu d'une photo que la NSE décode.
    func test_lesAliasDeFormatsDecodes_restentAttachables() {
        XCTAssertTrue(NSEAttachmentPolicy.mayAttach(mimeType: "image/jpg", fileSize: 240_000))
        XCTAssertTrue(NSEAttachmentPolicy.mayAttach(mimeType: "IMAGE/HEIF", fileSize: nil))
    }

    // MARK: - La taille telle qu'elle voyage

    /// Le gateway sérialise les nombres de sa charge `data` en CHAÎNES (cf.
    /// `attachmentDurationMs`). Les deux formes se lisent, à un seul endroit.
    func test_laTailleSeLitEnChaineCommeEnNombre() {
        XCTAssertEqual(NSEAttachmentPolicy.declaredFileSize("240000"), 240_000)
        XCTAssertEqual(NSEAttachmentPolicy.declaredFileSize(240_000), 240_000)
        XCTAssertEqual(NSEAttachmentPolicy.declaredFileSize(" 240000 "), 240_000)
    }

    /// Le gateway pose `''` quand le média est protégé ou la taille inconnue —
    /// et une chaîne vide n'est pas un zéro.
    func test_uneTailleAbsenteOuIllisible_rendNil() {
        XCTAssertNil(NSEAttachmentPolicy.declaredFileSize(nil))
        XCTAssertNil(NSEAttachmentPolicy.declaredFileSize(""))
        XCTAssertNil(NSEAttachmentPolicy.declaredFileSize("   "))
        XCTAssertNil(NSEAttachmentPolicy.declaredFileSize("gros"))
    }

    // MARK: - Le CÂBLAGE, faute de pouvoir recevoir un push en test

    /// `NotificationService.swift` ET ce qui en est sorti (`NSEEnrichmentPlan.swift` et
    /// `NotificationService+Enrichment.swift`, LOT-03 ; `NSEMessagePrePersister.swift`,
    /// #10988 ; `NotificationService+Attachments.swift` et `NotificationService+Communication.swift`),
    /// dans cet ordre : un interdit lu sur le seul fichier principal ne verrait
    /// pas le code déplacé. `NSEDataSync.swift` reste hors de la lecture — ses `dataTask`
    /// sont des lectures JSON, pas des corps de pièce jointe.
    private func nseSource() throws -> String {
        let folder = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // Media/
            .deletingLastPathComponent()   // Unit/
            .deletingLastPathComponent()   // MeeshyTests/
            .deletingLastPathComponent()   // ios/
            .appendingPathComponent("MeeshyNotificationExtension")
        return try [
            "NotificationService.swift",
            "NSEEnrichmentPlan.swift",
            "NotificationService+Enrichment.swift",
            "NSEMessagePrePersister.swift",
            "NotificationService+Attachments.swift",
            "NotificationService+Communication.swift",
        ]
            .map { try String(contentsOf: folder.appendingPathComponent($0), encoding: .utf8) }
            .joined(separator: "\n")
    }

    /// **Plus aucun corps de réponse ne transite par la mémoire.** C'est le
    /// correctif de FOND : `downloadTask` écrit sur disque, et un fichier de
    /// 40 Mo posé sur disque ne fait pas dépasser une enveloppe de 24 Mo.
    func test_aucunTelechargementNeGardeLeCorpsEnMemoire() throws {
        let source = try nseSource()
        XCTAssertFalse(source.contains("dataTask(with:"),
                       "Un `dataTask` ramène tout le corps en mémoire — l'enveloppe de la NSE "
                       + "est d'environ 24 Mo, et les téléchargements y sont CONCURRENTS.")
        XCTAssertTrue(source.contains("download(for:"),
                      "Le téléchargement doit écrire sur DISQUE (`URLSession.download(for:)`).")
    }

    /// **La loi précède la requête, et elle la précède DANS la branche du
    /// média.** Une garde posée ailleurs laisserait exactement le chemin qui
    /// tuait l'extension.
    func test_leTelechargementDuMedia_estPrecedeDeLaLoi() throws {
        let source = try nseSource()
        XCTAssertTrue(source.contains("NSEAttachmentPolicy.mayAttach"),
                      "La NSE doit demander à la loi avant de descendre un média.")
        guard let debut = source.range(of: "userInfo[\"attachmentUrl\"]"),
              let fin = source.range(of: "downloadFile(from: source.url",
                                     range: debut.upperBound..<source.endIndex) else {
            return XCTFail("La branche du média du message a changé de forme.")
        }
        let corps = String(source[debut.upperBound..<fin.lowerBound])
        XCTAssertTrue(corps.contains("NSEAttachmentPolicy.mayAttach"),
                      "La loi doit être consultée AVANT la requête, dans cette branche même.")
        XCTAssertTrue(corps.contains("attachmentFileSize"),
                      "La taille posée sur le fil doit être LUE — elle y était déjà ignorée.")
    }

    /// **Le second étage existe.** Un serveur n'est pas tenu par ce qu'il
    /// annonce : la taille MESURÉE du fichier descendu est repassée à la même
    /// loi avant tout attachement.
    func test_laTailleMesuree_estRepasseeALaLoi() throws {
        let source = try nseSource()
        let consultations = source.components(separatedBy: "NSEAttachmentPolicy.mayAttach").count - 1
        XCTAssertGreaterThanOrEqual(consultations, 2,
            "Deux étages attendus : pré-vol sur la taille DÉCLARÉE, après-vol sur la taille MESURÉE.")
    }

    // MARK: - Aucun média sous une protection

    /// **Le second verrou.** Le serveur ne pose déjà plus d'URL de média pour
    /// un message protégé (`mediaMayTravel`, cycle 125) — mais un champ de
    /// service qui DÉCLARE une restriction ne la fait pas respecter, et c'est
    /// l'hôte qui rend. Une photo à vue unique s'est affichée ENTIÈRE sur un
    /// écran verrouillé sous une bannière qui disait « 👁️ 🖼️ ».
    func test_declaresProtection_reconnaîtLesDeuxDéclarations() {
        XCTAssertTrue(NSEAttachmentPolicy.declaresProtection(userInfo: ["effectFlags": "4"]))   // viewOnce
        XCTAssertTrue(NSEAttachmentPolicy.declaresProtection(userInfo: ["effectFlags": "2"]))   // blurred
        XCTAssertTrue(NSEAttachmentPolicy.declaresProtection(userInfo: ["effectFlags": "1"]))   // ephemeral
        XCTAssertTrue(NSEAttachmentPolicy.declaresProtection(
            userInfo: ["notificationLocKey": "notification.view_once_message"]
        ))
    }

    /// Un effet purement VISUEL (arc-en-ciel, bit 18) n'est pas une
    /// protection : le confondre priverait de vignette un message ordinaire.
    func test_declaresProtection_ignoreLesEffetsQuiNeProtègentRien() {
        XCTAssertFalse(NSEAttachmentPolicy.declaresProtection(userInfo: [:]))
        XCTAssertFalse(NSEAttachmentPolicy.declaresProtection(userInfo: ["effectFlags": "0"]))
        XCTAssertFalse(NSEAttachmentPolicy.declaresProtection(userInfo: ["effectFlags": "\(1 << 18)"]))
        XCTAssertFalse(NSEAttachmentPolicy.declaresProtection(userInfo: ["notificationLocKey": "  "]))
    }

    /// **Le verrou est CONSULTÉ, pas seulement écrit.** Une loi pure que le
    /// site d'appel n'interroge pas est une loi qui ne protège rien — c'est la
    /// même raison qui a fait naître les deux gardes de câblage ci-dessus.
    func test_leVerrouDeProtection_estConsulteAvantLaRequete() throws {
        let source = try nseSource()
        XCTAssertTrue(source.contains("NSEAttachmentPolicy.declaresProtection"),
                      "La branche du média du message doit refuser un message protégé.")
    }

    // MARK: - #11387 — une conversation verrouillée par PIN ne livre rien

    /// Le verrou PIN protège le CONTENU (décision porteur 2026-10-24) : la
    /// notification d'une conversation verrouillée DÉCLARE une protection, et
    /// tous les seconds verrous (média, détail, vignette, lecteur audio) la
    /// lisent sans qu'aucun n'ait à connaître le PIN.
    func test_lockedConversation_declaresProtection_andKeepsTheRoutingKeys() {
        let payload: [AnyHashable: Any] = [
            "conversationId": "c1", "messageId": "m1",
            "attachmentUrl": "https://cdn/x.jpg", "attachmentMimeType": "image/jpeg",
        ]
        let sealed = NSEAttachmentPolicy.sealingLockedConversation(payload, isLocked: true)

        XCTAssertTrue(NSEAttachmentPolicy.declaresProtection(userInfo: sealed))
        XCTAssertEqual(sealed["notificationLocKey"] as? String, NSEAttachmentPolicy.lockedConversationLocKey)
        XCTAssertEqual(sealed["conversationId"] as? String, "c1", "le toucher route toujours vers la conversation (et son PIN)")
        XCTAssertEqual(sealed["messageId"] as? String, "m1")
    }

    // MARK: - Le scellé ne garde que ce qui ROUTE (#12655)

    /// Ce qui ROUTE : le toucher de la bannière, l'appel à décrocher, et la
    /// déclaration de protection que le scellé pose. Écrit ICI, sans lire la
    /// constante de production : un oracle qui la lirait se validerait
    /// lui-même. `test_theSealedKeys_areExactlyTheRoutingOracle` tient les deux
    /// listes égales, et rougit d'un écart dans un sens comme dans l'autre.
    private static let routingKeys: Set<String> = [
        "type", "notificationId", "conversationId", "conversationType", "messageId",
        "postId", "postType", "commentId", "parentCommentId", "friendRequestId", "route",
        "communityId",
        "contentId", "contentType",
        "senderId", "senderUsername", "senderDisplayName", "senderAvatar",
        "unreadCount", "badge", "createdAt", "ephemeralDuration", "effectFlags", "replacesActorSubject",
        "callType", "isVideo", "isGroup", "callBackLabel", "callId", "callerUserId", "callerName", "callerAvatar",
        "iceServers",
        "isEncrypted", "apiBaseURL",
        "notificationLocKey",
    ]

    /// Une clé admise par la production sans figurer à l'oracle laisse partir
    /// ce que personne n'a classé ; une clé de l'oracle absente de la
    /// production casse le toucher ou l'appel.
    func test_theSealedKeys_areExactlyTheRoutingOracle() {
        XCTAssertEqual(
            NSEAttachmentPolicy.sealedConversationKeys.subtracting(Self.routingKeys), [],
            "admises par le scellé sans être classées de routage"
        )
        XCTAssertEqual(
            Self.routingKeys.subtracting(NSEAttachmentPolicy.sealedConversationKeys), ["notificationLocKey"],
            "attendues par l'oracle et retirées par le scellé"
        )
    }

    /// Ce qui DÉCRIT le contenu : le texte et ses traductions, le chiffré, la
    /// pièce jointe, le détail (position, contact, invitation, lien, vignette),
    /// la réaction, le type de message, le motif d'un retrait, les libellés
    /// d'action qui nomment le contenu. Et le non-lu PAR conversation (#18910),
    /// dont la bannière n'a pas besoin : l'app le lit au réveil silencieux, sur
    /// la charge brute que le scellé ne touche pas — sous PIN, la bannière ne le
    /// garde pas. Et « Tu as la charge ? » (#19566) : le niveau et la charge
    /// du DEMANDEUR décrivent une personne, `askId` et `userId` ne servent
    /// qu'aux actions Oui / Non de cette notification, qui ne vise aucune
    /// conversation — le scellé, qui ne touche qu'une conversation sous PIN,
    /// ne la rencontre jamais, et rien de ce qui route une conversation n'en
    /// dépend. Et le titre du groupe et l'image de la bannière (#26800) : ils
    /// disent de quelle conversation protégée il s'agit, et ne routent rien.
    private static let contentKeys: Set<String> = [
        "conversationTitle", "imageURL",
        "content", "originalLanguage", "translatedContent", "translatedLanguage", "encryptedContent",
        "conversationUnread",
        "reactionEmoji", "messageType", "reason", "contentActionLabel", "replyActionLabel",
        "attachmentUrl", "attachmentMimeType", "attachmentDurationMs", "attachmentFileSize",
        "attachmentId", "attachmentLanguage",
        "locationLat", "locationLon", "locationName", "locationAddress", "contactName",
        "inviteUrl", "inviteConversationTitle", "inviteMemberCount", "linkUrl", "linkDomain",
        "thumbnailUrl", "storyReply",
        "askId", "userId", "askerLevel", "askerCharging", "checkKind",
    ]

    /// Les clés que la passerelle pose dans `data` (`createNotification`) et
    /// dans ses champs composés, LUES dans ses sources : une clé ajoutée là
    /// sans être classée ici fait rougir le témoin.
    private func gatewayServiceSource(_ relative: String) throws -> String {
        let services = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("services/gateway/src/services")
        return try String(contentsOf: services.appendingPathComponent(relative), encoding: .utf8)
    }

    private func matches(_ pattern: String, in text: Substring) throws -> Set<String> {
        let regex = try NSRegularExpression(pattern: pattern, options: [.anchorsMatchLines])
        let string = String(text)
        return Set(regex.matches(in: string, range: NSRange(string.startIndex..., in: string)).compactMap {
            Range($0.range(at: 1), in: string).map { String(string[$0]) }
        })
    }

    private func between(_ text: String, _ from: String, _ to: String) throws -> Substring {
        let start = try XCTUnwrap(text.range(of: from), from)
        let end = try XCTUnwrap(text.range(of: to, range: start.upperBound..<text.endIndex), to)
        return text[start.upperBound..<end.lowerBound]
    }

    /// Les clés de la charge `data` d'un APPEL ENTRANT
    /// (`buildIncomingCallPushes`), que l'alerte APNs porte telle quelle à un
    /// appareil sans jeton VoIP (Chine, ou VoIP inactif) — LUES dans la source.
    private func incomingCallPushDataKeys() throws -> Set<String> {
        let producer = try gatewayServiceSource("call-incoming-push.ts")
        return try matches(#"^\s+(\w+):"#, in: try between(producer, "const data = {", "};"))
    }

    private func gatewayPushDataKeys() throws -> Set<String> {
        func source(_ name: String) throws -> String {
            try gatewayServiceSource("notifications/" + name)
        }
        let service = try source("NotificationService.ts")
        let payload = try between(service, "const pushPayload = {", "const boundedPayload")
        let dataStart = try XCTUnwrap(payload.range(of: "data: {"))
        let data = payload[dataStart.upperBound...]
        let code = data.split(separator: "\n")
            .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
            .map { $0.components(separatedBy: " // ")[0] }
            .joined(separator: "\n")
        let direct = try matches(#"(?:^|[{\s,(])([a-z][A-Za-z]*):\s"#, in: Substring(code))
            .subtracting(["metadata", "language", "detail", "actor"])
        let detail = try between(try source("content-detail.ts"), "export function contentDetailPushFields", "\n}\n")
        let identity = try between(try source("senderIdentityPushFields.ts"), "export type SenderIdentityPushFields = {", "};")
        return direct
            .union(try matches(#"^\s+readonly (\w+): string;"#, in: Substring(try source("push-media-fields.ts"))))
            .union(try matches(#"^\s+readonly (\w+): string;"#, in: identity))
            .union(try matches(#"\['(\w+)',"#, in: detail))
            .union(try matches(#"(\w+)\?: string"#, in: Substring(try source("ephemeralPushFields.ts"))))
            .union(try matches(#"readonly (\w+)\?:"#, in: Substring(try source("callBackPushFields.ts"))))
            .union(try matches(#"readonly (\w+)\?: string"#, in: Substring(try source("contentActionPushFields.ts"))))
            .union(try matches(#"(\w+): (?:pickMetadataString|params\.showPreview)"#,
                               in: Substring(try source("push-metadata-fields.ts"))))
            .union(["replacesActorSubject"])
    }

    func test_everyKeyTheGatewayPushes_isClassifiedAsRoutingOrContent() throws {
        let callKeys = try incomingCallPushDataKeys()
        let keys = try gatewayPushDataKeys().union(callKeys)

        XCTAssertTrue(keys.isSuperset(of: ["conversationId", "attachmentUrl", "locationName", "linkUrl", "content"]),
                      "la lecture des sources de la passerelle a changé de forme : \(keys.sorted())")
        XCTAssertTrue(callKeys.isSuperset(of: ["callId", "callerUserId", "iceServers"]),
                      "la lecture de l'appel entrant a changé de forme : \(callKeys.sorted())")
        XCTAssertEqual(keys.subtracting(Self.routingKeys).subtracting(Self.contentKeys), [],
                       "une clé de la passerelle n'est ni de routage ni de contenu : la classer")
        XCTAssertTrue(Self.routingKeys.isDisjoint(with: Self.contentKeys))
    }

    /// La charge livrée reste dans le Centre de notifications et se relit par
    /// quiconque l'énumère : sous PIN, elle n'y garde QUE ce qui route. La
    /// charge du témoin porte TOUTES les clés que la passerelle émet, et
    /// l'alerte APNs, dont le corps est l'aperçu du message.
    func test_lockedConversation_sealing_keepsOnlyRoutingKeys() throws {
        let emitted = try gatewayPushDataKeys()
            .union(try incomingCallPushDataKeys())
            .union(Self.routingKeys.subtracting(["notificationLocKey"]))
            .union(NSEAttachmentPolicy.sealedConversationKeys)
        var payload = Dictionary(uniqueKeysWithValues: emitted.map { (AnyHashable($0), "secret-\($0)" as Any) })
        payload["aps"] = ["alert": ["title": "Alice", "body": "le secret"], "mutable-content": 1] as [String: Any]

        let sealed = NSEAttachmentPolicy.sealingLockedConversation(payload, isLocked: true)

        let survivors = Set(sealed.keys.compactMap { $0 as? String })
        XCTAssertEqual(survivors, Self.routingKeys, "chaque clé admise survit, et elle seule")
        XCTAssertTrue(survivors.isDisjoint(with: Self.contentKeys), "le scellé laisse partir du contenu")
        XCTAssertNil(sealed["aps"], "l'alerte APNs porte l'aperçu du message")
        XCTAssertEqual(sealed["conversationId"] as? String, "secret-conversationId", "le toucher route encore")
        XCTAssertEqual(sealed["notificationLocKey"] as? String, NSEAttachmentPolicy.lockedConversationLocKey)
    }

    /// Un appel entrant vers une conversation sous PIN (ou dont le verrou est
    /// inconnu) se scelle aussi : décrocher depuis la bannière exige encore
    /// les serveurs ICE (TURN) et l'avatar de l'appelant, que la passerelle
    /// pose dans `data`. Sans eux, l'appel s'établit sans relais.
    func test_aSealedIncomingCall_keepsWhatAnswersTheCall() throws {
        let callKeys = try incomingCallPushDataKeys()
        let payload = Dictionary(uniqueKeysWithValues: callKeys.map { (AnyHashable($0), "valeur-\($0)" as Any) })

        let sealed = NSEAttachmentPolicy.sealingLockedConversation(payload, isLocked: true)

        let survivors = Set(sealed.keys.compactMap { $0 as? String })
        XCTAssertEqual(callKeys.subtracting(survivors), [], "l'appel perd ce qui le décroche")
        XCTAssertEqual(sealed["iceServers"] as? String, "valeur-iceServers")
        XCTAssertEqual(sealed["callerAvatar"] as? String, "valeur-callerAvatar")
    }

    func test_unlockedConversation_payloadIsUntouched() {
        let payload: [AnyHashable: Any] = ["conversationId": "c1", "attachmentMimeType": "image/jpeg"]
        let served = NSEAttachmentPolicy.sealingLockedConversation(payload, isLocked: false)

        XCTAssertFalse(NSEAttachmentPolicy.declaresProtection(userInfo: served))
        XCTAssertNil(served["notificationLocKey"])
    }

    // MARK: - #26800 — une bannière scellée ne dit ni qui écrit, ni dans quel groupe

    private func makeSealedBanner(type: String) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = "Awa Ndiaye"
        content.subtitle = "👥 Famille"
        content.body = "On se voit dimanche"
        content.userInfo = NSEAttachmentPolicy.sealingLockedConversation([
            "type": type, "conversationId": "c1", "conversationTitle": "Famille", "conversationType": "group",
            "imageURL": "https://gate.meeshy.me/awa.jpg",
        ], isLocked: true)
        return content
    }

    func test_aSealedBanner_wearsTheNeutralTitle_andNoSubtitle() {
        for type in ["new_message", "message_reply", "user_mentioned", "message_reaction", "voicemail", "missed_call", "member_joined", ""] {
            let content = makeSealedBanner(type: type)

            NSEAttachmentPolicy.leaveUnnamed(content, neutralTitle: "Conversation protégée")

            XCTAssertEqual(content.title, "Conversation protégée", type)
            XCTAssertEqual(content.subtitle, "", type)
            XCTAssertNil(content.userInfo["conversationTitle"], type)
            XCTAssertNil(content.userInfo["imageURL"], type)
        }
    }

    /// « Un appel qui sonne n'est pas visé » (#26802) : la bannière dit qui appelle, jamais dans quel groupe.
    func test_aRingingCall_keepsItsCaller_andLosesItsGroup() {
        for type in ["call", "incoming_call", "incoming_call_alert"] {
            let content = makeSealedBanner(type: type)

            NSEAttachmentPolicy.leaveUnnamed(content, neutralTitle: "Conversation protégée")

            XCTAssertEqual(content.title, "Awa Ndiaye", type)
            XCTAssertEqual(content.subtitle, "", type)
        }
    }

    /// Sans hôte de test, ce câblage se lit à la source. Le nom part au même pas que le texte, le dernier ; et le cadrage
    /// d'iOS qui remet le nom, le visage et le groupe, puis donne l'échange à Siri, ne touche pas une charge scellée.
    func test_extension_leavesTheSealedBannerUnnamed_andNeverReframesIt() throws {
        let code = AppSourceGuard.stripComments(try nseSource())
        let last = try XCTUnwrap(code.range(of: "case .replaceBodyWithLockLabel:"))
        let end = try XCTUnwrap(code.range(of: "private static func conversationLock(", range: last.upperBound..<code.endIndex))
        let step = code[last.upperBound..<end.lowerBound]
        XCTAssertTrue(step.contains("NSEAttachmentPolicy.leaveUnnamed("))
        XCTAssertTrue(step.contains("NSEAttachmentPolicy.protectedConversationTitleLocKey"))

        let final = try XCTUnwrap(code.range(of: "private static func finalContent("))
        let reframe = try XCTUnwrap(code.range(of: "return applyCommunicationIntent(", range: final.upperBound..<code.endIndex))
        XCTAssertTrue(code[final.upperBound..<reframe.lowerBound]
            .contains("!NSEAttachmentPolicy.isSealedForLockedConversation(content.userInfo) else { return content }"))
    }

    /// Ce que Siri a retenu AVANT le code porte le nom du groupe et le visage de l'expéditeur. L'extension le range sous
    /// la conversation, l'app l'oublie au moment où la conversation est protégée.
    func test_whatSiriRemembers_isFiledUnderTheConversation_andForgottenWhenItGetsACode() throws {
        XCTAssertTrue(try nseSource().contains("interaction.groupIdentifier = conversationKey"))

        let manager = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Services/ConversationLockManager.swift")
        let code = AppSourceGuard.stripComments(try String(contentsOf: manager, encoding: .utf8))
        let purge = try XCTUnwrap(code.range(of: "purgeDeliveredBanners: { conversationId in"))
        XCTAssertTrue(code[purge.upperBound...].prefix(400).contains("INInteraction.delete(with: conversationId, completion: nil)"))
    }

    /// Le même nom neutre partout : la bannière, dans son catalogue, et les écrans de l'app, dans le leur.
    func test_theNeutralName_isTheSameInBothCatalogs_inEveryLanguage() throws {
        let ios = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        func values(_ key: String, in catalog: String) throws -> [String: String] {
            let data = try Data(contentsOf: ios.appendingPathComponent(catalog))
            let root = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
            let entry = try XCTUnwrap((root["strings"] as? [String: Any])?[key] as? [String: Any], key)
            let localizations = try XCTUnwrap(entry["localizations"] as? [String: [String: [String: String]]], key)
            return Dictionary(uniqueKeysWithValues: localizations.map { ($0.key == "pt-BR" ? "pt" : $0.key, $0.value["stringUnit"]?["value"] ?? "") })
        }

        let banner = try values(NSEAttachmentPolicy.protectedConversationTitleLocKey, in: "MeeshyNotificationExtension/Localizable.xcstrings")
        let app = try values("conversation.protected.name", in: "Meeshy/Localizable.xcstrings")

        XCTAssertEqual(Set(app.keys), ["ar", "de", "en", "es", "fr", "it", "pt"])
        XCTAssertEqual(banner.filter { $0.key != "zh-Hans" }, app)
        XCTAssertEqual(app["fr"], "Conversation protégée")
        XCTAssertFalse(app.values.contains(""))
    }

    // MARK: - #11387 — l'ordre de préparation d'une bannière

    /// Scellée AVANT toute décision (catégorie, préférences, média) : sinon la
    /// catégorie et l'enrichissement liraient une charge non protégée.
    func test_plan_lockedConversation_sealsBeforeEveryDecision() {
        let plan = NSEPreparationStep.plan(isLockedConversation: true)
        XCTAssertEqual(plan.first, .sealLockedConversation)
    }

    /// Le corps est remplacé EN DERNIER : aucune réécriture (déchiffrement,
    /// repli audio, détail, échéance) ne remet du contenu sous le verrou.
    func test_plan_lockedConversation_replacesTheBodyAfterEveryRewrite() throws {
        let plan = NSEPreparationStep.plan(isLockedConversation: true)
        XCTAssertEqual(plan.last, .replaceBodyWithLockLabel)
        let replace = try XCTUnwrap(plan.firstIndex(of: .replaceBodyWithLockLabel))
        for rewrite in [NSEPreparationStep.rewriteBody, .applyEphemeralDeadline] {
            let index = try XCTUnwrap(plan.firstIndex(of: rewrite), "\(rewrite) reste au plan")
            XCTAssertLessThan(index, replace, "\(rewrite) avant le scellé du corps")
        }
    }

    /// « Aucun préchargement ne met en cache les messages d'une conversation
    /// verrouillée » (décision porteur 2026-10-24) : l'extension ne télécharge
    /// ni ne pré-enregistre le message.
    func test_plan_lockedConversation_stagesNothingOfTheMessage() {
        let plan = NSEPreparationStep.plan(isLockedConversation: true)
        XCTAssertFalse(plan.contains(.syncMessage))
        XCTAssertFalse(plan.contains(.prePersistMessage))
    }

    /// Avant le premier déverrouillage, une conversation peut-être sous PIN :
    /// aucun corps en clair, rien du message déposé ni pré-enregistré.
    func test_plan_forAnUnknownLock_sealsFirst_stagesNothing_andReplacesTheBodyLast() {
        let plan = NSEPreparationStep.plan(for: .unknown)

        XCTAssertEqual(plan.first, .sealLockedConversation)
        XCTAssertEqual(plan.last, .replaceBodyWithLockLabel)
        XCTAssertFalse(plan.contains(.syncMessage))
        XCTAssertFalse(plan.contains(.prePersistMessage))
    }

    func test_plan_forAKnownLock_isTheLockedPlan_andForAnOpenOne_theHistoricalPipeline() {
        XCTAssertEqual(NSEPreparationStep.plan(for: .locked), NSEPreparationStep.plan(isLockedConversation: true))
        XCTAssertEqual(NSEPreparationStep.plan(for: .open), NSEPreparationStep.plan(isLockedConversation: false))
        XCTAssertEqual(NSEPreparationStep.plan(for: .noConversation), NSEPreparationStep.plan(isLockedConversation: false))
    }

    func test_plan_openConversation_isTheHistoricalPipeline() {
        XCTAssertEqual(NSEPreparationStep.plan(isLockedConversation: false), [
            .applyCategory, .applyBadge, .applyThreading, .applyPreferences, .updateUnreadCount,
            .syncMessage, .prefetchSocial, .prePersistMessage,
            .postDeliveryReceipt, .rewriteBody, .applyEphemeralDeadline, .sweepExpiredBanners,
        ])
    }

    /// L'extension EXÉCUTE le plan — jamais une séquence recopiée à la main
    /// qui pourrait s'en écarter — et lit le verrou au miroir complet.
    func test_extension_executesThePlan_andReadsTheMirror() throws {
        let source = try nseSource()
        XCTAssertTrue(source.contains("NSEPreparationStep.plan(for: lock)"))
        XCTAssertTrue(source.contains("NSELockedConversationMirror.conversationLock("))
        XCTAssertTrue(source.contains("NSELockedConversationMirror.readFile(at:"))
    }

    // MARK: - #12655 — une conversation sous PIN n'accepte aucune action depuis l'écran verrouillé

    private let conversationCategories = [
        "MEESHY_MESSAGE", "MEESHY_MENTION", "MEESHY_AUDIO", "MEESHY_EPHEMERAL",
        "MEESHY_LOCATION", "MEESHY_CONTACT", "MEESHY_INVITE",
    ]

    /// Un verrou INCONNU (avant le premier déverrouillage) scelle le contenu
    /// ET retire les actions rapides : la conversation est peut-être sous PIN
    /// (fail-closed).
    func test_anUnknownLock_sealsTheContent_andOffersNoQuickAction() {
        XCTAssertTrue(NSEConversationLock.unknown.sealsContent)
        XCTAssertTrue(NSEConversationLock.locked.sealsContent)
        XCTAssertFalse(NSEConversationLock.open.sealsContent)
        XCTAssertFalse(NSEConversationLock.noConversation.sealsContent)
        XCTAssertFalse(NSEConversationLock.unknown.offersQuickActions)
        XCTAssertFalse(NSEConversationLock.locked.offersQuickActions)
        XCTAssertTrue(NSEConversationLock.open.offersQuickActions)
        XCTAssertTrue(NSEConversationLock.noConversation.offersQuickActions)
    }

    /// Le témoin de la décision : la charge SCELLÉE d'une conversation sous
    /// PIN prend la catégorie sans action, quelle que soit celle choisie avant.
    func test_aSealedPayload_getsTheCategoryWithoutAnyAction() {
        let sealed = NSEAttachmentPolicy.sealingLockedConversation(
            ["type": "new_message", "conversationId": "c1", "messageId": "m1"], isLocked: true
        )

        for chosen in conversationCategories {
            XCTAssertEqual(
                NSEAttachmentPolicy.category(chosen, under: .locked, userInfo: sealed),
                NSEAttachmentPolicy.lockedConversationCategory, chosen
            )
        }
    }

    func test_aSealedPayload_losesItsActions_evenWhenTheMirrorSaysOpen() {
        let sealed = NSEAttachmentPolicy.sealingLockedConversation(["conversationId": "c1"], isLocked: true)

        XCTAssertEqual(
            NSEAttachmentPolicy.category("MEESHY_MESSAGE", under: .open, userInfo: sealed),
            NSEAttachmentPolicy.lockedConversationCategory
        )
    }

    func test_anUnknownLock_fallsBackToTheCategoryWithoutAnyAction() {
        let payload: [AnyHashable: Any] = ["type": "mention", "conversationId": "c1"]

        XCTAssertEqual(
            NSEAttachmentPolicy.category("MEESHY_MENTION", under: .unknown, userInfo: payload),
            NSEAttachmentPolicy.lockedConversationCategory
        )
    }

    func test_anOpenConversation_keepsItsCategory() {
        let payload: [AnyHashable: Any] = ["type": "new_message", "conversationId": "c1"]

        for chosen in conversationCategories {
            XCTAssertEqual(NSEAttachmentPolicy.category(chosen, under: .open, userInfo: payload), chosen)
        }
        XCTAssertEqual(
            NSEAttachmentPolicy.category("MEESHY_SOCIAL", under: .noConversation, userInfo: [:]), "MEESHY_SOCIAL"
        )
    }

    func test_ringingCallsAndUncategorizedBanners_areLeftAsTheyAre() {
        for chosen in ["MEESHY_CALL_INCOMING", "MEESHY_CALL", ""] {
            XCTAssertEqual(NSEAttachmentPolicy.category(chosen, under: .locked, userInfo: [:]), chosen)
        }
    }

    /// #26800 — la bannière d'un appel manqué tait le nom ; « Rappeler » le dirait sans code, en faisant sonner la personne.
    func test_aMissedCall_offersNoCallBack_onAProtectedConversation() {
        for lock in [NSEConversationLock.locked, .unknown] {
            XCTAssertEqual(NSEAttachmentPolicy.category("MEESHY_CALL_MISSED", under: lock, userInfo: [:]),
                           NSEAttachmentPolicy.lockedConversationCategory)
        }
        XCTAssertEqual(NSEAttachmentPolicy.category("MEESHY_CALL_MISSED", under: .open, userInfo: [:]), "MEESHY_CALL_MISSED")
    }

    /// L'extension applique la loi à la catégorie qu'elle VIENT de choisir, avec
    /// le verrou qui a décidé du plan. Garde de SOURCE, et seulement parce que
    /// ce câblage n'a pas d'autre témoin : une extension de notification n'a
    /// pas d'hôte de test, et la loi elle-même s'éprouve par comportement
    /// ci-dessus (`category(_:under:userInfo:)`).
    func test_extension_gatesTheCategoryItChose_rightAfterChoosingIt_underThePlansLock() throws {
        let code = AppSourceGuard.stripComments(try nseSource())
        let branch = try XCTUnwrap(code.range(of: "case .applyCategory:"), "l'étape de catégorie a changé de forme")
        let next = try XCTUnwrap(code.range(of: "case .", range: branch.upperBound..<code.endIndex))
        let body = code[branch.upperBound..<next.lowerBound]
        let choose = try XCTUnwrap(body.range(of: "applyCategory(to: content)"))
        let gate = try XCTUnwrap(body.range(of: "content.categoryIdentifier = NSEAttachmentPolicy.category("),
                                 "la catégorie choisie doit passer par la loi du verrou")

        XCTAssertLessThan(choose.lowerBound, gate.lowerBound, "la loi s'applique APRÈS le choix, sinon il l'écrase")
        XCTAssertTrue(body.contains("content.categoryIdentifier, under: lock"))
        XCTAssertTrue(code.contains("NSEPreparationStep.plan(for: lock)"))
        XCTAssertTrue(code.contains("perform(step, on: content, lock: lock)"),
                      "le verrou qui choisit le plan est celui qui garde la catégorie")
    }

    // MARK: - Une bannière révoquée pendant sa préparation (ios-systeme-7, #19104)

    private func makeAttachment() throws -> UNNotificationAttachment {
        let png = try XCTUnwrap(Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="))
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("withdrawn-\(UUID().uuidString).png")
        try png.write(to: url)
        return try UNNotificationAttachment(identifier: "media", url: url, options: nil)
    }

    private func makeRevokedContent() throws -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = "Bob"
        content.body = "📷 Photo"
        content.categoryIdentifier = "MEESHY_MESSAGE"
        content.attachments = [try makeAttachment()]
        content.userInfo = [
            "type": "new_message", "notificationId": "n1", "conversationId": "c1", "messageId": "m1",
            "content": "le texte du message supprimé", "firstAttachmentUrl": "https://gate.meeshy.me/u/photo.jpg",
            "translatedContent": "the deleted message text",
        ]
        return content
    }

    /// Le message n'existe plus : ni sa pièce jointe, ni son texte ne se montrent.
    func test_withdrawing_dropsTheAttachmentAndShowsTheNeutralBody() throws {
        let content = try makeRevokedContent()

        let withdrawn = NSEAttachmentPolicy.withdrawing(content, neutralBody: "Hidden message")

        XCTAssertTrue(withdrawn.attachments.isEmpty)
        XCTAssertEqual(withdrawn.body, "Hidden message")
        XCTAssertEqual(withdrawn.title, "Bob", "le nom de l'expéditeur reste : la bannière dit seulement qu'il n'y a plus rien à lire")
    }

    func test_withdrawing_keepsOnlyWhatRoutesAndDeclaresTheProtection() throws {
        let withdrawn = NSEAttachmentPolicy.withdrawing(try makeRevokedContent(), neutralBody: "Hidden message")

        XCTAssertEqual(withdrawn.userInfo["notificationId"] as? String, "n1", "les balayages retrouvent la bannière par cet id")
        XCTAssertNil(withdrawn.userInfo["content"], "le texte du message supprimé ne reste pas dans le Centre de notifications")
        XCTAssertNil(withdrawn.userInfo["firstAttachmentUrl"])
        XCTAssertNil(withdrawn.userInfo["translatedContent"])
        XCTAssertEqual(withdrawn.userInfo["notificationLocKey"] as? String, NSEAttachmentPolicy.withdrawnBannerLocKey)
        XCTAssertTrue(NSEAttachmentPolicy.declaresProtection(userInfo: withdrawn.userInfo))
    }

    func test_withdrawing_offersNoQuickAction() throws {
        let withdrawn = NSEAttachmentPolicy.withdrawing(try makeRevokedContent(), neutralBody: "Hidden message")

        XCTAssertEqual(withdrawn.categoryIdentifier, NSEAttachmentPolicy.lockedConversationCategory,
                       "répondre ou marquer lu un message supprimé n'a pas de sens")
    }

    /// Ce qui part À CÔTÉ du corps neutre : la bannière d'un message supprimé n'existe que le temps
    /// qu'un balayage la retire — elle ne sonne pas et n'allume pas l'écran pour lui.
    func test_withdrawing_neitherRingsNorLightsTheScreen() throws {
        let content = try makeRevokedContent()
        content.sound = .default
        content.interruptionLevel = .active

        let withdrawn = NSEAttachmentPolicy.withdrawing(content, neutralBody: "Hidden message")

        XCTAssertNil(withdrawn.sound)
        XCTAssertEqual(withdrawn.interruptionLevel, .passive)
    }

    /// Le neutre est un libellé du catalogue de l'extension, jamais un texte écrit ici.
    func test_withdrawnBannerLocKey_isTheNeutralLabelTheGatewayAlreadyUsesForHiddenMessages() {
        XCTAssertEqual(NSEAttachmentPolicy.withdrawnBannerLocKey, "notification.hidden_message")
    }

    /// Câblage de l'extension, sans autre témoin (pas d'hôte de test) : la révocation se relit
    /// APRÈS le téléchargement et AVANT la livraison, aussi à l'expiration, et les balayages
    /// retirent ce qui a passé entre-temps.
    func test_extension_checksTheRevocationsRightBeforeDelivering() throws {
        let code = AppSourceGuard.stripComments(try nseSource())
        let funnel = try XCTUnwrap(code.range(of: "private static func deliverEnriched("))
        let body = code[funnel.upperBound...]
        let check = try XCTUnwrap(body.range(of: "isRevokedWhilePreparing("))
        let final = try XCTUnwrap(body.range(of: "finalContent(from: working"))

        XCTAssertLessThan(check.lowerBound, final.lowerBound, "relue avant de livrer le contenu enrichi")
        XCTAssertTrue(code.contains("withdrawnContent("))
        let expiry = try XCTUnwrap(code.range(of: "override func serviceExtensionTimeWillExpire()"))
        XCTAssertTrue(code[expiry.upperBound...].prefix(400).contains("withdrawnContent("),
                      "la livraison de repli, à l'expiration, ne livre pas non plus un message révoqué")
        XCTAssertTrue(code.contains("revokedIdentifiers("), "le balayage de la NSE retire les bannières révoquées déjà livrées")
    }
}
