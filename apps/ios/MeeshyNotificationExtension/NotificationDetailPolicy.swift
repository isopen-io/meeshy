import Foundation
import MeeshyCore

/// **Ce que l'extension de notification — et les actions de la bannière — ont
/// le droit de tirer du DÉTAIL d'un message** (#8858, sous-lot iOS de #8856).
///
/// Le détail lui-même (position, carte de visite, invitation, lien) se lit par
/// `NotificationMessageDetail`, le lecteur unique du SDK. Ce fichier pose ce
/// que le SDK ne sait pas : le SECOND VERROU de protection
/// (`NSEAttachmentPolicy.declaresProtection`), la catégorie d'actions, la
/// vignette vidéo, le corps détaillé et le délai de l'instantané de carte.
///
/// Compilé dans l'extension ET dans l'app (cf. `project.yml`), comme
/// `NSEAttachmentPolicy` : c'est ce qui met ces règles à portée de
/// `MeeshyTests`, et ce qui fait que l'action « Rejoindre » lit la charge
/// exactement comme l'extension l'a lue pour choisir la catégorie.
nonisolated enum NotificationDetailPolicy {

    /// Le détail, **jamais** pour un message qui déclare une protection. Le
    /// serveur retient déjà ces clés (même branche que `attachmentUrl`) ;
    /// une clé qui aurait voyagé par erreur ne doit rien révéler de plus.
    static func detail(userInfo: [AnyHashable: Any]) -> NotificationMessageDetail? {
        guard !NSEAttachmentPolicy.declaresProtection(userInfo: userInfo) else { return nil }
        return NotificationMessageDetail(userInfo: userInfo)
    }

    /// Les types dont la catégorie « message » peut se spécialiser. Une
    /// RÉACTION porte le `messageId` du message réagi, pas un message qui
    /// arrive : « Ouvrir dans Plans » sous « a réagi 👍 » serait faux.
    private static let refinableTypes: Set<String> = [
        "new_message", "voicemail", "message_reply", "reply", "message_forwarded",
    ]

    /// La catégorie finale : `MEESHY_LOCATION` / `MEESHY_CONTACT` /
    /// `MEESHY_INVITE` quand le message en porte le détail, `MEESHY_AUDIO`
    /// quand sa piste voyage (#8859), la catégorie de base sinon. Dérivée par l'extension elle-même plutôt que lue sur
    /// `aps.category` : un gateway plus ancien ne la pose pas.
    static func refinedCategory(
        _ base: String,
        type: String,
        userInfo: [AnyHashable: Any],
        declared: String? = nil
    ) -> String {
        guard base == "MEESHY_MESSAGE", refinableTypes.contains(type) else { return base }
        // #7455 — un éphémère se déploie en DÉCOMPTE vivant. Lu AVANT le
        // second verrou, qu'un éphémère déclare toujours : la catégorie ne
        // révèle que l'échéance, jamais le contenu. La NSE choisit la
        // catégorie avant de graver l'échéance, d'où la DURÉE déclarée.
        if NSEAttachmentPolicy.declaresEphemeralDuration(userInfo: userInfo) { return ephemeralCategory }
        guard !NSEAttachmentPolicy.declaresProtection(userInfo: userInfo) else { return base }
        if let refined = detail(userInfo: userInfo)?.categoryIdentifier { return refined }
        // #8859 — un vocal dont la piste voyage se déploie en LECTEUR : c'est
        // cette catégorie qui fait choisir l'extension de contenu.
        if audioTravels(userInfo: userInfo) { return audioCategory }
        // Une carte de visite SANS nom ne porte aucune clé `data` (#8857) :
        // seule la catégorie posée par la passerelle (`aps.category`) la dit.
        guard let declared, detailCategories.contains(declared) else { return base }
        return declared
    }

    private static let detailCategories: Set<String> = ["MEESHY_LOCATION", "MEESHY_CONTACT", "MEESHY_INVITE"]

    static let audioCategory = "MEESHY_AUDIO"

    /// #17143 — la notification de réveil d'un talkie (`talkie_incoming`, `TalkieWakeContract` du SDK) : la SEULE
    /// catégorie dont la VOIX se joue depuis la notification, par le lecteur déjà existant de la notification déployée
    /// (#8859) — la piste que la passerelle y attache voyage sous les clés d'un vocal (`attachmentUrl`,
    /// `attachmentMimeType`, `attachmentDurationMs`), que la NSE télécharge et attache comme tout média.
    static let talkieCategory = "MEESHY_TALKIE"
    static let talkiePushType = "talkie_incoming"

    /// La catégorie du talkie pour ce `type` de push, `nil` pour tout autre.
    static func talkieCategory(forType type: String) -> String? {
        type == talkiePushType ? talkieCategory : nil
    }

    static func isTalkieWake(_ userInfo: [AnyHashable: Any]) -> Bool {
        userInfo["type"] as? String == talkiePushType
    }

    private static let talkieVoiceKeys = ["attachmentUrl", "attachmentMimeType", "attachmentDurationMs", "attachmentFileSize", "attachmentId", "audioUrl"]

    /// Les seuls chemins de la passerelle qu'une requête de la NSE peut viser avec le jeton de la session.
    static let sessionTokenPathPrefixes = ["/api/v1/attachments/file/", "/api/v1/talkie/"]

    /// Une adresse peut-elle recevoir le jeton de la session ? Même origine que la passerelle configurée ET un chemin
    /// attendu, sans remontée (`..`). C'est aussi la règle de toute redirection d'un téléchargement authentifié.
    static func mayCarrySessionToken(_ url: URL?, apiBaseURL: String) -> Bool {
        guard let url, let trusted = URL(string: apiBaseURL), sameOrigin(url, trusted) else { return false }
        let path = url.path
        guard !path.split(separator: "/").contains("..") else { return false }
        return sessionTokenPathPrefixes.contains { path.hasPrefix($0) }
    }

    /// La voix d'un talkie ne se télécharge ni ne se joue que depuis la passerelle CONFIGURÉE, sous un chemin attendu
    /// (`mayCarrySessionToken`) : toute autre adresse est retirée de la charge, et le toucher retombe sur
    /// `talkie:join`. Toute autre notification est rendue telle quelle.
    static func sealingUntrustedTalkieVoice(_ userInfo: [AnyHashable: Any], apiBaseURL: String) -> [AnyHashable: Any] {
        guard isTalkieWake(userInfo) else { return userInfo }
        let addresses = ["attachmentUrl", "audioUrl"].compactMap { userInfo[$0] as? String }.filter { !$0.isEmpty }
        let allTrusted = addresses.allSatisfy { mayCarrySessionToken(absoluteVoiceURL($0, base: apiBaseURL), apiBaseURL: apiBaseURL) }
        return allTrusted ? userInfo : withoutTalkieVoice(userInfo)
    }

    static func withoutTalkieVoice(_ userInfo: [AnyHashable: Any]) -> [AnyHashable: Any] {
        userInfo.filter { !talkieVoiceKeys.contains($0.key as? String ?? "") }
    }

    /// Un chemin relatif se lit sous la passerelle (c'est ainsi qu'elle persiste ses fichiers) ; une valeur qui porte
    /// un schéma reste telle quelle et doit passer le contrôle d'origine.
    private static func absoluteVoiceURL(_ raw: String, base: String) -> URL? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let carriesScheme = trimmed.range(of: "^[A-Za-z][A-Za-z0-9+.-]*:", options: .regularExpression) != nil
        guard !carriesScheme else { return URL(string: trimmed) }
        let root = base.hasSuffix("/") ? String(base.dropLast()) : base
        return URL(string: trimmed.hasPrefix("/") ? root + trimmed : root + "/" + trimmed)
    }

    private static func sameOrigin(_ lhs: URL, _ rhs: URL) -> Bool {
        lhs.scheme?.lowercased() == rhs.scheme?.lowercased()
            && lhs.host?.lowercased() == rhs.host?.lowercased()
            && lhs.port == rhs.port
    }

    /// #7455 — un message éphémère : la notification DÉPLOYÉE montre son
    /// décompte vivant (`MeeshyNotificationContentExtension`).
    static let ephemeralCategory = "MEESHY_EPHEMERAL"

    /// La piste d'un vocal a-t-elle VOYAGÉ ? Un mime audio ET une adresse non
    /// vide — la passerelle vide `attachmentUrl` sous une clé de protection et
    /// ne le pose pas du tout en `showPreview:false`. Jamais pour un message
    /// qui déclare une protection (second verrou).
    static func audioTravels(userInfo: [AnyHashable: Any]) -> Bool {
        guard !NSEAttachmentPolicy.declaresProtection(userInfo: userInfo),
              NSEAttachmentPolicy.isAudioFamily(userInfo["attachmentMimeType"] as? String ?? "") else { return false }
        let url = (userInfo["attachmentUrl"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return !url.isEmpty
    }

    /// La vignette d'une VIDÉO — jamais le fichier : l'enveloppe mémoire de
    /// l'extension ne le supporte pas (#7003). `nil` pour un message protégé.
    static func videoThumbnailURL(userInfo: [AnyHashable: Any]) -> String? {
        guard !NSEAttachmentPolicy.declaresProtection(userInfo: userInfo) else { return nil }
        let mime = (userInfo["attachmentMimeType"] as? String ?? "").lowercased()
        guard mime.hasPrefix("video/"),
              let thumb = (userInfo["thumbnailUrl"] as? String)?.trimmingCharacters(in: .whitespaces),
              !thumb.isEmpty else { return nil }
        return thumb
    }

    /// Le mime qu'annonce l'extension de la vignette : son URL le dit quand
    /// elle le peut, le JPEG sinon (le format des vignettes du serveur).
    static func thumbnailMimeType(for url: URL) -> String {
        switch url.pathExtension.lowercased() {
        case "png": return "image/png"
        case "webp": return "image/webp"
        case "heic": return "image/heic"
        case "avif": return "image/avif"
        default: return "image/jpeg"
        }
    }

    /// Le corps détaillé, **seulement** si la passerelle ne l'a pas déjà
    /// composé : corps vide, ou réduit à l'URL brute de l'invitation / du lien.
    static func detailedBody(
        currentBody: String,
        userInfo: [AnyHashable: Any],
        labels: NotificationMessageDetail.Labels
    ) -> String? {
        guard let detail = detail(userInfo: userInfo), detail.shouldReplace(body: currentBody) else { return nil }
        return detail.summary(labels: labels)
    }

    /// Le délai accordé à l'instantané de carte : jamais plus de 8 s, jamais
    /// au-delà du budget restant de l'extension moins une seconde de marge, et
    /// `nil` quand il ne reste pas de quoi le tenter — la bannière part alors
    /// avec son texte, ce qui vaut mieux qu'une extension tuée.
    static func snapshotTimeout(budgetRemaining: TimeInterval, minimum: TimeInterval) -> TimeInterval? {
        let usable = min(8, budgetRemaining - 1)
        return usable >= minimum ? usable : nil
    }
}
